import { describe, expect, it } from "vitest";
import { BACKGROUND_BEATS, INTRO_BEAT, isBaseOnlyBeat } from "./background.ts";
import { beatBindingsSchema } from "./binding.ts";
import {
  BEAT_CHANNELS,
  BEAT_SCOPE_DIMENSIONS,
  beatsByCategory,
  beatsForChannel,
  getBeat,
  isBeatId,
  listBeats,
} from "./registry.ts";

describe("beat registry", () => {
  it("lists every engine beat family from the plan", () => {
    const ids = listBeats().map((b) => b.id);
    for (const id of [
      "space.arrive",
      "building.enter",
      "building.leave",
      "day.dawn",
      "dungeon.enter",
      "dungeon.corridor",
      "dungeon.listen.quiet",
      "dungeon.listen.trap",
      "dungeon.listen.danger",
      "dungeon.trap",
      "dungeon.threshold",
      "dungeon.signet",
      "dungeon.exit",
      "tower.door",
      "tower.trap",
      "tower.shrine",
      "tower.stairs",
      "tower.warden.arrive",
      "boss.reveal",
      "boss.phase_change",
      "boss.defeat",
      "seal.break",
    ]) {
      expect(ids).toContain(id);
    }
    for (const prefix of ["dungeon.listen.", "tower.", "battle.", "chapter.", "finale."]) {
      expect(ids.some((id) => id.startsWith(prefix))).toBe(true);
    }
  });

  it("has unique ids and full authoring metadata on every beat", () => {
    const beats = listBeats();
    expect(new Set(beats.map((b) => b.id)).size).toBe(beats.length);
    for (const beat of beats) {
      expect(beat.when.length).toBeGreaterThan(10);
      expect(beat.category).toBe(beat.id.split(".")[0]);
      expect(["blocking", "non-blocking"]).toContain(beat.pacing);
      expect(beat.channels.length).toBeGreaterThan(0);
      for (const channel of beat.channels) expect(BEAT_CHANNELS).toContain(channel);
      expect(beat.expectedKinds.length).toBeGreaterThan(0);
      expect(beat.baseDefault.length).toBeGreaterThan(0);
      for (const dim of beat.scopes) expect(BEAT_SCOPE_DIMENSIONS).toContain(dim);
    }
  });

  it("has no venue dimension", () => {
    expect(BEAT_SCOPE_DIMENSIONS).not.toContain("venue");
    expect(BEAT_SCOPE_DIMENSIONS).toEqual([
      "space",
      "building_type",
      "kingdom",
      "terrain",
      "quest",
      "quest_type",
      "character",
      "boss",
      "mood",
      "phase",
      "chapter",
      "first_visit",
    ]);
  });

  it("looks beats up safely, including prototype keys", () => {
    expect(getBeat("space.arrive")?.id).toBe("space.arrive");
    expect(getBeat("nope")).toBeUndefined();
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(getBeat(key)).toBeUndefined();
      expect(isBeatId(key)).toBe(false);
    }
    expect(isBeatId("boss.reveal")).toBe(true);
  });

  it("keeps the game's own backgrounds and intro for the base pack", () => {
    const own = listBeats().filter((beat) => beat.baseOnly);
    expect(own.map((beat) => beat.id)).toEqual([...BACKGROUND_BEATS, INTRO_BEAT]);
    for (const beat of own) {
      expect(isBaseOnlyBeat(beat.id)).toBe(true);
      expect(beat.scopes).toEqual([]);
    }
    for (const id of BACKGROUND_BEATS) {
      expect(getBeat(id)?.channels).toEqual(["backdrop"]);
    }
    const intro = getBeat(INTRO_BEAT);
    expect(intro?.pacing).toBe("blocking");
    expect(intro?.channels).toEqual(["backdrop", "ambient", "music", "stage"]);
    expect(isBaseOnlyBeat("space.arrive")).toBe(false);
    expect(isBaseOnlyBeat("shell.play")).toBe(false);
    expect(isBaseOnlyBeat("constructor")).toBe(false);
    const play = getBeat("shell.play");
    expect(play).toBeDefined();
    expect(play?.channels).toEqual(["backdrop"]);
    expect(play?.scopes).toEqual([]);
  });

  it("enumerates by category and channel", () => {
    expect(beatsByCategory("boss").map((b) => b.id)).toContain("boss.defeat");
    expect(beatsByCategory("boss").every((b) => b.category === "boss")).toBe(true);
    expect(beatsByCategory("constructor")).toEqual([]);
    expect(beatsForChannel("music").length).toBeGreaterThan(0);
    expect(beatsForChannel("music").every((b) => b.channels.includes("music"))).toBe(true);
  });

  it("validates pack bindings for all new Tomb and Tower crawl beats with their scopes", () => {
    const bindings = [
      {
        id: "tomb-listen-trap",
        beat: "dungeon.listen.trap",
        scope: { quest: "barrow", quest_type: "tomb" },
        pool: { refs: ["snd.listen-trap"] },
      },
      {
        id: "tomb-trap-pit",
        beat: "dungeon.trap",
        scope: { quest: "barrow", quest_type: "tomb", phase: "pit", mood: "on-guard" },
        pool: { refs: ["painting.trap-pit"] },
      },
      {
        id: "tomb-threshold",
        beat: "dungeon.threshold",
        scope: { quest: "barrow", quest_type: "tomb" },
        guard: { first_visit: true },
        pool: { refs: ["painting.keep-sealed-door"] },
      },
      {
        id: "tomb-signet",
        beat: "dungeon.signet",
        scope: { quest: "barrow" },
        pool: { refs: ["item.signet"] },
      },
      {
        id: "tomb-exit",
        beat: "dungeon.exit",
        scope: { quest: "barrow" },
        pool: { refs: ["painting.exit"] },
      },
      {
        id: "tower-basement-door",
        beat: "tower.door",
        scope: { phase: "basement" },
        guard: { first_visit: true },
        pool: { refs: ["painting.tower-basement"] },
      },
      {
        id: "tower-main-trap",
        beat: "tower.trap",
        scope: { phase: "main" },
        pool: { refs: ["painting.tower-trap"] },
      },
      {
        id: "tower-main-shrine",
        beat: "tower.shrine",
        scope: { phase: "main" },
        pool: { refs: ["painting.tower-shrine"] },
      },
      {
        id: "tower-basement-stairs",
        beat: "tower.stairs",
        scope: { phase: "basement" },
        pool: { refs: ["painting.tower-stairs"] },
      },
      {
        id: "tower-warden-arrive",
        beat: "tower.warden.arrive",
        scope: { boss: "warden", phase: "tower" },
        guard: { first_visit: true },
        pool: { refs: ["foe.warden"] },
      },
    ];
    expect(() => beatBindingsSchema.parse(bindings)).not.toThrow();
    expect(beatsByCategory("tower").map((b) => b.id)).toEqual([
      "tower.door",
      "tower.trap",
      "tower.shrine",
      "tower.stairs",
      "tower.warden.arrive",
    ]);
  });
});
