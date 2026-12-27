import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type StackLayer, towerPieceSchema } from "@dark-tower/pack-core";
import { compilePack } from "@dark-tower/pack-core/compiler";
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import { isPointer } from "./media-file.ts";
import { resolveInside, type Workspace } from "./packs.ts";

/** A cue that says what the Tower does. An old word for one says nothing an author can judge. */
export const isTowerCue = (asset: Record<string, unknown>): boolean =>
  asset.kind === "tower_cue" && towerPieceSchema.safeParse(asset.tower).success;

export function revision(file: string, data: Buffer) {
  return createHash("sha256").update(file).update("\0").update(data).digest("hex");
}

export async function takeRevision(ws: Workspace, file: string) {
  const path = await resolveInside(ws.active, file);
  const data = await readFile(path);
  if (!data.length || isPointer(data))
    throw new GfError("GF_MEDIA_READ", `Missing media bytes for ${file}`);
  return revision(file, data);
}

/**
 * What an approval is for: a piece's file, and every image of the stack laid over it. The part before
 * the dot is the file's own, which is what the media route checks. A Tower cue has no file: its
 * approval is for what it makes the Tower do.
 */
export async function assetRevision(
  ws: Workspace,
  asset: { kind?: unknown; tower?: unknown; file?: unknown; stack?: unknown },
): Promise<string> {
  if (asset.kind === "tower_cue")
    return revision("tower", Buffer.from(JSON.stringify(asset.tower)));
  const own = await takeRevision(ws, String(asset.file));
  if (!Array.isArray(asset.stack)) return own;
  const layers = [];
  for (const layer of asset.stack as StackLayer[])
    layers.push([
      ...[layer.name, layer.travel, layer.drift, layer.ground, layer.foot],
      await takeRevision(ws, layer.file),
    ]);
  return `${own}.${createHash("sha256").update(JSON.stringify(layers)).digest("hex")}`;
}

// Compare committed history only. Never fetch or run a working-tree filter on open.
export async function checkoutNote(dir: string) {
  if (!existsSync(join(dir, ".git"))) return "Published version unknown";
  try {
    const { stdout } = await promisify(execFile)(
      "git",
      ["rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/main"],
      {
        cwd: dir,
        timeout: 2500,
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
      },
    );
    const [ahead, behind] = stdout.trim().split(/\s+/).map(Number);
    if (behind)
      return `${ahead ? `${ahead} ahead and ` : ""}${behind} commit${behind === 1 ? "" : "s"} behind origin/main. Update before review.`;
    if (ahead) return `${ahead} local commit${ahead === 1 ? "" : "s"} outside origin/main.`;
    return "HEAD matches last fetched origin/main";
  } catch (error) {
    console.error("[GF_PACK_READ] Pack history", errorText(error));
    return "GF_PACK_READ · Published version unknown";
  }
}

export async function releaseSnapshot(ws: Workspace) {
  const report = await compilePack({
    sourceDir: ws.active.dir,
    baseDir: ws.mode === "story" ? ws.base.dir : undefined,
    mode: "release",
    checkOnly: true,
  });
  const revisions: Record<string, string> = {};
  for (const row of ws.rows) {
    if (row.section !== "assets" || row.status !== "draft" || row.suppressed) continue;
    const value = isObject(row.value) ? row.value : {};
    const cue = isTowerCue(value) && !row.readOnly;
    if (!cue && row.media?.pack !== ws.active.id) continue;
    try {
      revisions[row.key] = await assetRevision(
        ws,
        cue ? value : { file: row.media?.file, stack: value.stack },
      );
    } catch (error) {
      console.error("[GF_MEDIA_READ]", errorText(error));
      report.errors.push({
        severity: "error",
        pack: ws.active.id,
        rule: "GF_MEDIA_READ",
        code: "GF_MEDIA_READ",
        path: `assets.${row.id}`,
        message: errorText(error),
      });
    }
  }
  const sources = await Promise.all(
    (ws.mode === "story" ? [ws.base, ws.active] : [ws.active]).map(async (pack) => ({
      pack: pack.id,
      note: await checkoutNote(pack.dir),
    })),
  );
  return { sources, errors: report.errors, revisions, checked: new Date().toISOString() };
}
