import { dialogFileText } from "@asset-studio/formats";
import { CAPTION_MAX } from "../lint/lint.ts";
import type { ExportIndex } from "./exportIndex.ts";

/** One pack `assets/index.json` entry, as `assets:pack` writes it. */
export interface MappedEntry {
  kind: string;
  file: string;
  size: unknown;
  captions: string[];
  status: "draft" | "final";
}

/** Where one sentence ends and the next starts; a closing quote stays with its sentence. */
const SENTENCE_BREAK = /(?<=[.!?]["'\u201d\u2019]?)\s+/u;

const shownLength = (text: string) => [...dialogFileText(text)].length;

/**
 * A voiced line's captions: its raw text, or, when that shows over the cap (DEC-576), whole
 * sentences gathered into as few captions as fit. A sentence that is too long on its own stays
 * long, so the lint still reports it.
 */
export const captionsFor = (text: string): string[] => {
  try {
    if (shownLength(text) <= CAPTION_MAX) return [text];
    const captions: string[] = [];
    for (const sentence of text.split(SENTENCE_BREAK)) {
      const last = captions.at(-1);
      const joined = last === undefined ? sentence : `${last} ${sentence}`;
      if (last !== undefined && shownLength(joined) <= CAPTION_MAX) {
        captions[captions.length - 1] = joined;
      } else captions.push(sentence);
    }
    return captions;
  } catch {
    // Bad pause markup. Hand the text over whole: the lint reports it under its asset id.
    return [text];
  }
};

/**
 * Export entry to pack entry. Key, kind, file, size and status are the export's, verbatim; the
 * status is never raised (a draft stays a draft). A voiced line's captions come from its raw text
 * (`captionsFor`); the lint strips pause markup. The speaker is dropped.
 */
export const mapExport = (index: ExportIndex): Record<string, MappedEntry> => {
  const out: Record<string, MappedEntry> = {};
  for (const id of Object.keys(index.assets).sort()) {
    const e = index.assets[id];
    if (e === undefined) continue;
    out[id] = {
      kind: e.kind,
      file: e.file,
      size: e.size,
      captions: e.kind === "line" && e.text !== undefined ? captionsFor(e.text) : [],
      status: e.status,
    };
  }
  return out;
};

/** The index as written: key-sorted, two-space indent, trailing newline. */
export const serializeIndex = (assets: Record<string, MappedEntry>): string =>
  `${JSON.stringify({ assets }, null, 2)}\n`;
