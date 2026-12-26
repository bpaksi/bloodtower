// What the desk calls left behind (#1340), and what it never offers to remove.
import { expect, it } from "vitest";
import { leftoversOf } from "./leftovers.ts";
import { isRemovable } from "./removable.ts";
import type { Row } from "./rows.ts";

const cue = {
  type: "atomic",
  kind: "tower_cue",
  status: "draft",
  tower: { kind: "sound", sound: 74 },
};
const mask = { type: "atomic", kind: "image", mask_of: "art.fire" };

it("takes a draft Tower cue and a mask with no picture, and nothing else", () => {
  expect(isRemovable(cue)).toBe(true);
  expect(isRemovable(mask)).toBe(true);
  expect(isRemovable({ ...cue, status: "final" })).toBe(false);
  expect(isRemovable({ ...cue, tower: undefined })).toBe(false);
  expect(isRemovable({ ...mask, file: "images/a.png" })).toBe(false);
  expect(isRemovable({ type: "atomic", kind: "image" })).toBe(false);
  expect(isRemovable({ type: "timeline" })).toBe(false);
  expect(isRemovable(undefined)).toBe(false);
});

it("lists only the open pack's own that no beat plays, by name", () => {
  const row = (id: string, value: unknown, more: Partial<Row> = {}) =>
    ({ section: "assets", id, value, readOnly: false, suppressed: false, ...more }) as Row;
  const rows = [
    row("a", { ...cue, lore: "Shadow Wolves" }),
    row("b", cue),
    row("played", cue),
    row("base", cue, { readOnly: true }),
    row("m", mask),
  ];
  expect(leftoversOf(rows, new Set(["played"]), () => "The fire")).toEqual([
    { id: "a", name: "Shadow Wolves", what: "Tower sound, draft" },
    { id: "b", name: expect.stringContaining("74"), what: "Tower sound, draft" },
    { id: "m", name: "Mask for The fire", what: "No picture yet" },
  ]);
});
