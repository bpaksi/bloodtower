import type { RuntimePack } from "@dark-tower/pack-core";
import type { StageLibrary } from "@dark-tower/stage-player";
import { stageLibraryFor } from "../components/board/StageLayer.tsx";
import { introLibraryFor } from "../components/title/introMovie.ts";
import { pageServerOrigin } from "./serverOrigin.ts";

/** The compiled base pack, which dresses the game's own pages whatever story is on. */
export type BasePack = {
  readonly manifest: RuntimePack;
  /** One object for the page's life: a new library would start a beat again. */
  readonly library: StageLibrary;
  /** Same base pack with cleaned caption text preserved for `shell.intro` (#1333). */
  readonly introLibrary: StageLibrary;
};

/** A page does not stay dark for longer than this. */
export const BASE_PACK_WAIT_MS = 5000;

let known: BasePack | null = null;
let asking: Promise<BasePack> | null = null;

/** The base pack, when this page has read it already. */
export const knownBasePack = (): BasePack | null => known;

const read = async (): Promise<BasePack> => {
  const url = `${pageServerOrigin()}/packs/base/manifest.json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(BASE_PACK_WAIT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const manifest = (await response.json()) as Partial<RuntimePack> | null;
  if (!manifest?.assets || !Array.isArray(manifest.beats?.base)) {
    throw new Error(`${url} is no compiled pack`);
  }
  const pack = manifest as RuntimePack;
  return {
    manifest: pack,
    library: stageLibraryFor("base", pack),
    introLibrary: introLibraryFor(pack),
  };
};

/** Reads the base pack once. After a failure the next caller asks again. */
export function loadBasePack(): Promise<BasePack> {
  asking ??= read().then(
    (pack) => {
      known = pack;
      return pack;
    },
    (error: unknown) => {
      asking = null;
      throw error;
    },
  );
  return asking;
}
