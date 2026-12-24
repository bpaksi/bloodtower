// The studio's actions inside Artdesign: needs, a new take from the author's own file, redo and
// glow masks, through the Node-only `@dark-tower/pack-core/studio`. Server-only. Nothing here makes
// a picture or a sound, or runs another program: the author brings the file (decision 0006).
//
// DEC-384: nothing in this module approves an asset. A take and a redo only ever record drafts (the
// studio core marks every take `draft`), and this module never writes `status`. Approving to
// `final` is `approve.ts`, reachable only from the author's Approve button.
import { writeFile } from "node:fs/promises";
import type { AtomicKind } from "@dark-tower/pack-core";
import { imageSize } from "@dark-tower/pack-core/compiler";
import {
  adoptGlow,
  attachGlow,
  findNeeds,
  type Glow,
  glowId,
  glowOf,
  type LineJson,
  lineTimingFile,
  loadStudioPack,
  type Need,
  ownsAsset,
  readLineJson,
  recordRedo,
  renderAsset,
  type SingleResult,
  StudioError,
  type StudioPack,
} from "@dark-tower/pack-core/studio";
import { own } from "../authoring.ts";
import { IMAGE_KINDS } from "../drop.ts";
import { errorText, GfError } from "../errors.ts";
import { soundType } from "./candidates.ts";
import type { Config } from "./config.ts";
import { fileExtension } from "./draft.ts";
import { refuseLookOnly } from "./look-only.ts";
import { openWorkspace, resolveMediaFile, type Workspace } from "./packs.ts";
import { workRoot } from "./pair.ts";

/** A studio failure as a Artdesign error, keeping the studio's own code in the message. */
export function studioError(error: unknown, where: string): GfError {
  if (error instanceof GfError) return error;
  if (error instanceof StudioError) {
    return new GfError("GF_STUDIO", `${where}: ${error.code}: ${error.message}`, { cause: error });
  }
  return new GfError("GF_STUDIO", `${where}: ${errorText(error)}`, { cause: error });
}

async function openStudio(
  config: Config,
  packId: string,
): Promise<{ ws: Workspace; pack: StudioPack }> {
  const ws = await openWorkspace(config, packId);
  try {
    const pack = await loadStudioPack(ws.active.dir, {
      baseDir: ws.mode === "story" ? ws.base.dir : undefined,
    });
    return { ws, pack };
  } catch (error) {
    throw studioError(error, `open ${packId} for the studio`);
  }
}

/** What the open pack still needs (a story reports only its own assets and characters). */
export async function studioNeeds(config: Config, packId: string): Promise<Need[]> {
  const { pack } = await openStudio(config, packId);
  try {
    return await findNeeds(pack);
  } catch (error) {
    throw studioError(error, `needs of ${packId}`);
  }
}

/**
 * Record a redo note on one of the open pack's media assets: the take moves to `rejects` and the
 * asset becomes a draft. A final asset needs `final: true`. In story mode an inherited base asset
 * is refused (GF_BASE_READONLY).
 */
export async function studioRedo(
  config: Config,
  packId: string,
  id: string,
  note: string,
  options: { final?: boolean | undefined } = {},
): Promise<{ id: string; rejected?: string | undefined; wasFinal: boolean }> {
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, id, "redo it");
  try {
    return await recordRedo(pack, id, note, { final: options.final === true });
  } catch (error) {
    throw studioError(error, `redo ${id}`);
  }
}

function refuseInherited(ws: Workspace, pack: StudioPack, id: string, doThis: string): void {
  // `Object.hasOwn` first: a prototype key such as `constructor` is not an inherited asset.
  if (ws.mode === "story" && Object.hasOwn(pack.merged.assets, id) && !ownsAsset(pack, id)) {
    throw new GfError(
      "GF_BASE_READONLY",
      `${id} comes from ${ws.base.id}, which is read-only in story mode. Override it in this story, or switch to base to ${doThis}.`,
    );
  }
}

export type TakeInput = {
  id: string;
  /** The author's file: its name (for the extension) and bytes. */
  file: { name: string; bytes: Uint8Array };
  /** A voice line's lip-sync `line.json`, when there is one. */
  timing?: Uint8Array | undefined;
  final?: boolean | undefined;
};

/** The bytes must be what the kind plays: a name can be wrong. */
function checkBytes(kind: AtomicKind, { name, bytes }: TakeInput["file"]): void {
  const picture = (IMAGE_KINDS as readonly string[]).includes(kind);
  if (picture ? imageSize(bytes) !== undefined : soundType(Buffer.from(bytes)) !== null) return;
  throw new GfError(
    "GF_DROP_INVALID",
    `"${name}" is not ${picture ? "a readable PNG, JPEG or WebP picture" : "a WAV, MP3, Ogg or M4A recording"}.`,
  );
}

/**
 * Give one asset the open pack owns a new take from the author's own file, as a draft. The take it
 * had moves to `rejects`. A final asset needs `final: true`. Everything is checked before anything
 * is written.
 */
export async function studioAddTake(
  config: Config,
  packId: string,
  { id, file, timing, final }: TakeInput,
): Promise<SingleResult> {
  await refuseLookOnly(workRoot(), file.bytes);
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, id, "give it a take");
  const asset = own(pack.merged.assets, id);
  const kind = asset?.type === "atomic" ? asset.kind : undefined;
  if (kind === undefined || kind === "caption" || kind === "tower_cue") {
    throw new GfError("GF_DROP_INVALID", `"${id}" is not a picture or a sound in ${packId}.`);
  }
  if (timing !== undefined && kind !== "voice") {
    throw new GfError("GF_DROP_INVALID", "only a voice line takes lip-sync timing.");
  }
  const ext = fileExtension(kind, file);
  checkBytes(kind, file);
  try {
    return await renderAsset(
      pack,
      id,
      async (request) => {
        await writeFile(`${request.out}${ext}`, file.bytes, { flag: "wx" });
        if (timing !== undefined && request.timing !== undefined) {
          await writeFile(request.timing, timing, { flag: "wx" });
        }
      },
      { final },
    );
  } catch (error) {
    throw studioError(error, `add a take to ${id}`);
  }
}

/**
 * The lip-sync timing beside a voice take in `packId`'s folder, or `null` when the take has none
 * (the common case, so not an error). A `line.json` that is there but wrong is an error.
 */
export async function studioLineTiming(
  config: Config,
  packId: string,
  audioFile: string,
): Promise<{ timing: LineJson | null }> {
  let path: string;
  try {
    path = await resolveMediaFile(config, packId, lineTimingFile(audioFile));
  } catch (error) {
    const cause = error instanceof GfError ? (error.cause as { code?: unknown } | undefined) : null;
    if (cause?.code === "ENOENT") return { timing: null };
    throw error;
  }
  try {
    return { timing: (await readLineJson(path)) ?? null };
  } catch (error) {
    throw studioError(error, `lip-sync timing of ${audioFile}`);
  }
}

/** A picture's glow mask, and the pack that owns the picture (its folder holds the mask). */
export type GlowView = Glow & { pack: string };

const glowView = (pack: StudioPack, painting: string, glow: Glow): GlowView => ({
  ...glow,
  pack: pack.merged.assetOwner[painting] ?? pack.merged.id,
});

export async function studioGlow(config: Config, packId: string, id: string): Promise<GlowView> {
  const { pack } = await openStudio(config, packId);
  try {
    return glowView(pack, id, await glowOf(pack, id));
  } catch (error) {
    throw studioError(error, `glow mask of ${id}`);
  }
}

/** The picture and its mask must be the open pack's to write. */
async function openForGlow(config: Config, packId: string, id: string): Promise<StudioPack> {
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, id, "give it a mask");
  refuseInherited(ws, pack, glowId(id), "change that mask");
  return pack;
}

/** Put the author's own mask in place, as a draft. */
export async function studioAttachGlow(
  config: Config,
  packId: string,
  id: string,
  bytes: Uint8Array,
  options: { final?: boolean | undefined } = {},
): Promise<GlowView> {
  await refuseLookOnly(workRoot(), bytes);
  const pack = await openForGlow(config, packId, id);
  try {
    return glowView(pack, id, await attachGlow(pack, id, bytes, options));
  } catch (error) {
    throw studioError(error, `glow mask of ${id}`);
  }
}

/** Use the mask the author has already put beside the pack's other masters. */
export async function studioAdoptGlow(
  config: Config,
  packId: string,
  id: string,
  options: { final?: boolean | undefined } = {},
): Promise<GlowView> {
  const pack = await openForGlow(config, packId, id);
  try {
    return glowView(pack, id, await adoptGlow(pack, id, options));
  } catch (error) {
    throw studioError(error, `glow mask of ${id}`);
  }
}
