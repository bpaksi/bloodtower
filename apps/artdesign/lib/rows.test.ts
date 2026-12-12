import { listBeats, sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { basePackJson, storyPackJson } from "./fixtures.ts";
import { buildRows, type Row } from "./rows.ts";

const base = sourceBasePackSchema.parse(basePackJson());
const story = sourceStoryPackSchema.parse(storyPackJson());

const byKey = (rows: Row[]) => new Map(rows.map((row) => [row.key, row]));

describe("base mode", () => {
  const rows = byKey(buildRows({ mode: "base", base }));

  it("lists characters, assets, quests and every registry beat", () => {
    expect(rows.get("characters:sage")?.name).toBe("Sage");
    expect(rows.get("assets:greetings")?.kind).toBe("pool");
    expect(rows.get("quests:q-tomb")?.detail).toBe("tomb");
    const beats = [...rows.values()].filter((row) => row.section === "beats");
    expect(beats).toHaveLength(listBeats().length);
  });

  it("marks every pack row base, editable in place", () => {
    const sage = rows.get("characters:sage");
    expect(sage).toMatchObject({ origin: "base", readOnly: false });
    expect(sage?.editPath).toEqual(["characters", "sage"]);
    expect(rows.get("assets:hall-voice")?.editPath).toEqual(["assets", "hall-voice"]);
    expect(rows.get("assets:hall-voice")?.editValue).toEqual(rows.get("assets:hall-voice")?.value);
  });

  it("keeps beats read-only: the registry is code, not pack data", () => {
    expect(rows.get("beats:space.arrive")).toMatchObject({
      origin: "base",
      readOnly: true,
      kind: "beat",
      status: "missing",
    });
    expect(rows.get("beats:space.arrive")?.editPath).toBeUndefined();
  });

  it("gives the asset kind, atomic sub-kind, variants and status", () => {
    expect(rows.get("assets:sage-portrait")).toMatchObject({
      kind: "atomic",
      detail: "portrait",
      variants: 1,
      status: "final",
      media: { type: "image", pack: "base", file: "img/sage.png" },
    });
    expect(rows.get("assets:sage-mouth")).toMatchObject({ status: "draft", variants: 1 });
    expect(rows.get("assets:hall-voice")).toMatchObject({
      media: { type: "audio", pack: "base", file: "vo/hall.ogg" },
    });
    // A file-kind atomic with no file yet is missing, with no variant.
    expect(rows.get("assets:gate-sfx")).toMatchObject({ status: "missing", variants: 0 });
    expect(rows.get("assets:hall-line")).toMatchObject({ status: "final", variants: 1 });
    expect(rows.get("assets:greetings")).toMatchObject({ variants: 2, status: "final" });
    expect(rows.get("assets:empty")).toMatchObject({ variants: 0, status: "missing" });
    expect(rows.get("assets:hall-chain")).toMatchObject({ kind: "chain", status: "final" });
  });

  it("shows the speaker and mood of a composite", () => {
    expect(rows.get("assets:hall-scene")).toMatchObject({
      kind: "composite",
      character: "sage",
      mood: "angry",
    });
  });

  it("shows a character's moods, portrait variants and portrait thumbnail", () => {
    expect(rows.get("characters:sage")).toMatchObject({
      kind: "character",
      mood: "angry",
      variants: 1,
      status: "final",
      media: { type: "image", pack: "base", file: "img/sage.png" },
    });
    expect(rows.get("characters:guard")).toMatchObject({ variants: 0, status: "missing" });
  });
});

describe("beat rows: bindings and bound assets", () => {
  const binding = (id: string, beat: string, refs: string[], scope = {}) => ({
    id,
    beat,
    scope,
    refs,
  });
  const baseBindings = [
    binding("arrive-any", "space.arrive", ["greetings"]),
    binding("dawn", "day.dawn", ["nowhere"]),
    binding("enter", "building.enter", ["hall-chain"]),
  ];
  const baseRows = byKey(
    buildRows({ mode: "base", base, bindings: { story: [], base: baseBindings } }),
  );

  it("lists each bound asset once, through pools and sequences, with its type and status", () => {
    const facts = baseRows.get("beats:space.arrive")?.beat;
    expect(facts?.origin).toBe("base");
    const bound = facts?.bound ?? [];
    expect(bound.map((a) => a.id).sort()).toEqual(
      ["greetings", "hall-line", "hall-scene", "hall-voice", "sage"].sort(),
    );
    const byId = new Map(bound.map((a) => [a.id, a]));
    expect(byId.get("greetings")).toMatchObject({ type: "pool", status: "final", direct: true });
    expect(byId.get("hall-scene")).toMatchObject({ type: "sequence", direct: false });
    expect(byId.get("hall-voice")).toMatchObject({ type: "audio", key: "assets:hall-voice" });
    expect(byId.get("hall-line")).toMatchObject({ type: "atomic" });
    expect(byId.get("sage")).toMatchObject({ type: "character", key: "characters:sage" });
  });

  it("shows a ref that points at nothing as a missing asset with no row to open", () => {
    const facts = baseRows.get("beats:day.dawn")?.beat;
    expect(facts?.bound).toEqual([
      expect.objectContaining({ id: "nowhere", type: "missing", status: "missing", direct: true }),
    ]);
    expect(facts?.bound[0]?.key).toBeUndefined();
    expect(baseRows.get("beats:day.dawn")?.status).toBe("missing");
  });

  it("marks a beat with no binding in either layer unbound and missing", () => {
    expect(baseRows.get("beats:seal.break")?.beat).toMatchObject({
      origin: "unbound",
      bound: [],
      statuses: ["missing"],
    });
  });

  it("collects the characters a binding scope or a bound asset names", () => {
    expect(baseRows.get("beats:space.arrive")?.beat?.characters).toEqual(["sage"]);
    const scoped = byKey(
      buildRows({
        mode: "base",
        base,
        bindings: {
          story: [],
          base: [binding("x", "day.dawn", ["hall-line"], { character: "guard" })],
        },
      }),
    );
    expect(scoped.get("beats:day.dawn")?.beat?.characters).toEqual(["guard"]);
  });

  it("reports story bindings over base ones in story mode", () => {
    const rows = byKey(
      buildRows({
        mode: "story",
        base,
        story,
        bindings: {
          story: [binding("keep", "space.arrive", ["keep-bg"])],
          base: baseBindings,
        },
      }),
    );
    const facts = rows.get("beats:space.arrive")?.beat;
    expect(facts?.origin).toBe("story");
    expect(facts?.bindings.map((b) => `${b.layer}:${b.id}`)).toEqual([
      "story:keep",
      "base:arrive-any",
    ]);
    expect(facts?.bound.map((a) => a.id)).toContain("keep-bg");
    // A beat only the base binds stays base in story mode.
    expect(rows.get("beats:building.enter")?.beat?.origin).toBe("base");
  });
});

describe("story mode over a read-only base", () => {
  const rows = byKey(buildRows({ mode: "story", base, story }));

  it("marks untouched base entries base and read-only", () => {
    const row = rows.get("assets:hall-voice");
    expect(row).toMatchObject({ origin: "base", readOnly: true });
    expect(row?.editPath).toBeUndefined();
    expect(rows.get("quests:q-tomb")).toMatchObject({ origin: "base", readOnly: true });
    expect(rows.get("characters:guard")).toMatchObject({ origin: "base", readOnly: true });
  });

  it("marks an extend override extended, showing the merged value", () => {
    const sage = rows.get("characters:sage");
    expect(sage).toMatchObject({ origin: "extended", readOnly: false, name: "Old Sage" });
    expect(sage?.editPath).toEqual(["overrides", "characters", "sage"]);
  });

  it("marks a replace override overridden and a suppress overridden and suppressed", () => {
    expect(rows.get("assets:hall-line")).toMatchObject({ origin: "overridden", readOnly: false });
    expect(rows.get("assets:hall-line")?.editPath).toEqual(["overrides", "assets", "hall-line"]);
    expect(rows.get("assets:gate-sfx")).toMatchObject({
      origin: "overridden",
      suppressed: true,
      status: "missing",
    });
  });

  it("applies a suppress override: the entry is off, so missing, with no variants or media", () => {
    const off = sourceStoryPackSchema.parse({
      ...storyPackJson(),
      overrides: {
        ...storyPackJson().overrides,
        characters: { sage: { op: "suppress" } },
        assets: { "sage-portrait": { op: "suppress" }, "hall-voice": { op: "suppress" } },
        quests: { "q-tomb": { op: "suppress" } },
      },
    });
    const rows2 = byKey(buildRows({ mode: "story", base, story: off }));
    for (const key of ["characters:sage", "assets:sage-portrait", "quests:q-tomb"]) {
      expect(rows2.get(key)).toMatchObject({
        origin: "overridden",
        suppressed: true,
        status: "missing",
        variants: 0,
      });
      expect(rows2.get(key)?.media).toBeUndefined();
    }
    // The inspector still shows the base value the story switched off.
    expect(rows2.get("assets:sage-portrait")?.value).toMatchObject({ file: "img/sage.png" });
    // A composite whose voice is suppressed now points at nothing.
    expect(rows2.get("assets:hall-scene")?.status).toBe("missing");
  });

  it("marks a story pool appended to a base pool extended, and replace: true overridden", () => {
    expect(rows.get("assets:greetings")).toMatchObject({ origin: "extended", variants: 3 });
    expect(rows.get("assets:greetings")?.editPath).toEqual(["assets", "greetings"]);
    expect(rows.get("assets:empty")).toMatchObject({ origin: "overridden", variants: 1 });
  });

  it("edits the story's own value, not the merged one", () => {
    expect(rows.get("characters:sage")?.editValue).toEqual({
      op: "extend",
      value: { name: "Old Sage" },
    });
    expect(rows.get("assets:greetings")?.editValue).toMatchObject({
      type: "pool",
      refs: ["keep-bg"],
    });
    expect(rows.get("assets:hall-voice")?.editValue).toBeUndefined();
  });

  it("marks the story's own entries story, with media from the story pack", () => {
    expect(rows.get("assets:keep-bg")).toMatchObject({
      origin: "story",
      readOnly: false,
      media: { type: "image", pack: "ruined-keep", file: "img/keep.png" },
    });
    expect(rows.get("quests:q-keep")).toMatchObject({
      origin: "story",
      character: "sage",
      variants: 1,
      status: "final",
    });
  });

  it("keeps base media served from the base pack", () => {
    expect(rows.get("characters:sage")?.media).toEqual({
      type: "image",
      pack: "base",
      file: "img/sage.png",
    });
  });
});
