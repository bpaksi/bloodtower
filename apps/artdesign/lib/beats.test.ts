// The beats list (#1296): every binding once, in story order, under a name and not an id.
import { readFileSync } from "node:fs";
import { sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { fromPackBinding, type StoredBinding } from "./authoring.ts";
import {
  ALONE_CLIP,
  aloneBeat,
  aloneClip,
  aloneIn,
  assetsOf,
  type BeatCard,
  beatsOf,
  placeIn,
  usedBy,
} from "./beats.ts";
import { buildRows } from "./rows.ts";

const read = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../packs/fixture/${name}/pack.json`, import.meta.url), "utf8"),
  );
const [rawBase, rawStory] = [read("base"), read("story")];
const base = sourceBasePackSchema.parse(rawBase);
const story = sourceStoryPackSchema.parse(rawStory);
const rows = buildRows({ mode: "story", base, story });
const bindings: StoredBinding[] = story.beats.map(fromPackBinding);
const groups = beatsOf({ rows, bindings, pack: rawStory, base: rawBase });
const cards = groups.flatMap((group) => group.beats);
const card = (id: string): BeatCard => {
  const found = cards.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("a story's beats", () => {
  it("shows every binding once, under a name of its own that is no id", () => {
    expect(cards.map((item) => item.id).sort()).toEqual(bindings.map((item) => item.id).sort());
    expect(new Set(cards.map((item) => item.title)).size).toBe(cards.length);
    for (const { title, when } of cards) {
      expect(title).toMatch(/^[A-Z][^_~]*$/);
      expect(title).not.toMatch(/\w[.-]\w|undefined/);
      expect(when).toMatch(/\.$/);
    }
  });

  it("names a place as the pack writes it", () => {
    expect(card("egans-end-first").title).toMatch(/^First arrival at Egan['’]s End$/);
    expect(card("herald-village").title).toBe("First time in a village in the north");
    expect(card("warden-reveal").title).toBe("The Warden revealed");
    expect(card("chapter-2").title).toBe("Chapter 2 opens");
  });

  it("stands in story order", () => {
    expect(groups.map((group) => [group.title, group.beats.map((item) => item.id)])).toEqual([
      ["Chapter 1, The Roads", ["chapter-1", "egans-end-first", "herald-village"]],
      ["Chapter 2, The Keep", ["chapter-2"]],
      ["Chapter 3, The Tower", ["chapter-3", "warden-reveal", "warden-phase", "warden-defeat"]],
      ["Endings", ["finale-ending"]],
      ["Any time", ["crossroads", "seal-break", "shell-play"]],
    ]);
  });

  it("shows only the parts a beat has, each with the state that most needs the author", () => {
    expect(card("seal-break").parts.map((part) => part.name)).toEqual(["Picture"]);
    const one = rows.map((row) =>
      row.id === "painting.seal-break-final" ? { ...row, standIn: true } : row,
    );
    const again = beatsOf({ rows: one, bindings, pack: rawStory, base: rawBase });
    const seal = again.flatMap((group) => group.beats).find((item) => item.id === "seal-break");
    expect(seal?.parts).toEqual([{ track: "picture", name: "Picture", state: "missing" }]);
  });

  it("lists each thing a beat may play as a variant", () => {
    expect(card("finale-ending").variants).toHaveLength(2);
  });

  it("gives two bindings of one moment two names", () => {
    const [first] = bindings;
    if (!first) throw new Error("no binding");
    const twice = beatsOf({
      rows,
      bindings: [first, { ...first, id: "again" }],
      pack: {},
      base: {},
    });
    const titles = twice.flatMap((group) => group.beats.map((item) => item.title));
    expect(titles[1]).toBe(`${titles[0]}, 2`);
  });

  it("knows which pieces the beats use", () => {
    const used = usedBy(groups, rows);
    expect(used.has("painting.ch1-the-roads")).toBe(true);
    expect(used.has("painting.cover")).toBe(false);
  });
});

describe("other packs", () => {
  it("names every beat of the base pack", () => {
    const own = buildRows({ mode: "base", base });
    const all = beatsOf({
      rows: own,
      bindings: base.beats.map(fromPackBinding),
      pack: rawBase,
      base: rawBase,
    }).flatMap((group) => group.beats);
    expect(all).toHaveLength(base.beats.length);
    expect(new Set(all.map((item) => item.title)).size).toBe(all.length);
    expect(all.find((item) => item.id === "battle-hit")?.parts).toEqual([]);
  });

  it("has no groups for a pack with no beats", () => {
    expect(beatsOf({ rows, bindings: [], pack: rawStory, base: rawBase })).toEqual([]);
  });
});

describe("where a piece is worked on (#1307)", () => {
  const assets = assetsOf(rows);
  it("finds the first beat that plays it, however deep it lies", () => {
    expect(placeIn(groups, assets, "painting.quest-herald")).toMatchObject({
      beat: "herald-village",
      variant: 0,
    });
    // In a scene, in a timeline's pool, and the words of a line.
    expect(placeIn(groups, assets, "foe.warden~phase-1")?.beat).toBe("warden-reveal");
    expect(placeIn(groups, assets, "cap.crossroads")).toEqual({
      beat: "crossroads",
      variant: 0,
      clip: "line-2",
    });
    // One of several versions of a beat.
    expect(placeIn(groups, assets, "painting.finale-loss")).toMatchObject({
      beat: "finale-ending",
      variant: 1,
    });
    expect(placeIn(groups, assets, "place.citadel")).toBeUndefined();
    expect(placeIn(groups, assets, "constructor")).toBeUndefined();
  });

  it("stands a piece no beat plays alone, as what a beat would play it as", () => {
    expect(aloneIn(aloneBeat("place.citadel"))).toBe("place.citadel");
    expect(aloneIn("herald-village")).toBeUndefined();
    expect(aloneClip("place.citadel", assets)).toMatchObject({
      id: ALONE_CLIP,
      track: "picture",
      ref: "place.citadel",
    });
    expect(aloneClip("lock.opening~vo-01", assets)).toMatchObject({
      track: "dialogue",
      voice: "lock.opening~vo-01",
    });
    // Nothing to see or hear, and names every object has.
    for (const id of ["pool.listen", "seq.seal", "cap.crossroads", "nobody", "constructor"])
      expect(aloneClip(id, assets)).toBeUndefined();
  });
});
