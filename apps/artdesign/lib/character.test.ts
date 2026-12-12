// The talking avatar's model (#1031): which assets a mood shows, and who speaks each voice line.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { slotRefs, speakersByLine } from "./character.ts";

const pool = (...refs: string[]) => ({
  type: "pool" as const,
  refs,
  mode: "shuffle-bag" as const,
  replace: false,
});

const sage: SourceCharacter = {
  name: "Sage",
  profile: {},
  voice: { voice: "v1", moods: {} },
  presentation: {
    default: { portrait: pool("calm"), mouths: pool("mouths"), anchor: pool() },
    moods: { angry: { portrait: pool("cross") } },
  },
};

describe("slotRefs", () => {
  it("takes a mood's own slot, else the default's", () => {
    expect(slotRefs(sage, "angry", "portrait")).toEqual({ refs: ["cross"], own: true });
    expect(slotRefs(sage, "angry", "mouths")).toEqual({ refs: ["mouths"], own: false });
    expect(slotRefs(sage, null, "portrait")).toEqual({ refs: ["calm"], own: true });
    expect(slotRefs(sage, "constructor", "portrait")).toEqual({ refs: ["calm"], own: false });
  });
});

describe("speakersByLine", () => {
  const assets: Record<string, SourceAsset> = {
    hello: { type: "atomic", kind: "voice", file: "vo/hello.ogg" },
    bye: { type: "atomic", kind: "voice" },
    alone: { type: "atomic", kind: "voice" },
    door: { type: "atomic", kind: "sfx" },
    farewells: pool("bye", "door", "farewells"),
    greets: {
      type: "composite",
      layers: { speaker: { character: "sage", mood: "angry" }, voice: "hello" },
    },
    again: {
      type: "composite",
      layers: { speaker: { character: "sage", mood: "angry" }, voice: "hello" },
    },
    leaves: { type: "composite", layers: { speaker: { character: "guard" }, voice: "farewells" } },
  };

  it("lists every voice line with who speaks it, once each, through pools", () => {
    expect([...speakersByLine(assets)]).toEqual([
      ["hello", [{ character: "sage", mood: "angry" }]],
      ["bye", [{ character: "guard" }]],
      ["alone", []],
    ]);
  });
});
