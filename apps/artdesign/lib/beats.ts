// The beats of a pack as an author reads them (DESIGN.md "The beat desk"): each binding once, in story
// order, under a plain name made from what the pack says of it. An id is never a name. Pure.
import { getBeat, type SourceAsset, TRACK_KINDS } from "@dark-tower/pack-core";
import type { StoredBinding } from "./authoring.ts";
import {
  type Assets,
  type BeatClip,
  type BeatReading,
  type PieceState,
  readBeat,
  refsOfClip,
  rowsOfBeat,
  stateOfClip,
  TRACK_NAMES,
  type Track,
  wordsOf,
} from "./beat-timeline.ts";
import { heading, spoken } from "./names.ts";
import { isObject } from "./objects.ts";
import { takeOf } from "./placed.ts";
import type { Media, Row } from "./rows.ts";

export type BeatPart = { track: Track; name: string; state: PieceState };
export type BeatCard = {
  id: string;
  title: string;
  /** When the game plays it, in words. */
  when: string;
  /** The first line, else the start of what happens. */
  opening?: string | undefined;
  picture?: Media | undefined;
  parts: BeatPart[];
  /** What it can play: one asset each, one of them chosen when the beat fires. */
  variants: BeatVariant[];
};
export type BeatVariant = {
  ref: string;
  /** The pool asset the ref sits in, when the binding names a pool. */
  pool?: string | undefined;
};
export type BeatGroup = { title: string; beats: BeatCard[] };

const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const KINGDOMS: Record<string, string> = { N: "north", E: "east", S: "south", W: "west" };
const TERRAINS: Record<string, string> = {
  desert: "the desert",
  hills: "the hills",
  mountains: "the mountains",
  lake: "a lake",
  forest: "a forest",
  grasslands: "the grasslands",
};

/** The assets of the open pack as they play, by id. */
export function assetsOf(rows: readonly Row[]): Assets {
  return Object.fromEntries(
    rows.flatMap((row) =>
      row.section === "assets" && !row.suppressed ? [[row.id, row.value as SourceAsset]] : [],
    ),
  );
}

/** An asset's state in the author's words: a flat stand-in is not there yet. */
export function statesOf(rows: readonly Row[], pieces: Assets = {}): (id: string) => PieceState {
  const byId = new Map(
    rows.flatMap((row) => (row.section === "assets" ? [[row.id, row] as const] : [])),
  );
  return (id) => {
    const row = byId.get(id);
    const piece = Object.hasOwn(pieces, id) ? pieces[id] : undefined;
    // A Tower cue is whole without a file.
    if (piece && (takeOf(piece) || (piece.type === "atomic" && piece.kind === "tower_cue")))
      return "draft";
    return row === undefined || row.standIn || row.suppressed ? "missing" : row.status;
  };
}

/** Does the player show this speaker's portrait? Only when the character has a picture for it. */
export function portrayedIn(
  rows: readonly Row[],
  assets: Assets,
): (character: string, mood?: string) => boolean {
  const byId = new Map(
    rows.flatMap((row) => (row.section === "characters" ? [[row.id, row.value] as const] : [])),
  );
  return (character, mood) => {
    const value = byId.get(character);
    const presentation = isObject(value) ? value.presentation : undefined;
    if (!isObject(presentation)) return false;
    const moods = isObject(presentation.moods) ? presentation.moods : {};
    return [mood === undefined ? undefined : moods[mood], presentation.default].some((look) => {
      const pool = isObject(look) && isObject(look.portrait) ? look.portrait.refs : undefined;
      return (
        Array.isArray(pool) &&
        pool.some((id) => {
          const asset = typeof id === "string" ? assets[id] : undefined;
          return asset?.type === "atomic" && asset.file !== undefined;
        })
      );
    });
  };
}

/** What a binding can play, one entry each. A pool asset it names is opened up. */
export function variantsOf(refs: readonly string[], assets: Assets): BeatVariant[] {
  return refs.flatMap((ref): BeatVariant[] => {
    const asset = Object.hasOwn(assets, ref) ? assets[ref] : undefined;
    return asset?.type === "pool" ? asset.refs.map((id) => ({ ref: id, pool: ref })) : [{ ref }];
  });
}

/** Where a clip that plays an asset is, in the first beat that plays it. */
export type BeatPlace = { beat: string; variant: number; clip: string };

export function placeIn(
  groups: readonly BeatGroup[],
  assets: Assets,
  id: string,
): BeatPlace | undefined {
  for (const { beats } of groups)
    for (const card of beats)
      for (const [variant, { ref }] of card.variants.entries()) {
        const read = readBeat(ref, assets, { lengths: () => 1, portrayed: () => true });
        const clip = read.timeline.clips.find(
          (item) =>
            refsOfClip(item).includes(id) ||
            (item.track === "dialogue" &&
              item.voice !== undefined &&
              id === `${item.voice}.caption`),
        );
        if (clip) return { beat: card.id, variant, clip: clip.id };
      }
  return undefined;
}

// A piece no beat plays is worked on as a beat with that one piece in it, so everything that asks for a
// beat and a clip needs to know nothing else.
const ALONE = "piece:";
/** The clip of a beat that is one piece. */
export const ALONE_CLIP = "piece";
export const aloneBeat = (id: string): string => `${ALONE}${id}`;
export const aloneIn = (beat: string): string | undefined =>
  beat.startsWith(ALONE) ? beat.slice(ALONE.length) : undefined;

/** A piece as the only clip of a timeline, or undefined when it is not something a beat can play. */
export function aloneClip(id: string, assets: Assets): BeatClip | undefined {
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
  if (asset?.type !== "atomic") return undefined;
  const at = { id: ALONE_CLIP, startMs: 0, durationMs: 1000 };
  const { kind } = asset;
  if (kind === "voice") {
    const caption = `${id}.caption`;
    return {
      ...at,
      track: "dialogue",
      voice: id,
      ...(Object.hasOwn(assets, caption) ? { caption } : {}),
    };
  }
  const track = (["picture", "ambience", "music", "effects"] as const).find((name) =>
    (TRACK_KINDS[name] as readonly string[]).includes(kind),
  );
  return track && { ...at, track, ref: id };
}

type Scope = Record<string, string | undefined>;
type Facts = {
  chapters: Record<string, unknown>[];
  buildings: Map<string, string>;
  characters: Map<string, string>;
  /** Everything the packs say, to find a name as it is written. */
  words: string;
};

/** A place by its name as the packs write it (`egans-end` is Egan's End), else from its id. */
function place(space: string, facts: Facts): string {
  const slug = space.replace(/^[A-Z]-/, "");
  const letters = [...slug].map((at) => (at === "-" ? "[ -]" : `${at}['’]?`)).join("");
  const written = new RegExp(`\\b${letters.replace(/\['’\]\?$/, "")}\\b`, "gi");
  const found = facts.words.match(written)?.find((name) => /^\p{Lu}/u.test(name));
  return found ?? heading(slug);
}

const an = (noun: string): string => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/** Where it happens, as it reads after "in", or after "at" for one named place. */
function whereOf(scope: Scope, facts: Facts): string | undefined {
  const kingdom = scope.kingdom && KINGDOMS[scope.kingdom];
  if (scope.space) return place(scope.space, facts);
  if (scope.building_type) {
    const building = facts.buildings.get(scope.building_type) ?? spoken(scope.building_type);
    return `${an(building.toLowerCase())}${kingdom ? ` in the ${kingdom}` : ""}`;
  }
  if (scope.terrain) {
    const terrain = TERRAINS[scope.terrain] ?? scope.terrain;
    return `${terrain}${kingdom ? ` in the ${kingdom}` : ""}`;
  }
  return kingdom ? `the ${kingdom}` : undefined;
}

const inOrAt = (binding: StoredBinding): string => (binding.scope.space ? "at" : "in");

/** A binding's name, from the moment it answers and where or to whom that happens. */
function nameOf(binding: StoredBinding, facts: Facts): string {
  const scope = binding.scope as Scope;
  const first = binding.guard?.first_visit === true;
  const where = whereOf(scope, facts);
  const who = scope.boss ? (facts.characters.get(scope.boss) ?? heading(scope.boss)) : "The boss";
  const chapter = facts.chapters.find((item) => item.id === binding.guard?.chapter);
  const number = chapter ? `Chapter ${chapter.index}` : "A chapter";
  switch (binding.beat) {
    case "space.arrive": {
      const there = where ? `${inOrAt(binding)} ${where}` : "anywhere";
      return first ? `First arrival ${there}` : `Arriving ${there}`;
    }
    case "building.enter":
      return first ? `First time in ${where ?? "a building"}` : `Entering ${where ?? "a building"}`;
    case "building.leave":
      return `Leaving ${where ?? "a building"}`;
    case "day.dawn":
      return "A new day";
    case "dungeon.enter":
      return "Entering a dungeon";
    case "dungeon.corridor":
      return "Along a corridor";
    case "dungeon.listen.quiet":
      return "Listening, and nothing is there";
    case "dungeon.listen.danger":
      return "Listening, and something is there";
    case "battle.start":
      return "A battle begins";
    case "battle.hit":
      return "A hit lands";
    case "battle.victory":
      return "A battle is won";
    case "battle.defeat":
      return "A battle is lost";
    case "boss.reveal":
      return `${who} revealed`;
    case "boss.phase_change":
      return `${who} changes`;
    case "boss.defeat":
      return `${who} falls`;
    case "chapter.start":
      return `${number} opens`;
    case "chapter.end":
      return `${number} closes`;
    case "seal.break":
      return "A seal breaks";
    case "finale.approach":
      return "The last approach";
    case "finale.choice":
      return "The last choice";
    case "finale.ending":
      return "The ending";
    default:
      return spoken(binding.beat.replace(/\./g, "-"));
  }
}

/** When it plays, as a sentence. */
function whenOf(binding: StoredBinding, facts: Facts): string {
  const moment = getBeat(binding.beat)?.when ?? "The game asks for it.";
  const where = whereOf(binding.scope as Scope, facts);
  const only = [
    ...(where ? [`${inOrAt(binding)} ${where}`] : []),
    ...(binding.guard?.first_visit === true ? ["the first time"] : []),
  ];
  return only.length > 0 ? `${moment} Only ${only.join(", ")}.` : moment;
}

const LAST = "Endings";
const ANY = "Any time";

/** The heading a binding stands under: its chapter, the endings, or any time. */
function groupOf(binding: StoredBinding, facts: Facts): number | string {
  const scope = binding.scope as Scope;
  const { chapters } = facts;
  const guarded = chapters.findIndex((chapter) => chapter.id === binding.guard?.chapter);
  if (guarded !== -1) return guarded;
  if (binding.beat.startsWith("finale.")) return LAST;
  if (binding.beat.startsWith("boss.") && chapters.length > 0) return chapters.length - 1;
  const placed = chapters.findIndex((chapter) =>
    list(chapter.quests).some(({ place: at }) => {
      if (!isObject(at) || typeof at.space !== "string") return false;
      if (scope.space !== undefined) return at.space === scope.space;
      return (
        scope.building_type !== undefined &&
        at.type === scope.building_type &&
        (scope.kingdom === undefined || at.space.startsWith(`${scope.kingdom}-`))
      );
    }),
  );
  return placed === -1 ? ANY : placed;
}

/** Within a chapter: what opens it, then its places, its boss, and what closes it. */
const ORDER = [
  "chapter.start",
  "space.",
  "building.",
  "dungeon.",
  "battle.",
  "seal.",
  "boss.",
  "chapter.end",
];
const rankOf = (binding: StoredBinding): number => {
  const at = ORDER.findIndex((start) => binding.beat.startsWith(start));
  return at === -1 ? ORDER.length : at;
};

const firstSentence = (words: string): string => /^.*?[.!?](?=\s|$)/s.exec(words)?.[0] ?? words;

/** One beat's card. */
function cardOf(
  binding: StoredBinding & { context?: string | undefined },
  title: string,
  facts: Facts,
  look: {
    assets: Assets;
    rows: ReadonlyMap<string, Row>;
    stateOf: (id: string) => PieceState;
    portrayed: (character: string, mood?: string) => boolean;
  },
): BeatCard {
  const variants = variantsOf(binding.refs, look.assets);
  const readings: BeatReading[] = variants.map(({ ref }) =>
    // The cards show no times, so nothing has to be measured for them.
    readBeat(ref, look.assets, { lengths: () => 1, portrayed: look.portrayed }),
  );
  const parts = new Map<Track, PieceState>();
  const rank: PieceState[] = ["final", "draft", "missing"];
  let picture: Media | undefined;
  let line: string | undefined;
  for (const { timeline } of readings) {
    for (const { track, clips } of rowsOfBeat(timeline, look.assets)) {
      for (const clip of clips) {
        const state = stateOfClip(clip, timeline, look.stateOf);
        const known = parts.get(track);
        if (state && (known === undefined || rank.indexOf(state) > rank.indexOf(known)))
          parts.set(track, state);
        if (clip.track === "picture") picture ??= look.rows.get(clip.ref)?.media;
        if (clip.track === "dialogue") line ??= wordsOf(look.assets, clip);
      }
    }
  }
  const context = text(binding.context);
  return {
    id: binding.id,
    title,
    when: whenOf(binding, facts),
    opening: line ?? (context && firstSentence(context)),
    picture,
    parts: [...parts].map(([track, state]) => ({ track, name: TRACK_NAMES[track], state })),
    variants,
  };
}

/** Every binding of the open pack once, in story order. */
export function beatsOf(input: {
  rows: readonly Row[];
  /** The open pack's own bindings. */
  bindings: readonly StoredBinding[];
  /** The open pack as stored, and the base under it. */
  pack: unknown;
  base: unknown;
}): BeatGroup[] {
  const { rows, bindings } = input;
  const of = (key: string) =>
    [input.base, input.pack].flatMap((pack) => list(isObject(pack) ? pack[key] : undefined));
  const facts: Facts = {
    chapters: list(isObject(input.pack) ? input.pack.chapters : undefined).sort(
      (a, b) => Number(a.index) - Number(b.index),
    ),
    buildings: new Map(of("building_types").map((type) => [String(type.id), String(type.name)])),
    characters: new Map(
      rows.flatMap((row) => (row.section === "characters" ? [[row.id, row.name] as const] : [])),
    ),
    words: JSON.stringify([input.pack, input.base]),
  };
  const assets = assetsOf(rows);
  const look = {
    assets,
    rows: new Map(
      rows.flatMap((row) => (row.section === "assets" ? [[row.id, row] as const] : [])),
    ),
    stateOf: statesOf(rows),
    portrayed: portrayedIn(rows, assets),
  };
  // Two bindings for the same moment never share a name.
  const names = bindings.map((binding) => nameOf(binding, facts));
  const titles = names.map((name, i) => {
    const before = names.slice(0, i).filter((other) => other === name).length;
    return before === 0 ? name : `${name}, ${before + 1}`;
  });
  const headings = [
    ...facts.chapters.map((chapter) => `Chapter ${chapter.index}, ${heading(chapter.id)}`),
    LAST,
    ANY,
  ];
  const placed = bindings.map((binding, i) => {
    const group = groupOf(binding, facts);
    return {
      group: typeof group === "number" ? (headings[group] ?? ANY) : group,
      rank: rankOf(binding),
      card: cardOf(binding, titles[i] ?? "", facts, look),
    };
  });
  return headings.flatMap((title) => {
    const beats = placed.filter((item) => item.group === title).sort((a, b) => a.rank - b.rank);
    return beats.length === 0 ? [] : [{ title, beats: beats.map((item) => item.card) }];
  });
}

/** The assets some beat of the open pack plays. The rest hang under their own heading. */
export function usedBy(groups: readonly BeatGroup[], rows: readonly Row[]): ReadonlySet<string> {
  const assets = assetsOf(rows);
  const used = new Set<string>();
  for (const { beats } of groups) {
    for (const { variants } of beats) {
      for (const { ref, pool } of variants) {
        if (pool !== undefined) used.add(pool);
        const read = readBeat(ref, assets, { lengths: () => 1, portrayed: () => true });
        for (const id of read.reads) used.add(id);
      }
    }
  }
  // A line's caption goes with its recording.
  for (const id of [...used]) if (Object.hasOwn(assets, `${id}.caption`)) used.add(`${id}.caption`);
  return used;
}
