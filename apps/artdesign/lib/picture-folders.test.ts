import { expect, it } from "vitest";
import {
  attachName,
  fold,
  freeName,
  lastNumber,
  moodOf,
  passedOver,
  promptName,
  promptOf,
  safeName,
} from "./picture-folders.ts";

it("makes a name any computer can hold", () => {
  expect(safeName("Egan's End: the well / at dawn?")).toBe("Egan's End the well at dawn");
  expect(safeName("..")).toBe("Piece");
  expect(safeName("  .hidden. ")).toBe("hidden");
  expect(safeName("CON")).toBe("CON piece");
  expect(safeName("a".repeat(90))).toHaveLength(60);
  expect(freeName("Keep", (name) => ["Keep", "Keep 2"].includes(name))).toBe("Keep 3");
  expect(fold("E\u0301GAN")).toBe(fold("\u00e9gan"));
});

it("numbers a prompt and what goes with it alike, and reads names made by hand", () => {
  expect([promptName(1), attachName(1), promptName(2), attachName(2)]).toEqual([
    "prompt.txt",
    "attach",
    "prompt 2.txt",
    "attach 2",
  ]);
  expect(promptOf(promptName(3, "2 hungry"))).toEqual({ n: 3, mood: "hungry" });
  expect(promptOf("1 Watching.txt")).toEqual({ n: 1, mood: "watching" });
  expect(promptOf("notes.txt")).toBeUndefined();
  expect(promptOf("1 hungry.txt")).toBeUndefined();
  expect(lastNumber([])).toBe(0);
  expect(lastNumber(["prompt.txt", "Attach 4", "2 hungry 2.txt", "results"])).toBe(4);
  expect([moodOf("3 Furious"), moodOf("furious")]).toEqual(["furious", undefined]);
  expect([".DS_Store", "~$a.png", "a.png.part", "a.png"].map(passedOver)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});
