import { expect, it } from "vitest";
import { briefChanges, passages, takeChanges, wordChanges } from "./brief.ts";

const PLACE =
  "Grim low-fantasy oil painting on canvas, soot-brown palette, no text or border. 16:9, 1920x1080. A thatched village at dusk: a stone well where the paths meet. Green hills behind. No people.";

it("splits any prompt so that it joins again, character for character", () => {
  const odd = [
    PLACE,
    "",
    " ",
    "\n\n  Two  spaces.  Then more \t\n",
    "Subject: A keep.\r\n\r\nKeep out: Letters. Borders.\n\n\nMood: dread",
    "# Light: low\nno capital. e.g. this. “Quoted.” Next! (Aside.) End",
    "…\u00a0🙂. A\u2028B.",
    "Label:   ",
  ];
  // Every way of joining these pieces, so odd neighbours are covered too.
  const bits = ["Word", ". ", "\n", ":", " ", "No", "16:9", "“", "\t", "Keep out: ", "é"];
  for (let n = 0; n < 4000; n++) {
    let text = "";
    for (let left = n * 7919 + 13; left > 0; left = Math.floor(left / bits.length))
      text += bits[left % bits.length];
    odd.push(text);
  }
  for (const text of odd) {
    expect(passages(text).join("")).toBe(text);
  }
});

it("takes a suggestion whole, in part or not at all", () => {
  const next = PLACE.replace("at dusk", "at dawn").replace("No people.", "One rider.");
  const found = briefChanges(PLACE, next);
  const at = found.flatMap((item, i) => ("was" in item ? [i] : []));
  expect(at).toHaveLength(2);
  expect(takeChanges(found, () => true)).toBe(next);
  expect(takeChanges(found, () => false)).toBe(PLACE);
  expect(takeChanges(found, (i) => i === at[0])).toBe(PLACE.replace("at dusk", "at dawn"));
  const change = found[at[0] ?? 0];
  if (!change || !("was" in change)) throw new Error("no change");
  expect(wordChanges(change)?.filter((item) => "was" in item)).toEqual([
    { was: "dusk:", now: "dawn:" },
  ]);
  expect(briefChanges("", "New.")).toEqual([{ was: "", now: "New." }]);
});
