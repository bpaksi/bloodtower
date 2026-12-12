// Pull a Gamefoundry Concept Lab sample into an asset row as a new draft take. Server-only.
//
// This is the one AI-adjacent write, so it lives apart from `lib/server/ai.ts` (which only suggests).
// DEC-384: the take is always a `draft`; nothing here approves an asset. The open pack must own the
// row, so in story mode the read-only base pack is refused (GF_BASE_READONLY).
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { AtomicKind } from "@dark-tower/pack-core";
import { MEDIA_EXTENSIONS } from "@dark-tower/pack-core/compiler";
import { KIND_DIR } from "@dark-tower/pack-core/studio";
import { own } from "../../../lib/authoring.ts";
import { AUDIO_KINDS, IMAGE_KINDS } from "../../../lib/drop.ts";
import { storedValueFor } from "../../../lib/edit-target.ts";
import { errorText, GfError } from "../../../lib/errors.ts";
import type { Fetch } from "../../../lib/server/ai.ts";
import { assetOf, editableRow } from "../../../lib/server/authoring.ts";
import type { AiConfig } from "../../../lib/server/config.ts";
import { checkDraft } from "../../../lib/server/draft.ts";
import { isObject, rawOf, setIn, writePack } from "../../../lib/server/edit.ts";
import type { Workspace } from "../../../lib/server/packs.ts";

/** What an imported Concept Lab reference became. */
export type ConceptImport = {
  id: string;
  /** The new take's file, relative to the open pack. */
  file: string;
  /** The reference's Gamefoundry id. */
  reference: number | string;
  /** The credit line to keep with the take, when Gamefoundry gave one. */
  credit?: string | undefined;
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Fetch from Gamefoundry for an author's own action: stopped is GF_AI_OFFLINE, a bad answer GF_AI_RESPONSE. */
async function gamefoundryGet(config: AiConfig, fetchImpl: Fetch, url: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(config.timeoutMs) });
  } catch (error) {
    throw new GfError("GF_AI_OFFLINE", `${url}: ${errorText(error)}`, { cause: error });
  }
  if (!response.ok) throw new GfError("GF_AI_RESPONSE", `${url} answered ${response.status}.`);
  return response;
}

type Picked = { reference: number | string; name: string; url: string; credit?: string };

/** The first media file of the sample whose type fits `kind`, for the pinned reference asked for. */
function pickReference(
  sample: unknown,
  root: string,
  kind: AtomicKind,
  wanted: number | string | undefined,
): Picked {
  const references = isObject(sample) && Array.isArray(sample.references) ? sample.references : [];
  const prefix = IMAGE_KINDS.includes(kind) ? "image/" : "audio/";
  const allowed = own(MEDIA_EXTENSIONS, kind) ?? [];
  for (const reference of references) {
    if (!isObject(reference)) continue;
    const id = reference.id;
    if (typeof id !== "number" && typeof id !== "string") continue;
    if (wanted !== undefined && String(id) !== String(wanted)) continue;
    const files = Array.isArray(reference.files) ? reference.files : [];
    for (const item of files) {
      if (!isObject(item)) continue;
      const name = text(item.name);
      const type = text(item.mediaType);
      const where = text(item.streamUrl) || text(item.url);
      if (name === "" || where === "") continue;
      if (type !== "" && !type.startsWith(prefix)) continue;
      if (!allowed.includes(extname(name).toLowerCase())) continue;
      const attribution = isObject(reference.attribution) ? reference.attribution : {};
      const credit = text(attribution.creditLine).trim();
      return {
        reference: id,
        name,
        url: new URL(where, `${root}/`).href,
        ...(credit === "" ? {} : { credit }),
      };
    }
  }
  const what = wanted === undefined ? "a pinned reference" : `pinned reference ${wanted}`;
  throw new GfError(
    "GF_AI_RESPONSE",
    `the Concept Lab sample has no ${kind} file in ${what}; pin a ${prefix.slice(0, -1)} reference first.`,
  );
}

/**
 * Pull a Concept Lab sample's pinned picture or sound into an asset row as a new `draft` take. An
 * earlier draft file moves to `rejects`; a final one is never replaced here (redo it first).
 */
export async function importConceptSample(
  config: AiConfig,
  ws: Workspace,
  rowKey: string,
  request: { session: string; reference?: number | string | undefined },
  options: { fetch?: Fetch | undefined } = {},
): Promise<ConceptImport> {
  const fetchImpl = options.fetch ?? fetch;
  const row = editableRow(ws, rowKey);
  const entry = assetOf(row, "atomic");
  const kind = entry.kind as AtomicKind;
  if (!IMAGE_KINDS.includes(kind) && !AUDIO_KINDS.includes(kind)) {
    throw new GfError("GF_NOT_EDITABLE", `${row.key} is not a picture or sound asset.`);
  }
  const previous = typeof entry.file === "string" ? entry.file : undefined;
  if (previous !== undefined && entry.status !== "draft") {
    throw new GfError(
      "GF_NOT_EDITABLE",
      `${row.key} is final; redo it first, then pull a sample into the empty take.`,
    );
  }
  if (row.editPath === undefined) throw new GfError("GF_READONLY", `${row.key} is read-only.`);

  const root = config.url.replace(/\/v1$/, "");
  const sampleUrl = `${root}/api/concepts/${encodeURIComponent(request.session)}/sample`;
  let sample: unknown;
  try {
    sample = await (await gamefoundryGet(config, fetchImpl, sampleUrl)).json();
  } catch (error) {
    if (error instanceof GfError) throw error;
    throw new GfError("GF_AI_RESPONSE", `${sampleUrl} is not JSON: ${errorText(error)}`, {
      cause: error,
    });
  }
  const picked = pickReference(sample, root, kind, request.reference);
  const bytes = new Uint8Array(
    await (await gamefoundryGet(config, fetchImpl, picked.url)).arrayBuffer(),
  );
  const ext = extname(picked.name).toLowerCase();
  checkDraft({ id: row.id, kind, file: { name: picked.name, bytes } });

  // The file first, never over an existing one; a failed pack write removes it again.
  const dir = own(KIND_DIR, kind) ?? "media";
  let file = "";
  for (let n = 1; ; n++) {
    file = `${dir}/${row.id}-concept${n === 1 ? "" : `-${n}`}${ext}`;
    const target = join(ws.active.dir, file);
    await mkdir(dirname(target), { recursive: true });
    try {
      await writeFile(target, bytes, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && n < 50) continue;
      throw new GfError("GF_PACK_WRITE", `cannot write ${target}: ${errorText(error)}`, {
        cause: error,
      });
    }
  }
  if (previous !== undefined) {
    entry.rejects = [
      ...(Array.isArray(entry.rejects) ? (entry.rejects as unknown[]) : []),
      previous,
    ];
  }
  entry.file = file;
  entry.status = "draft";
  try {
    const raw = rawOf(ws);
    setIn(raw, row.editPath, storedValueFor(row, entry));
    await writePack(ws, raw);
  } catch (error) {
    const target = join(ws.active.dir, file);
    await rm(target, { force: true }).catch((cleanup: unknown) => {
      console.error(`[GF_PACK_WRITE] cannot remove ${target}: ${errorText(cleanup)}`);
    });
    throw error;
  }
  return {
    id: row.id,
    file,
    reference: picked.reference,
    ...(picked.credit === undefined ? {} : { credit: picked.credit }),
  };
}
