import { describe, expect, it } from "vitest";
import { BACKGROUND_BEATS, isBaseOnlyBeat } from "./background.ts";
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
      "boss.reveal",
      "boss.phase_change",
      "boss.defeat",
      "seal.break",
    ]) {
      expect(ids).toContain(id);
    }
    for (const prefix of ["dungeon.listen.", "battle.", "chapter.", "finale."]) {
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

  it("keeps the game's own backgrounds for the base pack", () => {
    const own = listBeats().filter((beat) => beat.baseOnly);
    expect(own.map((beat) => beat.id)).toEqual([...BACKGROUND_BEATS]);
    for (const beat of own) {
      expect(isBaseOnlyBeat(beat.id)).toBe(true);
      expect(beat.scopes).toEqual([]);
      expect(beat.channels).toEqual(["backdrop"]);
    }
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
});
