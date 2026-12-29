// The beat desk's writes (#1297, #1299): a beat's timeline, its words and the pack's style. Server-only.
// Every one is a single write of the open pack's pack.json, and a story never writes the base.
import { type SourceAsset, towerPieceSchema } from "@dark-tower/pack-core";
import {
  ASSET_ID,
  type Authoring,
  type BeatOp,
  type PackBinding,
  type StoredBinding,
  toPackBinding,
} from "../authoring.ts";
import { GfError } from "../errors.ts";
import { isObject, type Json } from "../objects.ts";
import { takeOf } from "../placed.ts";
import { type Opened, rawOf, refuseStale, writePack } from "./edit.ts";
import type { Workspace } from "./packs.ts";
import { placeTakes } from "./place-takes.ts";

const KINDS = new Set(["image", "voice", "caption", "ambient", "music", "sfx"]);

/** A Tower cue is whole without a file. Drums are not made here. */
const isCue = (piece: Json): boolean => {
  const { data } = towerPieceSchema.safeParse(piece.tower);
  return (
    piece.kind === "tower_cue" &&
    piece.file === undefined &&
    data !== undefined &&
    data.kind !== "drums"
  );
};
/** A piece with nothing in it yet, or with a take the author placed on the desk. */
const isEmptyOrTaken = (piece: Json): boolean =>
  KINDS.has(String(piece.kind)) &&
  (takeOf(piece as unknown as SourceAsset) !== undefined || piece.file === undefined);

/** What a timeline names that the pack does not have, where nobody but the desk would see it. */
function goneFrom(
  timeline: Json,
  before: unknown,
  has: (id: string) => boolean,
): string | undefined {
  const refs = (value: unknown): { id: string; what: string; at: unknown }[] =>
    (isObject(value) && Array.isArray(value.clips) ? value.clips.filter(isObject) : []).flatMap(
      (clip) =>
        clip.track === "tower"
          ? [{ id: String(clip.ref), what: "Tower clip", at: clip.startMs }]
          : clip.track === "visual" && typeof clip.mask === "string"
            ? [{ id: clip.mask, what: `mask of the ${clip.kind}`, at: clip.startMs }]
            : [],
    );
  // A beat that named something the pack never had can still be saved.
  const known = new Set(refs(before).map(({ id }) => id));
  const gone = refs(timeline).find(({ id }) => !known.has(id) && !has(id));
  if (gone === undefined) return undefined;
  const when = typeof gone.at === "number" ? ` at ${(gone.at / 1000).toFixed(1)} s` : "";
  return `The ${gone.what}${when} was removed from the pack. Choose it again, or take it off the timeline.`;
}

const text = (body: Json, name: string): string | undefined => {
  const value = body[name];
  if (value === undefined || typeof value === "string") return value;
  throw new GfError("GF_BAD_REQUEST", `"${name}" must be a string.`);
};
const needed = (body: Json, name: string): string => {
  const value = text(body, name);
  if (value) return value;
  throw new GfError("GF_BAD_REQUEST", `"${name}" must be a non-empty string.`);
};

/** Check a request body and return it as a desk op, or undefined when it is another kind of op. */
export function parseBeatOp(body: Json): BeatOp | undefined {
  switch (body.op) {
    case "beat.timeline": {
      const { timeline, pieces } = body;
      if (timeline !== null && !(isObject(timeline) && timeline.type === "timeline"))
        throw new GfError("GF_BAD_REQUEST", '"timeline" must be a timeline, or null to go back.');
      if (pieces !== undefined && !isObject(pieces))
        throw new GfError("GF_BAD_REQUEST", '"pieces" must be an object.');
      return {
        op: "beat.timeline",
        binding: needed(body, "binding"),
        ref: text(body, "ref"),
        pool: text(body, "pool"),
        timeline,
        restore: body.restore === null ? null : text(body, "restore"),
        pieces,
      };
    }
    case "beat.words":
      return {
        op: "beat.words",
        binding: needed(body, "binding"),
        context: text(body, "context"),
        style: text(body, "style"),
      };
    case "pack.style":
      return { op: "pack.style", text: text(body, "text") ?? "" };
    default:
      return undefined;
  }
}

/** The binding to edit, in the open pack's own list. One kept in the old sidecar moves there. */
function bindingIn(
  ws: Workspace,
  raw: Json,
  id: string,
): { entry: PackBinding; stored: StoredBinding } {
  const stored = ws.active.bindings.find((item) => item.id === id);
  if (stored === undefined) {
    const inBase = ws.mode === "story" && ws.base.bindings.some((item) => item.id === id);
    throw new GfError(
      inBase ? "GF_BASE_READONLY" : "GF_EDIT_CONFLICT",
      inBase
        ? "This beat belongs to the base pack, which is read-only while a story is open."
        : "This beat is no longer in the pack. Nothing was written, and your version is still here.",
      inBase ? {} : { conflict: { fields: [], stored: null } },
    );
  }
  const beats = (Array.isArray(raw.beats) ? raw.beats : []) as PackBinding[];
  raw.beats = beats;
  let entry = beats.find((item) => item.id === id);
  if (entry === undefined) {
    entry = toPackBinding(stored);
    beats.push(entry);
  }
  return { entry, stored };
}

const section = (raw: Json, name: string): Json => {
  const found = raw[name];
  if (isObject(found)) return found;
  const made: Json = {};
  raw[name] = made;
  return made;
};

/** A free id for a beat's timeline. */
export function timelineId(binding: string, taken: (id: string) => boolean): string {
  for (let n = 1; ; n++) {
    // The separator is one a binding id cannot hold, so two beats never want the same id.
    const id = n === 1 ? `beat.${binding}` : `beat.${binding}~${n}`;
    if (!taken(id)) return id;
  }
}

/** Apply a desk op. Gives what the beat plays now, and whether a sidecar binding moved. */
export async function applyBeat(
  ws: Workspace,
  op: BeatOp,
  seen: Opened | undefined,
): Promise<{ ref?: string | undefined; authoring?: Authoring | undefined }> {
  const raw = rawOf(ws);
  if (op.op === "pack.style") {
    if (seen) refuseStale("The style", seen, raw.style ?? "", op.text.trim());
    if (op.text.trim() === "") delete raw.style;
    else raw.style = op.text.trim();
    await writePack(ws, raw);
    return {};
  }
  const { entry, stored } = bindingIn(ws, raw, op.binding);
  const words = entry as PackBinding & { context?: string; style?: string };
  const moved = ws.active.authoring.bindings.some((item) => item.id === op.binding)
    ? {
        ...ws.active.authoring,
        bindings: ws.active.authoring.bindings.filter((item) => item.id !== op.binding),
      }
    : undefined;

  if (op.op === "beat.words") {
    const names = (["context", "style"] as const).filter((name) => op[name] !== undefined);
    if (seen) {
      const now = Object.fromEntries(names.map((name) => [name, words[name] ?? ""]));
      const mine = Object.fromEntries(names.map((name) => [name, op[name]?.trim() ?? ""]));
      refuseStale("What this beat says", seen, now, mine);
    }
    for (const name of names) {
      const value = op[name]?.trim() ?? "";
      if (value === "") delete words[name];
      else words[name] = value;
    }
    await writePack(ws, raw);
    return { authoring: moved };
  }

  // Everything that was read to show the beat, as it is now.
  const rows = new Map(ws.rows.filter((row) => row.section === "assets").map((r) => [r.id, r]));
  const entryOf = (id: string) => {
    const row = rows.get(id);
    return row === undefined || row.suppressed ? null : row.value;
  };
  if (seen) {
    const read = isObject(seen.opened) && isObject(seen.opened.values) ? seen.opened.values : {};
    const now = {
      refs: stored.refs,
      values: Object.fromEntries(Object.keys(read).map((id) => [id, entryOf(id)])),
    };
    refuseStale("This beat", seen, now, undefined);
  }

  const assets = section(raw, "assets");
  let list: { refs: string[]; weights?: number[] | undefined } = entry.pool;
  if (op.pool !== undefined) {
    const own = Object.hasOwn(assets, op.pool) ? assets[op.pool] : undefined;
    if (!entry.pool.refs.includes(op.pool) || rows.get(op.pool) === undefined)
      throw new GfError("GF_BAD_REQUEST", `${op.pool} is not something this beat plays.`);
    if (!isObject(own) || own.type !== "pool" || !Array.isArray(own.refs))
      throw new GfError(
        "GF_BASE_READONLY",
        "This beat draws from a list in the base pack, which is read-only while a story is open.",
      );
    list = own as typeof list;
  }
  const { refs } = list;
  const at = placeOf(op, refs, seen);
  if (at < 0)
    throw new GfError("GF_BAD_REQUEST", `${op.ref ?? "Nothing"} is not what this beat plays.`);
  /** What stands in that place now. A newer version the author chose to replace has its own name. */
  const old = refs[at];

  const mine = old !== undefined && Object.hasOwn(assets, old) ? assets[old] : undefined;
  const isTimeline = isObject(mine) && (mine as { type?: unknown }).type === "timeline";
  let ref: string | undefined;
  /** New pieces this save writes. One may hold a take from the author's draft. */
  const fresh: Record<string, SourceAsset> = {};
  if (op.timeline === null && op.restore === null) {
    if (old === undefined) throw new GfError("GF_BAD_REQUEST", "This beat plays nothing already.");
  } else if (op.timeline === null) {
    if (op.restore == null || entryOf(op.restore) === null)
      throw new GfError(
        "GF_EDIT_CONFLICT",
        "What this beat played before is no longer in the pack, so it cannot go back.",
        { conflict: { fields: [], stored: null } },
      );
    ref = op.restore;
  } else {
    for (const [id, piece] of Object.entries(op.pieces ?? {})) {
      const ok =
        ASSET_ID.test(id) &&
        isObject(piece) &&
        piece.type === "atomic" &&
        (isCue(piece) || isEmptyOrTaken(piece));
      if (!ok) throw new GfError("GF_BAD_REQUEST", `"${id}" is not a new piece.`);
      const there = (Object.hasOwn(assets, id) ? assets[id] : undefined) as Json | undefined;
      // An empty piece saved before takes the sound that was found for it.
      const empty =
        takeOf(piece as SourceAsset) !== undefined &&
        there?.type === "atomic" &&
        there.kind === piece.kind &&
        there.file === undefined;
      if (!empty && (there !== undefined || rows.has(id)))
        throw new GfError("GF_ASSET_EXISTS", `The pack already has a piece called ${id}.`);
      // The page copied the rest when the sound was placed, and the words may have changed since.
      const { file, lore } = piece as Extract<SourceAsset, { type: "atomic" }>;
      const made = (
        there === undefined ? { ...piece } : { ...(lore ? { lore } : {}), ...there, file }
      ) as SourceAsset;
      // Nothing writes a status (decision 0008), whatever the page still holds.
      delete (made as { status?: unknown }).status;
      fresh[id] = made;
      assets[id] = made;
    }
    const gone = goneFrom(op.timeline, mine, (id) => Object.hasOwn(assets, id) || rows.has(id));
    if (gone !== undefined) throw new GfError("GF_PACK_INVALID", `Not saved. ${gone}`);
    // The beat's own timeline is written again. One that others play too is left to them. A beat that
    // goes on to this one, or this one to itself, only follows it: that is no second player of it.
    const uses =
      isTimeline && old !== undefined
        ? countOf({ ...raw, assets }, old, (key) => key === "ending")
        : 0;
    ref =
      isTimeline && old !== undefined && uses === 1
        ? old
        : timelineId(op.binding, (id) => rows.has(id) || Object.hasOwn(assets, id));
    // A copy that went on to itself still does.
    const { ending } = op.timeline;
    const itself = isObject(ending) && ending.beat === old && old !== ref;
    assets[ref] = (itself
      ? { ...op.timeline, ending: { ...ending, beat: ref } }
      : op.timeline) as unknown as SourceAsset;
  }
  if (ref === undefined) {
    refs.splice(at, 1);
    list.weights?.splice(at, 1);
  } else refs[at] = ref;
  // Going back leaves no timeline behind that nothing plays.
  if (op.timeline === null && isTimeline && old !== undefined && old !== ref) {
    const { [old]: _, ...others } = assets;
    if (old.startsWith("beat.") && countOf({ ...raw, assets: others }, old) === 0)
      delete assets[old];
  }
  await placeTakes(ws, fresh, () => writePack(ws, raw));
  return { ref, authoring: moved };
}

/**
 * Where the piece the desk edits stands in its list. A save over a newer version finds it by the
 * place it had when the desk opened, because the newer version may go by another name.
 */
function placeOf(
  op: Extract<BeatOp, { op: "beat.timeline" }>,
  refs: readonly string[],
  seen: Opened | undefined,
): number {
  const now = op.ref === undefined ? (refs.length === 0 ? 0 : -1) : refs.indexOf(op.ref);
  if (now >= 0 || seen === undefined || !Object.hasOwn(seen, "over") || !isObject(seen.opened))
    return now;
  const { refs: played, values } = seen.opened;
  const pool = op.pool !== undefined && isObject(values) ? values[op.pool] : undefined;
  const before = op.pool === undefined ? played : isObject(pool) ? pool.refs : undefined;
  if (!Array.isArray(before)) return -1;
  // It was empty, and another window gave it its first piece since.
  if (op.ref === undefined) return before.length === 0 && refs.length === 1 ? 0 : -1;
  return before.length === refs.length ? before.indexOf(op.ref) : -1;
}

/** How many times the pack names an asset, without what stands under the keys to leave out. */
function countOf(
  value: unknown,
  id: string,
  leaveOut: (key: string) => boolean = () => false,
): number {
  if (value === id) return 1;
  const inside = Array.isArray(value)
    ? value
    : isObject(value)
      ? Object.entries(value).flatMap(([key, item]) => (leaveOut(key) ? [] : [item]))
      : [];
  return inside.reduce((sum: number, item) => sum + countOf(item, id, leaveOut), 0);
}
