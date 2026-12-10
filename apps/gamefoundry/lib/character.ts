// The character editor's model: profile fields, the Mood × Asset matrix and its edits. Pure.
import type { SourceCharacter } from "@dark-tower/pack-core";
import { own as ownOf } from "./authoring.ts";

export const PROFILE_FIELDS = [
  "race",
  "age",
  "height",
  "weight",
  "coloring",
  "attire",
  "accent",
  "cadence",
  "motivation",
  "notes",
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export const SLOTS = ["portrait", "mouths", "anchor"] as const;
export type Slot = (typeof SLOTS)[number];
export const MATRIX_COLUMNS = [...SLOTS, "delivery"] as const;
export type MatrixColumn = (typeof MATRIX_COLUMNS)[number];

export type Delivery = {
  style?: string | undefined;
  pace?: number | undefined;
  pitch?: number | undefined;
};

/**
 * One cell. `own` says the mood sets it (otherwise it falls back to the default row). `layer` is
 * where its value comes from in story mode: `inherited` (same as base) or `story` (the story changed
 * it); `undefined` in base mode or for a story's own character.
 */
export type MatrixCell = {
  mood: string | null;
  column: MatrixColumn;
  own: boolean;
  refs?: string[] | undefined;
  delivery?: Delivery | undefined;
  layer?: "inherited" | "story" | undefined;
};

/** Every mood the character names in its voice or presentation, sorted. */
export function moodsOf(character: SourceCharacter): string[] {
  return [
    ...new Set([
      ...Object.keys(character.voice.moods ?? {}),
      ...Object.keys(character.presentation.moods ?? {}),
    ]),
  ].sort();
}

function cellOf(character: SourceCharacter, mood: string | null, column: MatrixColumn): MatrixCell {
  if (column === "delivery") {
    if (mood === null) {
      return { mood, column, own: true, delivery: { style: character.voice.style } };
    }
    const own = ownOf(character.voice.moods, mood);
    return {
      mood,
      column,
      own: own !== undefined,
      delivery: own ?? { style: character.voice.style },
    };
  }
  if (mood === null) {
    return { mood, column, own: true, refs: character.presentation.default[column].refs };
  }
  const own = ownOf(character.presentation.moods, mood)?.[column];
  return {
    mood,
    column,
    own: own !== undefined,
    refs: (own ?? character.presentation.default[column]).refs,
  };
}

const same = (a: MatrixCell, b: MatrixCell | undefined): boolean =>
  b !== undefined &&
  a.own === b.own &&
  JSON.stringify(a.refs ?? null) === JSON.stringify(b.refs ?? null) &&
  JSON.stringify(a.delivery ?? null) === JSON.stringify(b.delivery ?? null);

/** The matrix: the default row, then one row per mood; columns are the slots then delivery. */
export function moodMatrix(character: SourceCharacter, base?: SourceCharacter): MatrixCell[][] {
  const moods = [null, ...moodsOf(character)];
  return moods.map((mood) =>
    MATRIX_COLUMNS.map((column) => {
      const cell = cellOf(character, mood, column);
      if (base === undefined) return cell;
      const baseCell =
        mood === null || moodsOf(base).includes(mood) ? cellOf(base, mood, column) : undefined;
      return { ...cell, layer: same(cell, baseCell) ? "inherited" : "story" };
    }),
  );
}

/** Set (or with `null`, clear back to default) one mood's slot. */
export function setMoodSlot(
  character: SourceCharacter,
  mood: string | null,
  slot: Slot,
  refs: string[] | null,
): SourceCharacter {
  const next = structuredClone(character);
  if (mood === null) {
    if (refs === null) throw new Error("the default slot cannot be cleared; set its refs to [].");
    next.presentation.default[slot] = { ...next.presentation.default[slot], refs };
    return next;
  }
  const moods = { ...(next.presentation.moods ?? {}) };
  const slots = { ...(ownOf(moods, mood) ?? {}) };
  if (refs === null) delete slots[slot];
  else slots[slot] = { type: "pool", refs, mode: "shuffle-bag", replace: false };
  moods[mood] = slots;
  next.presentation.moods = moods;
  return next;
}

/** Set (or with `null`, clear) one mood's delivery. `mood === null` sets the base voice style. */
export function setMoodDelivery(
  character: SourceCharacter,
  mood: string | null,
  delivery: Delivery | null,
): SourceCharacter {
  const next = structuredClone(character);
  const clean = (value: Delivery): Delivery => {
    const out: Delivery = {};
    if (value.style !== undefined && value.style !== "") out.style = value.style;
    if (value.pace !== undefined) out.pace = value.pace;
    if (value.pitch !== undefined) out.pitch = value.pitch;
    return out;
  };
  if (mood === null) {
    const style = delivery?.style;
    if (style === undefined || style === "") delete next.voice.style;
    else next.voice.style = style;
    return next;
  }
  const moods = { ...(next.voice.moods ?? {}) };
  if (delivery === null) delete moods[mood];
  else moods[mood] = clean(delivery);
  next.voice.moods = moods;
  return next;
}

/** Add a mood with nothing of its own yet (it shows the defaults until a cell is set). */
export function addMood(character: SourceCharacter, mood: string): SourceCharacter {
  if (moodsOf(character).includes(mood)) return character;
  const next = structuredClone(character);
  next.presentation.moods = { ...(next.presentation.moods ?? {}), [mood]: {} };
  return next;
}

/** Remove a mood from both the voice and the presentation. */
export function removeMood(character: SourceCharacter, mood: string): SourceCharacter {
  const next = structuredClone(character);
  const moods = { ...(next.presentation.moods ?? {}) };
  delete moods[mood];
  next.presentation.moods = moods;
  const voices = { ...(next.voice.moods ?? {}) };
  delete voices[mood];
  next.voice.moods = voices;
  return next;
}

/** Set one profile field; an empty value removes it. `age` keeps a number when it parses as one. */
export function setProfile(
  character: SourceCharacter,
  field: ProfileField,
  text: string,
): SourceCharacter {
  const next = structuredClone(character);
  const profile = { ...(next.profile ?? {}) } as Record<string, unknown>;
  const trimmed = text.trim();
  if (trimmed === "") delete profile[field];
  else if (field === "age" && /^\d+(\.\d+)?$/.test(trimmed)) profile[field] = Number(trimmed);
  else profile[field] = text;
  next.profile = profile as SourceCharacter["profile"];
  return next;
}
