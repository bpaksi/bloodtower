// Comparing and merging versions of a pack by piece (#1358). Pure.
//
// A piece is its entry and the files the entry names. It is taken whole from one side or the other:
// mixing the fields of two versions could put an approval on a picture its author never saw (DEC-384).
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isObject, type Json } from "../objects.ts";
import type { Change, Choices, Question } from "../sync-state.ts";

export const PACK = "pack.json";
export const SIDECAR = "gamefoundry.json";
const DOCS = [PACK, SIDECAR] as const;
type Doc = (typeof DOCS)[number];

export type PackVersion = {
  commit: string;
  /** Every file but the two documents, as git has it: `<mode> <id>`. */
  files: ReadonlyMap<string, string>;
  docs: Partial<Record<Doc, unknown>>;
};

/** Where one value is in a document. */
type Spot = { doc: Doc; path: string[]; list?: boolean };
type Atom = { spot?: Spot; value: unknown };
type Atoms = Map<string, Atom>;

const SECTIONS = new Set(["assets", "characters", "quests"]);

const byId = (list: unknown): Map<string, Json> | undefined => {
  if (!Array.isArray(list)) return undefined;
  const found = new Map<string, Json>();
  for (const item of list) {
    if (!isObject(item) || typeof item.id !== "string" || found.has(item.id)) return undefined;
    found.set(item.id, item);
  }
  return found;
};

/** `listed` says which lists are read by id: one with a doubtful id in any version is one value. */
function atomsOf(version: PackVersion, listed: ReadonlySet<string>): Atoms {
  const atoms: Atoms = new Map();
  for (const [file, id] of version.files) atoms.set(`file:${file}`, { value: id });
  const entries = (doc: Doc, path: string[], prefix: string, value: Json) => {
    for (const [id, entry] of Object.entries(value))
      atoms.set(`${prefix}:${id}`, { spot: { doc, path: [...path, id] }, value: entry });
  };
  for (const doc of DOCS) {
    const body = version.docs[doc];
    if (!isObject(body)) continue;
    const own = doc === PACK ? "" : "notes.";
    for (const [name, value] of Object.entries(body)) {
      const list = listed.has(`${doc}:${name}`) ? byId(value) : undefined;
      if (list) {
        for (const [id, entry] of list)
          atoms.set(`${own}${name}:${id}`, {
            spot: { doc, path: [name, id], list: true },
            value: entry,
          });
      } else if (isObject(value) && (doc === SIDECAR || SECTIONS.has(name))) {
        entries(doc, [name], `${own}${name}`, value);
      } else if (isObject(value) && name === "overrides") {
        for (const [section, inner] of Object.entries(value)) {
          if (isObject(inner)) entries(doc, [name, section], `overrides.${section}`, inner);
          else
            atoms.set(`setting:overrides.${section}`, {
              spot: { doc, path: [name, section] },
              value: inner,
            });
        }
      } else atoms.set(`setting:${own}${name}`, { spot: { doc, path: [name] }, value });
    }
  }
  return atoms;
}

function listsById(versions: readonly PackVersion[]): Set<string> {
  const found = new Set<string>();
  for (const [doc, name] of [
    [PACK, "beats"],
    [SIDECAR, "bindings"],
  ] as const) {
    const lists = versions
      .map((version) => version.docs[doc])
      .flatMap((body) => (isObject(body) && Object.hasOwn(body, name) ? [body[name]] : []));
    if (lists.length > 0 && lists.every((list) => byId(list))) found.add(`${doc}:${name}`);
  }
  return found;
}

/** Every text in a value. */
function texts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(texts);
  return isObject(value) ? Object.values(value).flatMap(texts) : [];
}

/** The files each atom names, in any of the versions. */
export const filesNamed = (value: unknown, files: { has: (file: string) => boolean }): string[] => [
  ...new Set(texts(value).filter((text) => files.has(text))),
];

/** The atoms that belong together in all versions: each entry with its files, and all who share one. */
function piecesOf(versions: readonly Atoms[]): string[][] {
  const above = new Map<string, string>();
  const top = (key: string): string => {
    let at = key;
    for (let next = above.get(at); next !== undefined && next !== at; next = above.get(at))
      at = next;
    return at;
  };
  const keys = [...new Set(versions.flatMap((atoms) => [...atoms.keys()]))];
  for (const key of keys) above.set(key, key);
  const known = { has: (file: string) => above.has(`file:${file}`) };
  for (const atoms of versions)
    for (const [key, atom] of atoms)
      if (atom.spot)
        for (const file of filesNamed(atom.value, known)) above.set(top(`file:${file}`), top(key));
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const at = top(key);
    groups.set(at, [...(groups.get(at) ?? []), key]);
  }
  return [...groups.values()];
}

/** The same whatever order the keys are in. */
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : isObject(value)
      ? {
          of: Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        }
      : value;

const signature = (keys: readonly string[], atoms: Atoms): string =>
  createHash("sha256")
    .update(
      JSON.stringify(
        keys.map((key) => {
          const atom = atoms.get(key);
          return [key, atom ? [canonical(atom.value)] : null];
        }),
      ),
    )
    .digest("hex");

const named = (keys: readonly string[]) => keys.filter((key) => !key.startsWith("file:"));

const entryOf = (entry: unknown): Json | undefined =>
  !isObject(entry) ? undefined : isObject(entry.value) && "op" in entry ? entry.value : entry;

/** What the game takes the status of a piece of media for. Anything else has none. */
function statusOf(key: string, atom: Atom | undefined): "draft" | "final" | "unmarked" | undefined {
  if (!/^(overrides\.)?assets:/.test(key)) return undefined;
  const value = entryOf(atom?.value);
  if (!value || (typeof value.file !== "string" && value.kind !== "tower_cue")) return undefined;
  return value.status === "draft" ? "draft" : value.status === "final" ? "final" : "unmarked";
}

/** What an approval is of: the files, or what a cue has the Tower do. */
const does = (atom: Atom | undefined): unknown => {
  const { file, stack, tower, cue } = entryOf(atom?.value) ?? {};
  return [file, stack, tower, cue];
};

const common = (a: readonly string[], b: readonly string[]) => a.filter((key) => b.includes(key));
/** Entries that both have stand in another order. What was added or removed does not count. */
const moved = (was: readonly string[], is: readonly string[]) =>
  !isDeepStrictEqual(common(was, is), common(is, was));

/** `pack.json:beats` is the list, and the order of it is a thing of its own: the game reads it. */
const orderKey = (name: string) => `setting:order.${name.slice(name.indexOf(":") + 1)}`;
function idsOf(version: PackVersion, name: string): string[] {
  const at = name.indexOf(":");
  const body = version.docs[name.slice(0, at) as Doc];
  return keysOf(isObject(body) ? body[name.slice(at + 1)] : undefined);
}

/** What `now` has that `before` has not, piece by piece. */
export function changesOf(before: PackVersion, now: PackVersion): Change[] {
  const listed = listsById([before, now]);
  const [old, own] = [atomsOf(before, listed), atomsOf(now, listed)];
  const changes: Change[] = [];
  for (const group of piecesOf([old, own])) {
    if (signature(group, old) === signature(group, own)) continue;
    const files = new Set(
      group.filter(
        (key) => key.startsWith("file:") && !isDeepStrictEqual(old.get(key), own.get(key)),
      ),
    );
    const told = new Set<string>();
    for (const key of named(group)) {
      const [was, is] = [old.get(key), own.get(key)];
      const mine = [was, is]
        .flatMap((atom) => filesNamed(atom?.value, { has: (file) => files.has(`file:${file}`) }))
        .map((file) => `file:${file}`);
      if (mine.length === 0 && isDeepStrictEqual(canonical(was?.value), canonical(is?.value)))
        continue;
      for (const file of mine) told.add(file);
      const status = statusOf(key, is);
      // Only what this version made so: an old piece with other words is not "now final".
      const newly =
        mine.length > 0 || status !== statusOf(key, was) || !isDeepStrictEqual(does(was), does(is));
      changes.push({
        key,
        what: was === undefined ? "new" : is === undefined ? "removed" : "changed",
        ...(newly && (status === "final" || status === "unmarked") ? { mark: status } : {}),
        ...(!newly && status === "unmarked" ? { stillUnmarked: true as const } : {}),
      });
    }
    // A file nothing names is a thing of its own.
    for (const key of files)
      if (!told.has(key))
        changes.push({
          key,
          what: !old.has(key) ? "new" : !own.has(key) ? "removed" : "changed",
        });
  }
  for (const name of listed) {
    const [was, is] = [before, now].map((version) => idsOf(version, name)) as [string[], string[]];
    if (moved(was, is)) changes.push({ key: orderKey(name), what: "changed" });
  }
  const rank = (change: Change) =>
    change.mark === "unmarked" ? 0 : change.mark === "final" ? 1 : 2;
  return changes.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
}

export type Merged = { files: Map<string, string>; docs: Partial<Record<Doc, unknown>> };

const keysOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((item) => (isObject(item) ? [String(item.id)] : []))
    : isObject(value)
      ? Object.keys(value)
      : [];

/**
 * The order of the side that changed it, else theirs. What only the other side has goes behind all that
 * it stood behind there: the game plays the first of two beats that fit equally well.
 */
function ordered(
  base: unknown,
  mine: unknown,
  theirs: unknown,
  pick?: "mine" | "theirs",
): string[] {
  const [was, own, now] = [keysOf(base), keysOf(mine), keysOf(theirs)];
  const first = pick ?? (moved(was, own) && !moved(was, now) ? "mine" : "theirs");
  const [made, other] = first === "mine" ? [[...own], now] : [[...now], own];
  other.forEach((key, at) => {
    if (made.includes(key)) return;
    const last = Math.max(-1, ...other.slice(0, at).map((before) => made.indexOf(before)));
    made.splice(last + 1, 0, key);
  });
  return made;
}

/**
 * No order suits both sides: both moved entries, or one moved them and the other put a new one between.
 * The game plays the first of two beats that fit equally well, so nobody may guess here.
 */
function clash(was: string[], own: string[], now: string[]): boolean {
  if (moved(was, own) && moved(was, now)) return moved(own, now);
  const listOf = (ids: string[]) => ids.map((id) => ({ id }));
  const made = ordered(listOf(was), listOf(own), listOf(now));
  return [own, now].some((side) =>
    side.some(
      (key, at) =>
        !was.includes(key) &&
        side.some(
          (next, then) => at < then !== made.indexOf(key) < made.indexOf(next) && at !== then,
        ),
    ),
  );
}

/** Put one document together from what was taken. `all` holds every atom of the three versions. */
function build(
  doc: Doc,
  sides: readonly [unknown, unknown, unknown],
  taken: Atoms,
  all: readonly Atoms[],
  picks: ReadonlyMap<string, "mine" | "theirs">,
): unknown {
  const at = (body: unknown, path: readonly string[]): unknown =>
    path.reduce<unknown>(
      (value, key) => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined),
      body,
    );
  const [base, mine, theirs] = sides;
  const spots = [...taken.values()].filter((atom) => atom.spot?.doc === doc);
  const values = new Set(
    all.flatMap((atoms) =>
      [...atoms.values()].flatMap((atom) =>
        atom.spot?.doc === doc ? [JSON.stringify(atom.spot.path)] : [],
      ),
    ),
  );
  const make = (path: string[]): unknown => {
    const own = spots.find((atom) => isDeepStrictEqual(atom.spot?.path, path));
    if (own) return own.value;
    // A value nobody took: it is removed.
    if (values.has(JSON.stringify(path))) return undefined;
    const [was, here, there] = [at(base, path), at(mine, path), at(theirs, path)];
    const below = spots.filter((atom) =>
      path.every((key, index) => atom.spot?.path[index] === key),
    );
    const kept = (here === undefined) === (was === undefined) ? there : here;
    if (below.length === 0 && (kept === undefined || path.length === 0)) return undefined;
    if (below.some((atom) => atom.spot?.list && atom.spot.path.length === path.length + 1)) {
      const byKey = new Map(below.map((atom) => [atom.spot?.path.at(-1), atom.value]));
      return ordered(was, here, there, picks.get(`${doc}:${path.join(".")}`)).flatMap((id) =>
        byKey.has(id) ? [byKey.get(id)] : [],
      );
    }
    if (Array.isArray(kept)) return [];
    const made: Json = {};
    for (const key of ordered(was, here, there)) {
      const value = make([...path, key]);
      if (value !== undefined) made[key] = value;
    }
    return made;
  };
  return make([]);
}

/**
 * Bring two versions together from the one they share. A piece changed on one side comes from that
 * side. One that both changed differently is a question, until `choices` answers it for exactly these
 * two versions.
 */
export function mergePacks(
  base: PackVersion,
  mine: PackVersion,
  theirs: PackVersion,
  choices: Choices = {},
): { questions: Question[]; merged: Merged } {
  const listed = listsById([base, mine, theirs]);
  const [was, own, now] = [base, mine, theirs].map((version) => atomsOf(version, listed)) as [
    Atoms,
    Atoms,
    Atoms,
  ];
  const questions: Question[] = [];
  const taken: Atoms = new Map();
  const take = (keys: readonly string[], from: Atoms) => {
    for (const key of keys) {
      const atom = from.get(key);
      if (atom) taken.set(key, atom);
    }
  };
  for (const group of piecesOf([was, own, now])) {
    const [a, b, c] = [was, own, now].map((atoms) => signature(group, atoms));
    if (b === a || b === c) {
      take(group, now);
      continue;
    }
    if (c === a) {
      take(group, own);
      continue;
    }
    const pieces = named(group);
    const key = (pieces.length > 0 ? pieces : group).toSorted()[0] as string;
    const chosen = Object.hasOwn(choices, key) ? choices[key] : undefined;
    if (chosen && chosen.mine === b && chosen.theirs === c) {
      take(group, chosen.keep === "mine" ? own : now);
      continue;
    }
    const side = (id: string | undefined, atoms: Atoms, commit: string) => {
      const values = group.flatMap((name) => {
        const atom = atoms.get(name);
        return atom?.spot ? [[name, atom.value] as const] : [];
      });
      return {
        id: id as string,
        value:
          values.length === 0
            ? null
            : pieces.length === 1
              ? values[0]?.[1]
              : Object.fromEntries(values),
        commit,
        files: group.flatMap((name) =>
          name.startsWith("file:") && atoms.has(name) ? [name.slice(5)] : [],
        ),
      };
    };
    questions.push({
      key,
      pieces: pieces.length > 0 ? pieces : group,
      mine: side(b, own, mine.commit),
      theirs: side(c, now, theirs.commit),
    });
  }
  const picks = new Map<string, "mine" | "theirs">();
  for (const name of listed) {
    const [a, b, c] = [base, mine, theirs].map((version) => idsOf(version, name)) as [
      string[],
      string[],
      string[],
    ];
    if (!clash(a, b, c)) continue;
    const key = orderKey(name);
    const side = (ids: string[], commit: string) => ({
      id: createHash("sha256").update(JSON.stringify(ids)).digest("hex"),
      value: ids,
      commit,
      files: [],
    });
    const question = {
      key,
      pieces: [key],
      mine: side(b, mine.commit),
      theirs: side(c, theirs.commit),
    };
    const chosen = Object.hasOwn(choices, key) ? choices[key] : undefined;
    if (chosen?.mine === question.mine.id && chosen.theirs === question.theirs.id)
      picks.set(name, chosen.keep);
    else questions.push(question);
  }
  const files = new Map<string, string>();
  for (const [key, atom] of taken) if (!atom.spot) files.set(key.slice(5), String(atom.value));
  const docs: Merged["docs"] = {};
  for (const doc of DOCS) {
    const made = build(
      doc,
      [base.docs[doc], mine.docs[doc], theirs.docs[doc]],
      taken,
      [was, own, now],
      picks,
    );
    if (made !== undefined) docs[doc] = made;
  }
  return { questions, merged: { files, docs } };
}
