// Asset-studio actions inside Gamefoundry: needs, render and redo, through the Node-only
// `@dark-tower/pack-core/studio`. Server-only.
//
// DEC-384: nothing in this module approves an asset. Render and redo only ever record drafts (the
// studio core marks every take `draft`), and this module never writes `status`. Approving to
// `final` is `approve.ts`, reachable only from the author's Approve button.
import {
  commandRenderer,
  findNeeds,
  loadStudioPack,
  type MakeResult,
  type Need,
  ONLY_KINDS,
  type Only,
  ownsAsset,
  type Renderer,
  recordRedo,
  renderPack,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
} from "@dark-tower/pack-core/studio";
import { errorText, GfError } from "../errors.ts";
import type { Config } from "./config.ts";
import { openWorkspace, type Workspace } from "./packs.ts";

/** A studio failure as a Gamefoundry error, keeping the studio's own code in the message. */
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

export const isOnly = (value: unknown): value is Only =>
  typeof value === "string" && Object.hasOwn(ONLY_KINDS, value);

export type RenderResult = MakeResult & { log: string[] };

/**
 * Render the pack's missing media with the configured renderer (`PACK_STUDIO_RENDERER`) or an
 * injected one (tests). Every new take is a draft. A failed asset is logged and reported; the
 * render goes on.
 */
export async function studioRender(
  config: Config,
  packId: string,
  options: { only?: Only | undefined; dryRun?: boolean | undefined } = {},
  injected?: Renderer,
): Promise<RenderResult> {
  const log: string[] = [];
  let renderer = injected;
  if (renderer === undefined && config.renderer !== undefined) {
    renderer = commandRenderer(config.renderer, {
      env: process.env,
      out: (text) => log.push(text),
      err: (text) => log.push(text),
    });
  }
  if (renderer === undefined && options.dryRun !== true) {
    throw new GfError(
      "GF_RENDERER_MISSING",
      `${STUDIO_CODE.noRenderer}: no renderer; set PACK_STUDIO_RENDERER to the program that makes one asset.`,
    );
  }
  const { pack } = await openStudio(config, packId);
  let result: MakeResult;
  try {
    result = await renderPack(pack, renderer ?? (async () => {}), {
      only: options.only,
      dryRun: options.dryRun === true,
    });
  } catch (error) {
    throw studioError(error, `render ${packId}`);
  }
  for (const failure of result.failed) {
    console.error(
      `[GF_STUDIO] render ${packId}: ${failure.code} ${failure.id}: ${failure.message}`,
    );
  }
  return { ...result, log };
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
  // `Object.hasOwn` first: a prototype key such as `constructor` is not an inherited asset.
  if (ws.mode === "story" && Object.hasOwn(pack.merged.assets, id) && !ownsAsset(pack, id)) {
    throw new GfError(
      "GF_BASE_READONLY",
      `${id} comes from ${ws.base.id}, which is read-only in story mode. Override it in this story, or switch to base to redo it.`,
    );
  }
  try {
    return await recordRedo(pack, id, note, { final: options.final === true });
  } catch (error) {
    throw studioError(error, `redo ${id}`);
  }
}
