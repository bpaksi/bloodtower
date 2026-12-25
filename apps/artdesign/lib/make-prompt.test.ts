import { expect, it } from "vitest";
import { type BeatFacts, makePrompt, type Wanted } from "./make-prompt.ts";

const facts: BeatFacts = {
  pack: { id: "ruined-keep", name: "The Ruined Keep" },
  beat: { id: "road", title: "The road", when: "Chapter 1" },
  context: "",
  style: "Cold light.",
  lines: [{ who: "Tomas", words: "They came at dusk." }],
};
const wanted: Wanted[] = [
  {
    clip: "p1",
    track: "picture",
    kind: "picture",
    name: "Road",
    want: " The road. ",
    more: ["Big."],
  },
];

it("names everything the skill reads, and says when a fact is not written down", () => {
  const prompt = makePrompt({
    where: "t3",
    facts,
    wanted,
    files: [{ path: "given/1.png", name: "Road" }],
    results: { run: "abcdefabcdef", folder: "/home/me/making/abcdefabcdef" },
  });
  expect(prompt.split("\n")).toEqual([
    "/beat-make",
    "Run: abcdefabcdef",
    "Pack: ruined-keep (The Ruined Keep)",
    "Beat: road (The road)",
    "Results folder: /home/me/making/abcdefabcdef",
    "",
    "When: Chapter 1",
    "What happens: not written down",
    "Style: Cold light.",
    "Dialogue:",
    "- Tomas: They came at dusk.",
    "",
    "Clip: p1 (picture, Road)",
    "Make: The road.",
    "Big.",
    "",
    "Goes with it, in the results folder:",
    "- given/1.png (Road)",
  ]);
});

it("gives a web page only words it can use", () => {
  const prompt = makePrompt({ where: "hand", facts, wanted, files: [] });
  expect(prompt).toMatch(/^The road\.\nBig\.\n\nWhen: Chapter 1\n/);
  expect(prompt).not.toMatch(/beat-make|Run|Clip|ruined-keep/);
});
