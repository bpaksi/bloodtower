import { describe, expect, it } from "vitest";
import {
  joinPart,
  partsFit,
  partsOf,
  readParts,
  sameParts,
  splitPart,
  spokenOf,
} from "./line-parts.ts";

const LINE = "Tomas nods. “Winter is here,” he says.";
const said = (parts: { who: string; words: string }[]) =>
  parts.map(({ who, words }) => [who, words]);

describe("a line in parts", () => {
  it("gives a quote to its speaker and the rest to the Loremaster", () => {
    const parts = partsOf(LINE, "tomas");
    expect(parts.map(({ id }) => id)).toEqual(["A", "B", "C"]);
    expect(said(parts)).toEqual([
      ["narrator", "Tomas nods."],
      ["tomas", "“Winter is here,”"],
      ["narrator", "he says."],
    ]);
    expect(partsFit(parts, LINE)).toBe(true);
  });

  it("is one part without a quote or without a speaker", () => {
    expect(said(partsOf("Winter is here.", "tomas"))).toEqual([["tomas", "Winter is here."]]);
    expect(said(partsOf(LINE, undefined))).toEqual([["narrator", LINE]]);
    expect(said(partsOf("“Go”, “now”.", "tomas"))).toEqual([["tomas", "“Go” , “now” ."]]);
    expect(partsFit(partsOf("“Go”, “now”.", "tomas"), "“Go”, “now”.")).toBe(true);
  });

  it("leaves the pause marks out, as the TV does", () => {
    const parts = partsOf("Hold. [pause 1] Now go.", undefined);
    expect(said(parts)).toEqual([["narrator", "Hold. Now go."]]);
    expect(partsFit(parts, "Hold. [pause 1] Now go.")).toBe(true);
    expect(partsFit(parts, "Hold. [pause 1] Now run.")).toBe(false);
    expect(partsFit(parts, "Hold. [pause] Now go.")).toBe(false);
  });

  it("splits at a word and joins again without losing one", () => {
    const [one] = partsOf("Tomas nods. Winter is here.", undefined);
    const split = splitPart(one ? [{ ...one, spoken: "Tomas… nods." }] : [], 0, 2);
    expect(said(split)).toEqual([
      ["narrator", "Tomas nods."],
      ["narrator", "Winter is here."],
    ]);
    expect(split.some((part) => part.spoken)).toBe(false);
    const stutter = split.map((part, at) =>
      at === 1 ? { ...part, who: "tomas", spoken: "W-winter is here." } : part,
    );
    const joined = joinPart(stutter, 1);
    expect(joined).toEqual([
      {
        id: "A",
        who: "narrator",
        words: "Tomas nods. Winter is here.",
        spoken: "Tomas nods. W-winter is here.",
      },
    ]);
    expect(splitPart(joined, 0, 0)).toEqual(joined);
    expect(joinPart(joined, 0)).toEqual(joined);
  });

  it("reads parts from the page, and never keeps the story's words as spoken ones", () => {
    const read = readParts([
      { who: "tomas", words: "Winter.", spoken: " Winter. " },
      { id: "Z", who: "narrator", words: "He nods.", spoken: "He… nods.", voice: "Puck" },
    ]);
    expect(read).toEqual([
      { id: "A", who: "tomas", words: "Winter." },
      { id: "B", who: "narrator", words: "He nods.", spoken: "He… nods.", voice: "Puck" },
    ]);
    expect(read?.map(spokenOf)).toEqual(["Winter.", "He… nods."]);
    for (const bad of [undefined, [], [{ who: "tomas" }], [{ who: "", words: "x" }], "x"])
      expect(readParts(bad)).toBeUndefined();
  });

  it("knows the same words by the same people", () => {
    const parts = partsOf(LINE, "tomas");
    expect(sameParts(parts, partsOf(LINE.replace(". ", ".  "), "tomas"))).toBe(true);
    expect(sameParts(parts, partsOf(LINE, "keeper"))).toBe(false);
  });
});
