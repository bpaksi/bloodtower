import { dungeonSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import {
  configureQuests,
  ensureQuests,
  restoreQuests,
  snapshotQuests,
  type TombDef,
} from "../quest/store.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { TOMB_TUNING } from "./fixtures.ts";
import { openTomb, type TombRecord } from "./record.ts";

const caption = (at: number) => `Something ${at}.`;

const def = (discoveries?: { caption: string; flag?: string }[]): TombDef => ({
  id: "barrow",
  chapter: 1,
  item: null,
  ...(discoveries ? { config: { type: "tomb" as const, discoveries: discoveries as never } } : {}),
});

const build = (seed: string, tomb: TombDef): { play: PlayState; record: TombRecord } => {
  const play = initPlayState("tomb", PROVING_GROUNDS_PLAY);
  play.content = { ...play.content, tuning: { tomb: TOMB_TUNING } };
  configureQuests(play, { tombDefs: [tomb] });
  return { play, record: openTomb(play, seed, "barrow") };
};

const many = Array.from({ length: 12 }, (_, at) => ({ caption: caption(at) }));
const seeds = Array.from({ length: 40 }, (_, at) => `seed-${at}`);

describe("tomb discoveries (DEC-1048)", () => {
  it("leaves the layout byte-identical, so traps and the guardian are unchanged", () => {
    for (const seed of seeds) {
      expect(JSON.stringify(build(seed, def(many)).record.layout)).toBe(
        JSON.stringify(build(seed, def()).record.layout),
      );
    }
  });

  it("deals only to nothing rooms past the entrance, none twice, the same for the same seed", () => {
    for (const seed of seeds) {
      const { record } = build(seed, def(many));
      const dealt = Object.entries(record.discoveries ?? {});
      const empty = record.layout.rooms.filter((r) => r.id !== 0 && r.kind === "nothing");
      expect(dealt.map(([room]) => Number(room)).sort()).toEqual(empty.map((r) => r.id).sort());
      expect(new Set(dealt.map(([, row]) => row.caption)).size).toBe(dealt.length);
      expect(build(seed, def(many)).record.discoveries).toEqual(record.discoveries);
    }
  });

  it("leaves rooms over when the story has fewer discoveries than empty rooms", () => {
    const counts = seeds.map(
      (seed) =>
        Object.keys(build(seed, def([{ caption: "Only one." }])).record.discoveries ?? {}).length,
    );
    expect(Math.max(...counts)).toBe(1);
  });

  it("gives a tomb without any no discoveries, and keeps dealt ones across a save", () => {
    expect(build("seed-1", def()).record.discoveries).toBeUndefined();
    const { play, record } = build("seed-1", def(many));
    restoreQuests(play, snapshotQuests(play));
    expect(ensureQuests(play).tombs?.barrow?.discoveries).toEqual(record.discoveries);
  });

  it("accepts a caption of 120 code points and refuses 121", () => {
    const parse = (length: number) =>
      dungeonSchema.safeParse({
        type: "tomb",
        discoveries: [{ caption: "🕯".repeat(length) }],
      }).success;
    expect(parse(120)).toBe(true);
    expect(parse(121)).toBe(false);
  });
});
