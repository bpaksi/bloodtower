// Gamefoundry's GameArt catalog (#1030): search it, preview its files and import one as a draft.
// Server-only. Every request goes to the Gamefoundry origin, on a path built here from a numeric id
// and a checked file name; the URLs an answer carries are never followed, and a redirect fails.
//
// DEC-384: an import goes through `addDraftAsset`, so it is always a draft.
import { extname } from "node:path";
import type { AtomicKind } from "@dark-tower/pack-core";
import { MEDIA_EXTENSIONS } from "@dark-tower/pack-core/compiler";
import type { AssetTags } from "../authoring.ts";
import { errorText, GfError } from "../errors.ts";
import type { Config } from "./config.ts";
import { addDraftAsset, DROP_MAX_BYTES } from "./draft.ts";

const DEFAULT_URL = "http://127.0.0.1:8000";
const PAGE = 20;
const TIMEOUT_MS = 15_000;

/** Only what Artdesign can put in a pack, so never an SVG or an archive. */
const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

/** Where Gamefoundry is, and how to reach it (tests inject both). */
export type GameArtSource = { url?: string | undefined; fetch?: typeof fetch | undefined };

export type GameArtModality = "image" | "audio";

export type GameArtFile = { name: string; size?: number | undefined };

export type GameArtItem = {
  id: number;
  title: string;
  author: string;
  licenses: string[];
  tags: string[];
  files: GameArtFile[];
};

export type GameArtSearch =
  | { available: true; total: number; hasMore: boolean; items: GameArtItem[] }
  | { available: false; reason: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const unusable = (what: string) => new GfError("GF_AI_RESPONSE", `GameArt: ${what}.`);

/** Thrown for a stopped Gamefoundry, or one without its art catalog. */
class Off extends Error {}

async function ask(source: GameArtSource, path: string): Promise<Response> {
  const base = new URL(source.url ?? process.env.GAMEFOUNDRY_URL ?? DEFAULT_URL);
  const url = new URL(`${base.pathname.replace(/\/$/, "")}${path}`, base.origin);
  let response: Response;
  try {
    response = await (source.fetch ?? fetch)(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new Off(`Gamefoundry is not answering at ${base.origin}: ${errorText(error)}`);
  }
  if (response.status === 503) throw new Off("Gamefoundry has no GameArt catalog.");
  if (!response.ok) throw unusable(`${url.pathname} answered ${response.status}`);
  return response;
}

async function askJson(source: GameArtSource, path: string): Promise<Record<string, unknown>> {
  const response = await ask(source, path);
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw unusable(`the answer is not JSON (${errorText(error)})`);
  }
  if (!isObject(body)) throw unusable("the answer is not an object");
  return body;
}

/** A file name is a relative path inside one asset, of a type Artdesign plays. */
function safeName(name: string): boolean {
  const parts = name.split("/");
  return (
    !name.includes("\\") &&
    parts.every((part) => part !== "" && part !== "." && part !== "..") &&
    Object.hasOwn(TYPES, extname(name).toLowerCase())
  );
}

const cachedFiles = (item: Record<string, unknown>): GameArtFile[] =>
  (Array.isArray(item.files) ? item.files : [])
    .filter(isObject)
    .filter((file) => file.cached === true && safeName(text(file.name)))
    .map((file) => ({
      name: text(file.name),
      ...(typeof file.size === "number" ? { size: file.size } : {}),
    }));

const itemOf = (item: Record<string, unknown>): GameArtItem => ({
  id: Number(item.id),
  title: text(item.title),
  author: text(item.author),
  licenses: texts(item.licenses),
  tags: texts(item.tags),
  files: cachedFiles(item),
});

export async function searchGameArt(
  query: {
    q?: string | undefined;
    modality: GameArtModality;
    tags?: string | undefined;
    offset?: number | undefined;
  },
  source: GameArtSource = {},
): Promise<GameArtSearch> {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  params.set("type", query.modality);
  if (query.tags) params.set("tags", query.tags);
  params.set("limit", String(PAGE));
  params.set("offset", String(query.offset ?? 0));
  let body: Record<string, unknown>;
  try {
    body = await askJson(source, `/api/art/search?${params}`);
  } catch (error) {
    if (!(error instanceof Off)) throw error;
    // Expected when Gamefoundry is stopped: the panel says so, and nothing is wrong.
    console.debug(`[GameArt] off: ${error.message}`);
    return { available: false, reason: error.message };
  }
  if (!Array.isArray(body.items)) throw unusable("the search answer has no items");
  return {
    available: true,
    total: Number(body.total) || 0,
    hasMore: body.hasMore === true,
    items: body.items.filter(isObject).map(itemOf),
  };
}

/** An action the author asked for, so a stopped Gamefoundry is an error here. */
async function needed<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (error) {
    if (error instanceof Off) throw new GfError("GF_AI_OFFLINE", error.message);
    throw error;
  }
}

async function readCapped(response: Response): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > DROP_MAX_BYTES) {
        throw new GfError("GF_DROP_INVALID", "the GameArt file is larger than the drop limit.");
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof GfError) throw error;
    throw unusable(`the file did not arrive (${errorText(error)})`);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function gameArtMedia(
  id: number,
  name: string,
  source: GameArtSource = {},
): Promise<{ bytes: Uint8Array; type: string }> {
  if (!Number.isSafeInteger(id) || id < 0 || !safeName(name)) {
    throw new GfError("GF_BAD_REQUEST", "that is not a GameArt image or sound file.");
  }
  const path = name.split("/").map(encodeURIComponent).join("/");
  const bytes = await needed(async () =>
    readCapped(await ask(source, `/api/art/assets/${id}/files/${path}`)),
  );
  return { bytes, type: TYPES[extname(name).toLowerCase()] as string };
}

export type GameArtImport = {
  gameartId: number;
  file: string;
  id: string;
  kind: string;
  /** A pool row key: the new asset joins that pool. */
  pool?: string | undefined;
};

/** Add one catalog file to the open pack as a draft, with where it came from in the sidecar. */
export async function importGameArt(
  config: Config,
  packId: string,
  input: GameArtImport,
  source: GameArtSource = {},
): Promise<{ id: string; file?: string | undefined }> {
  const { gameartId } = input;
  if (!Number.isSafeInteger(gameartId) || gameartId < 0) {
    throw new GfError("GF_BAD_REQUEST", '"gameartId" must be a catalog id.');
  }
  const detail = await needed(() => askJson(source, `/api/art/assets/${gameartId}`));
  const listed = cachedFiles(detail).some((file) => file.name === input.file);
  const allowed = Object.hasOwn(MEDIA_EXTENSIONS, input.kind)
    ? MEDIA_EXTENSIONS[input.kind as AtomicKind]
    : undefined;
  if (!listed || !allowed?.includes(extname(input.file).toLowerCase())) {
    throw new GfError(
      "GF_DROP_INVALID",
      `"${input.file}" is not a downloaded file of GameArt ${gameartId} that a ${input.kind} can use.`,
    );
  }
  const { bytes } = await gameArtMedia(gameartId, input.file, source);
  const found = itemOf(detail);
  const attribution = isObject(detail.attribution) ? detail.attribution : {};
  // `source` is kept by the sidecar beside the tags: who made it and under which licence.
  const tags: AssetTags & { source: Record<string, unknown> } = {
    tags: ["gameart", ...found.tags],
    source: {
      gameartId,
      file: input.file,
      title: found.title,
      author: found.author,
      licenses: found.licenses,
      creditLine: text(attribution.creditLine),
      sourceUrl: text(attribution.sourceUrl) || text(detail.url),
    },
  };
  return addDraftAsset(config, packId, {
    id: input.id,
    kind: input.kind as AtomicKind,
    file: { name: input.file, bytes },
    pool: input.pool,
    tags,
  });
}
