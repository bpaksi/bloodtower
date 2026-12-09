import { sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { basePackJson, storyPackJson } from "./fixtures.ts";
import { buildRows } from "./rows.ts";
import { ALL, filterRows, groupRows, type ViewFilter } from "./view.ts";

const rows = buildRows({
  mode: "story",
  base: sourceBasePackSchema.parse(basePackJson()),
  story: sourceStoryPackSchema.parse(storyPackJson()),
});

const filter = (over: Partial<ViewFilter>): ViewFilter => ({
  section: ALL,
  origin: ALL,
  status: ALL,
  kind: ALL,
  query: "",
  ...over,
});
const keys = (list: { key: string }[]) => list.map((row) => row.key);

describe("filterRows", () => {
  it("keeps everything with no filter", () => {
    expect(filterRows(rows, filter({}))).toHaveLength(rows.length);
  });

  it("filters by section, origin, status and kind together", () => {
    const found = filterRows(
      rows,
      filter({ section: "assets", origin: "story", status: "final", kind: "atomic" }),
    );
    expect(keys(found)).toEqual(["assets:keep-bg"]);
  });

  it("searches id, name, kind detail, character and mood, ignoring case", () => {
    expect(keys(filterRows(rows, filter({ query: "OLD SAGE" })))).toEqual(["characters:sage"]);
    expect(keys(filterRows(rows, filter({ query: "portrait", section: "assets" })))).toEqual([
      "assets:sage-portrait",
    ]);
    // `angry` is the mood of a composite and of a character.
    expect(keys(filterRows(rows, filter({ query: "angry" })))).toEqual([
      "characters:sage",
      "assets:hall-scene",
    ]);
  });

  it("matches beats by id and by when-text", () => {
    expect(keys(filterRows(rows, filter({ section: "beats", query: "seal" })))).toEqual([
      "beats:seal.break",
    ]);
  });
});

describe("groupRows", () => {
  it("groups by origin in a fixed order and drops empty groups", () => {
    const groups = groupRows(filterRows(rows, filter({ section: "assets" })), "origin");
    expect(groups.map((g) => g.label)).toEqual(["base", "extended", "overridden", "story"]);
    expect(keys(groups.find((g) => g.label === "story")?.rows ?? [])).toEqual([
      "assets:keep-bg",
      "assets:keep-scene",
    ]);
  });

  it("groups by status in missing, draft, final order", () => {
    const groups = groupRows(filterRows(rows, filter({ section: "assets" })), "status");
    expect(groups.map((g) => g.label)).toEqual(["missing", "draft", "final"]);
  });

  it("groups by character, with rows that name none last", () => {
    const groups = groupRows(filterRows(rows, filter({ section: "quests" })), "character");
    expect(groups.map((g) => g.label)).toEqual(["sage", "(none)"]);
  });

  it("returns one group with every row for no grouping", () => {
    const groups = groupRows(rows, "none");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.rows).toHaveLength(rows.length);
  });
});
