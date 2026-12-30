// The takes a saved beat brings with it (#1305): each is copied into the pack before the one write that
// makes the beat use it. When that write is refused, the copies go again.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { SourceAsset } from "@dark-tower/pack-core";
import { errorText, GfError } from "../errors.ts";
import { takeOf } from "../placed.ts";
import { readCandidate } from "./candidates.ts";
import { resolveInside, type Workspace } from "./packs.ts";
import { workRoot } from "./pair.ts";

export async function placeTakes(
  ws: Workspace,
  pieces: Record<string, SourceAsset>,
  write: () => Promise<void>,
): Promise<void> {
  const made: string[] = [];
  try {
    for (const [id, piece] of Object.entries(pieces)) {
      const take = takeOf(piece);
      if (!take || piece.type !== "atomic") continue;
      const target = { pack: ws.active.id, row: `assets:${id}` };
      const { info, bytes, format } = await readCandidate(workRoot(), target, take.id);
      if (!info.sound || format !== take.type)
        throw new GfError("GF_NOT_EDITABLE", "Only a sound can be placed like this.");
      await mkdir(join(ws.active.dir, "media"), { recursive: true });
      const dir = await mkdtemp(join(await resolveInside(ws.active, "media"), "take-"));
      made.push(dir);
      const name = `${take.id}.${format}`;
      await writeFile(join(dir, name), bytes, { flag: "wx" });
      await writeFile(
        join(dir, "source.json"),
        `${JSON.stringify({ candidate: info, previous: null }, null, 2)}\n`,
        { flag: "wx" },
      );
      piece.file = `media/${basename(dir)}/${name}`;
      // What was said of the old take is over.
      delete piece.redo;
    }
    await write();
  } catch (error) {
    for (const dir of made)
      await rm(dir, { recursive: true, force: true }).catch((e) =>
        console.error(`[GF_PACK_WRITE] ${dir} was left behind: ${errorText(e)}`),
      );
    throw error;
  }
}
