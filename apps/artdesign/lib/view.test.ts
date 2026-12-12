import { listBeats, sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { basePackJson, storyPackJson } from "./fixtures.ts";
import { buildRows } from "./rows.ts";
import {
  ALL,
  BEAT_CHANNEL_FILTERS,
  type BeatFilter,
  beatCharacters,
  filterBeats,
  filterRows,
  groupRows,
  type ViewFilter,
} from "./view.ts";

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

describe("filterBeats", () => {
  const binding = (id: string, beat: string, refs: string[], scope = {}) => ({
    id,
    beat,
    scope,
    refs,
  });
  const beatRowsList = buildRows({
    mode: "story",
    base: sourceBasePackSchema.parse(basePackJson()),
    story: sourceStoryPackSchema.parse(storyPackJson()),
    bindings: {
      story: [binding("keep", "space.arrive", ["keep-bg"])],
      base: [
        binding("scene", "building.enter", ["hall-scene"]),
        binding("gate", "day.dawn", ["gate-sfx"]),
        binding("mouth", "dungeon.enter", ["sage-mouth"], { character: "guard" }),
      ],
    },
  }).filter((row) => row.section === "beats");
  const beatFilter = (over: Partial<BeatFilter>): BeatFilter => ({
    status: ALL,
    channel: ALL,
    character: ALL,
    origin: ALL,
    query: "",
    ...over,
  });
  const ids = (list: { id: string }[]) => list.map((row) => row.id);

  it("lists every registry beat with no filter", () => {
    expect(filterBeats(beatRowsList, beatFilter({}))).toHaveLength(listBeats().length);
  });

  it("filters by origin, with unbound beats having no binding in either layer", () => {
    expect(ids(filterBeats(beatRowsList, beatFilter({ origin: "story" })))).toEqual([
      "space.arrive",
    ]);
    expect(ids(filterBeats(beatRowsList, beatFilter({ origin: "base" })))).toEqual([
      "building.enter",
      "day.dawn",
      "dungeon.enter",
    ]);
    expect(filterBeats(beatRowsList, beatFilter({ origin: "unbound" }))).toHaveLength(
      listBeats().length - 4,
    );
  });

  it("matches a status against every bound asset, and missing also matches unbound beats", () => {
    // building.enter reaches hall-voice, whose file is set; gate-sfx has no file.
    expect(ids(filterBeats(beatRowsList, beatFilter({ status: "draft" })))).toEqual([
      "dungeon.enter",
    ]);
    const missing = ids(filterBeats(beatRowsList, beatFilter({ status: "missing" })));
    expect(missing).toContain("day.dawn");
    expect(missing).toContain("seal.break");
    expect(missing).not.toContain("space.arrive");
    expect(ids(filterBeats(beatRowsList, beatFilter({ status: "final" })))).toContain(
      "building.enter",
    );
  });

  it("filters by channel, with voice meaning a bound voice asset", () => {
    expect(ids(filterBeats(beatRowsList, beatFilter({ channel: "music" })))).not.toContain(
      "space.arrive",
    );
    expect(ids(filterBeats(beatRowsList, beatFilter({ channel: "voice" })))).toEqual([
      "building.enter",
    ]);
  });

  it("filters by a binding's scope character or a bound asset's character", () => {
    expect(ids(filterBeats(beatRowsList, beatFilter({ character: "guard" })))).toEqual([
      "dungeon.enter",
    ]);
    expect(ids(filterBeats(beatRowsList, beatFilter({ character: "sage" })))).toEqual([
      "building.enter",
    ]);
  });

  it("searches id, when-text, binding ids and bound asset ids, ignoring case", () => {
    expect(ids(filterBeats(beatRowsList, beatFilter({ query: "SEAL" })))).toEqual(["seal.break"]);
    expect(ids(filterBeats(beatRowsList, beatFilter({ query: "gate-sfx" })))).toEqual(["day.dawn"]);
    expect(ids(filterBeats(beatRowsList, beatFilter({ query: "keep" })))).toEqual(["space.arrive"]);
  });

  it("ignores rows that are not beats and combines filters", () => {
    expect(filterBeats(rows, beatFilter({}))).toHaveLength(listBeats().length);
    expect(
      ids(filterBeats(beatRowsList, beatFilter({ origin: "base", status: "missing" }))),
    ).toEqual(["day.dawn"]);
  });

  it("offers the characters and channels beats can be filtered by", () => {
    expect(beatCharacters(beatRowsList)).toEqual(["guard", "sage"]);
    expect(BEAT_CHANNEL_FILTERS).toEqual([
      "backdrop",
      "ambient",
      "music",
      "stage",
      "ipad",
      "voice",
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
