import { describe, expect, it } from "vitest";
import type { Pool } from "../assets.ts";
import type { Presentation } from "../character.ts";
import { resolveCharacterPresentation } from "./character.ts";

const pool = (ref: string): Pool => ({
  type: "pool",
  refs: [ref],
  mode: "shuffle-bag",
  replace: false,
});
const presentation = (
  def: Record<"portrait" | "mouths" | "anchor", string>,
  moods: Record<string, Partial<Record<"portrait" | "mouths" | "anchor", string>>> = {},
): Presentation => ({
  default: { portrait: pool(def.portrait), mouths: pool(def.mouths), anchor: pool(def.anchor) },
  moods: Object.fromEntries(
    Object.entries(moods).map(([mood, slots]) => [
      mood,
      Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, pool(v)])),
    ]),
  ),
});

const base = presentation(
  { portrait: "b-def-p", mouths: "b-def-m", anchor: "b-def-a" },
  { angry: { portrait: "b-angry-p", mouths: "b-angry-m" }, sad: { portrait: "b-sad-p" } },
);
const story = presentation(
  { portrait: "s-def-p", mouths: "s-def-m", anchor: "s-def-a" },
  { angry: { portrait: "s-angry-p" } },
);
const refs = (r: ReturnType<typeof resolveCharacterPresentation>) => ({
  portrait: r?.slots.portrait.refs[0],
  mouths: r?.slots.mouths.refs[0],
  anchor: r?.slots.anchor.refs[0],
});

describe("character mood cascade", () => {
  it("prefers story[mood], then base[mood], then story default, then base default per slot", () => {
    expect(refs(resolveCharacterPresentation({ story, base }, "angry"))).toEqual({
      portrait: "s-angry-p",
      mouths: "b-angry-m",
      anchor: "s-def-a",
    });
  });

  it("falls back to base[mood] when story lacks the mood", () => {
    expect(refs(resolveCharacterPresentation({ story, base }, "sad")).portrait).toBe("b-sad-p");
  });

  it("uses the story default when no pack has the mood", () => {
    expect(refs(resolveCharacterPresentation({ story, base }, "calm"))).toEqual({
      portrait: "s-def-p",
      mouths: "s-def-m",
      anchor: "s-def-a",
    });
  });

  it("uses the base default when there is no story character", () => {
    expect(refs(resolveCharacterPresentation({ base }, undefined)).portrait).toBe("b-def-p");
  });

  it("reports where each slot came from", () => {
    const result = resolveCharacterPresentation({ story, base }, "angry");
    expect(result?.sources).toEqual({
      portrait: "story[angry]",
      mouths: "base[angry]",
      anchor: "story[default]",
    });
  });

  it("treats prototype-key moods as unknown and never crashes", () => {
    for (const mood of ["constructor", "toString", "__proto__"]) {
      expect(refs(resolveCharacterPresentation({ story, base }, mood)).portrait).toBe("s-def-p");
    }
  });

  it("returns undefined when neither pack has the character", () => {
    expect(resolveCharacterPresentation({}, "angry")).toBeUndefined();
  });
});
