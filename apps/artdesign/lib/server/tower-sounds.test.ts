// The Tower's sounds, over the design's real cards (#1340).
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOWER_SOUND_COUNT } from "@dark-tower/pack-core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { findSounds, lengthWords, soundLength } from "../tower-sound.ts";
import { cardsDir, noteSound, readCard, towerSounds } from "./tower-sounds.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sounds-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const names = (found: { name: string }[]) => found.map(({ name }) => name);

it("lists every sound of the Tower once, and finds growl and wail in the cards' own words", async () => {
  const sounds = await towerSounds(cardsDir(), root);
  expect(sounds).toHaveLength(TOWER_SOUND_COUNT);
  expect(names(findSounds(sounds, "growl"))).toContain("Ashstrider");
  expect(names(findSounds(sounds, "wail"))).toContain("Shadow Wolves");
  expect(names(findSounds(sounds, "foe WAIL"))).toEqual(["Shadow Wolves"]);
  expect(findSounds(sounds, "no such words")).toEqual([]);
  expect(new Set(sounds.map(({ group }) => group))).toContain("Unlisted");
  expect(sounds.every(({ group }) => /^[A-Z][a-z]+$/.test(group))).toBe(true);
});

it("keeps the card's words apart from what an AI heard", async () => {
  const [ashstrider] = await towerSounds(cardsDir(), root);
  expect(ashstrider).toMatchObject({ number: 1, group: "Adversary", tone: "bad", lengthMs: 3635 });
  expect(ashstrider?.soundsLike).toContain("growl");
  expect(ashstrider?.heard).toMatch(/^A low, guttural snarl/);
});

it("says that a sound nobody timed is not timed, and never zero", async () => {
  const wolves = (await towerSounds(cardsDir(), root))[73];
  expect(wolves?.name).toBe("Shadow Wolves");
  expect(soundLength(wolves)).toBeUndefined();
  expect(lengthWords(soundLength(wolves))).toBe("Not timed");
  expect(wolves?.tone).toBe("bad, by an AI");
});

it("keeps a note and a length here, and leaves the cards alone", async () => {
  const card = join(cardsDir(), "SND-074.md");
  const before = await readFile(card, "utf8");
  await noteSound({ number: 74, note: " far off, over the hill ", lengthMs: 4200 }, root);
  await noteSound({ number: 1, note: "", lengthMs: 3000 }, root);
  const sounds = await towerSounds(cardsDir(), root);
  expect(sounds[73]?.mine).toEqual({ note: "far off, over the hill", lengthMs: 4200 });
  expect(names(findSounds(sounds, "over the hill"))).toEqual(["Shadow Wolves"]);
  // The author's own length goes before the card's.
  expect(soundLength(sounds[0])).toBe(3000);
  await noteSound({ number: 74, note: "", lengthMs: null }, root);
  expect((await towerSounds(cardsDir(), root))[73]?.mine).toBeUndefined();
  expect(await readFile(card, "utf8")).toBe(before);
  for (const wrong of [
    { number: 114, note: "", lengthMs: null },
    { number: 1, note: "x".repeat(501), lengthMs: null },
    { number: 1, note: "", lengthMs: 0 },
  ])
    await expect(noteSound(wrong, root)).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
});

it("says which card or which notes cannot be read, and never lists fewer", async () => {
  const cards = join(root, "cards");
  await cp(cardsDir(), cards, { recursive: true });
  await writeFile(join(cards, "SND-007.md"), "nothing");
  await expect(towerSounds(cards, root)).rejects.toMatchObject({
    code: "GF_SOUND_CARDS",
    message: expect.stringContaining("SND-007.md"),
  });
  await rm(join(cards, "SND-007.md"));
  await expect(towerSounds(cards, root)).rejects.toMatchObject({ code: "GF_SOUND_CARDS" });
  await writeFile(join(root, "tower-sounds.json"), "{");
  await expect(towerSounds(cardsDir(), root)).rejects.toMatchObject({ code: "GF_WORK_FILE" });
  // Nor does a save write over notes it could not read.
  await expect(noteSound({ number: 1, note: "x", lengthMs: null }, root)).rejects.toThrow();
  expect(await readFile(join(root, "tower-sounds.json"), "utf8")).toBe("{");
  expect(() =>
    readCard('---\ntitle: "A (sound 1)"\n---\nTower sound #2, category Foe.\n'),
  ).toThrow();
});
