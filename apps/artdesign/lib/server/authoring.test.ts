// Saving each node type through the focus editors' server paths: pack.json writes (validated) and
// gamefoundry.json writes (anchors, prompt history, variants, beat bindings), with base read-only
// in story mode.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUTHORING_FILE, type StoredBinding } from "../authoring.ts";
import { setMoodSlot } from "../character.ts";
import { storedValueFor } from "../edit-target.ts";
import { GfError } from "../errors.ts";
import { basePackJson } from "../fixtures.ts";
import { applyAuthoring, parseOp } from "./authoring.ts";
import { compileOpenPack } from "./compile.ts";
import { saveEntry } from "./edit.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let baseBefore: string;
beforeEach(() => {
  packs = makeTestPacks();
  baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
});
afterEach(() => packs.cleanup());

const json = (dir: string, file = "pack.json") => JSON.parse(readFileSync(join(dir, file), "utf8"));
const sidecar = (dir: string) => json(dir, AUTHORING_FILE);
const baseUnchanged = () => {
  expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(baseBefore);
  expect(existsSync(join(packs.baseDir, AUTHORING_FILE))).toBe(false);
};

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return undefined;
};

const binding = (patch: Partial<StoredBinding> = {}): StoredBinding => ({
  id: "arrive-north",
  beat: "space.arrive",
  scope: { kingdom: "N" },
  refs: ["keep-bg"],
  ...patch,
});

describe("character editor saves", () => {
  it("saves a mood matrix change into a story's extend override, leaving base alone", async () => {
    const ws = await openWorkspace(packs.config, "ruined-keep");
    const row = ws.rows.find((r) => r.key === "characters:sage");
    if (!row) throw new Error("no sage");
    const edited = setMoodSlot(row.value as never, "angry", "mouths", ["sage-mouth"]);
    await saveEntry(
      packs.config,
      "ruined-keep",
      row.key,
      storedValueFor(row, edited, ["presentation"]),
    );
    const override = json(packs.storyDir).overrides.characters.sage;
    expect(override.op).toBe("extend");
    expect(override.value.name).toBe("Old Sage");
    expect(override.value.presentation.moods.angry.mouths.refs).toEqual(["sage-mouth"]);
    expect(override.value).not.toHaveProperty("voice");
    baseUnchanged();
    const reopened = await openWorkspace(packs.config, "ruined-keep");
    const cell = reopened.rows.find((r) => r.key === "characters:sage")?.value as {
      presentation: { moods: { angry: { mouths: { refs: string[] } } } };
    };
    expect(cell.presentation.moods.angry.mouths.refs).toEqual(["sage-mouth"]);
  });

  it("saves profile fields in base mode and refuses a character the schema rejects", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const row = ws.rows.find((r) => r.key === "characters:guard");
    if (!row) throw new Error("no guard");
    const value = { ...(row.value as object), profile: { race: "human", age: 40 } };
    await saveEntry(packs.config, "base", row.key, value);
    expect(json(packs.baseDir).characters.guard.profile).toEqual({ race: "human", age: 40 });
    expect(
      await codeOf(() =>
        saveEntry(packs.config, "base", row.key, { ...value, profile: { venue: "x" } }),
      ),
    ).toBe("GF_PACK_INVALID");
  });
});

describe("asset editor saves", () => {
  it("saves a chain edit and refuses one with no steps", async () => {
    const chain = {
      type: "chain",
      steps: [
        { ref: "hall-scene", transition: "fade", durationMs: 1200 },
        { ref: "hall-line", transition: "cut" },
      ],
      ambient: "hall-voice",
    };
    await saveEntry(packs.config, "base", "assets:hall-chain", chain);
    expect(json(packs.baseDir).assets["hall-chain"]).toEqual(chain);
    expect(
      await codeOf(() =>
        saveEntry(packs.config, "base", "assets:hall-chain", { ...chain, steps: [] }),
      ),
    ).toBe("GF_PACK_INVALID");
  });

  it("saves a composite edit into the story's own entry", async () => {
    await saveEntry(packs.config, "ruined-keep", "assets:keep-scene", {
      type: "composite",
      layers: { backdrop: "keep-bg", speaker: { character: "sage", mood: "angry" } },
    });
    expect(json(packs.storyDir).assets["keep-scene"].layers.speaker).toEqual({
      character: "sage",
      mood: "angry",
    });
    baseUnchanged();
  });

  it("stores a mouth anchor for a portrait in base mode", async () => {
    await applyAuthoring(
      packs.config,
      "base",
      parseOp({ op: "anchor", row: "assets:sage-portrait", x: 0.42, y: 0.71 }),
    );
    expect(sidecar(packs.baseDir).anchors["sage-portrait"]).toEqual({ x: 0.42, y: 0.71 });
    const ws = await openWorkspace(packs.config, "base");
    expect(ws.active.authoring.anchors["sage-portrait"]).toEqual({ x: 0.42, y: 0.71 });
  });

  it("refuses an anchor on an inherited base portrait in story mode, and anchors off the portrait", async () => {
    expect(
      await codeOf(() =>
        applyAuthoring(packs.config, "ruined-keep", {
          op: "anchor",
          row: "assets:sage-portrait",
          x: 0.5,
          y: 0.5,
        }),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
    expect(existsSync(join(packs.storyDir, AUTHORING_FILE))).toBe(false);
    expect(() => parseOp({ op: "anchor", row: "assets:sage-portrait", x: 1.5, y: 0 })).toThrow(
      GfError,
    );
    expect(
      await codeOf(() =>
        applyAuthoring(packs.config, "base", {
          op: "anchor",
          row: "assets:hall-voice",
          x: 0.5,
          y: 0.5,
        }),
      ),
    ).toBe("GF_NOT_EDITABLE");
  });

  it("saves a prompt into pack.json and appends its seed to the history", async () => {
    await applyAuthoring(packs.config, "base", {
      op: "prompt",
      row: "assets:hall-voice",
      prompt: "weary, slow",
      seed: "42",
    });
    await applyAuthoring(packs.config, "base", {
      op: "prompt",
      row: "assets:hall-voice",
      prompt: "brisk",
    });
    expect(json(packs.baseDir).assets["hall-voice"].prompt).toBe("brisk");
    const history = sidecar(packs.baseDir).history["hall-voice"];
    expect(history.map((h: { prompt: string; seed?: string }) => [h.prompt, h.seed])).toEqual([
      ["weary, slow", "42"],
      ["brisk", undefined],
    ]);
  });

  it("disables a pool variant out of refs and enables it back", async () => {
    await applyAuthoring(packs.config, "base", {
      op: "variant",
      row: "assets:greetings",
      ref: "hall-scene",
      enabled: false,
    });
    expect(json(packs.baseDir).assets.greetings.refs).toEqual(["hall-line"]);
    expect(sidecar(packs.baseDir).disabled.greetings).toEqual(["hall-scene"]);
    await applyAuthoring(packs.config, "base", {
      op: "variant",
      row: "assets:greetings",
      ref: "hall-scene",
      enabled: true,
    });
    expect(json(packs.baseDir).assets.greetings.refs).toEqual(["hall-line", "hall-scene"]);
    expect(sidecar(packs.baseDir).disabled).toEqual({});
    expect(
      await codeOf(() =>
        applyAuthoring(packs.config, "base", {
          op: "variant",
          row: "assets:greetings",
          ref: "nope",
          enabled: false,
        }),
      ),
    ).toBe("GF_BAD_REQUEST");
  });

  it("disables only a story pool's own refs", async () => {
    expect(
      await codeOf(() =>
        applyAuthoring(packs.config, "ruined-keep", {
          op: "variant",
          row: "assets:greetings",
          ref: "hall-scene",
          enabled: false,
        }),
      ),
    ).toBe("GF_BAD_REQUEST");
    await applyAuthoring(packs.config, "ruined-keep", {
      op: "variant",
      row: "assets:greetings",
      ref: "keep-bg",
      enabled: false,
    });
    expect(json(packs.storyDir).assets.greetings.refs).toEqual([]);
    baseUnchanged();
  });
});

/** A stored binding as pack.json's `beats` holds it. */
const packBinding = (stored: StoredBinding) => ({
  id: stored.id,
  beat: stored.beat,
  scope: stored.scope,
  ...(stored.guard ? { guard: stored.guard } : {}),
  pool: { refs: stored.refs, mode: stored.mode ?? "shuffle-bag" },
});

describe("beat binding saves", () => {
  it("binds a beat in the story's pack.json beats and shows it on the beat row", async () => {
    await applyAuthoring(
      packs.config,
      "ruined-keep",
      parseOp({ op: "binding.put", binding: binding() }),
    );
    expect(json(packs.storyDir).beats).toEqual([packBinding(binding())]);
    // The binding lives in pack.json now: no sidecar is written for it.
    expect(existsSync(join(packs.storyDir, AUTHORING_FILE))).toBe(false);
    baseUnchanged();
    const ws = await openWorkspace(packs.config, "ruined-keep");
    expect(ws.rows.find((r) => r.key === "beats:space.arrive")).toMatchObject({
      variants: 1,
      origin: "story",
    });
    // Putting the same id again replaces it.
    await applyAuthoring(packs.config, "ruined-keep", {
      op: "binding.put",
      binding: binding({ scope: { terrain: "forest" } }),
    });
    expect(json(packs.storyDir).beats).toEqual([
      packBinding(binding({ scope: { terrain: "forest" } })),
    ]);
  });

  it("keeps a binding's notes, flag guard and weights the editor does not show", async () => {
    const raw = json(packs.storyDir);
    raw.beats = [
      {
        id: "arrive-north",
        beat: "space.arrive",
        scope: { kingdom: "N" },
        guard: { flag: "met-sage" },
        pool: { refs: ["keep-bg"], mode: "random", weights: [2] },
        notes: "keep this",
      },
    ];
    packs.write("src/bloodtower-pack-ruined-keep/pack.json", JSON.stringify(raw));
    const ws = await openWorkspace(packs.config, "ruined-keep");
    expect(ws.active.bindings).toEqual([binding({ mode: "random" })]);
    await applyAuthoring(packs.config, "ruined-keep", {
      op: "binding.put",
      binding: binding({ mode: "random", guard: { first_visit: true } }),
    });
    expect(json(packs.storyDir).beats).toEqual([
      {
        id: "arrive-north",
        beat: "space.arrive",
        scope: { kingdom: "N" },
        guard: { flag: "met-sage", first_visit: true },
        pool: { refs: ["keep-bg"], mode: "random", weights: [2] },
        notes: "keep this",
      },
    ]);
  });

  it("reads legacy gamefoundry.json bindings and moves one to pack.json when it is edited", async () => {
    packs.write(
      "src/bloodtower-pack-ruined-keep/gamefoundry.json",
      JSON.stringify({ version: 1, bindings: [binding(), binding({ id: "old-two" })] }),
    );
    const ws = await openWorkspace(packs.config, "ruined-keep");
    expect(ws.active.bindings.map((b) => b.id)).toEqual(["arrive-north", "old-two"]);
    expect(ws.rows.find((r) => r.key === "beats:space.arrive")?.variants).toBe(2);
    // pack.json wins over a legacy binding with the same id.
    await applyAuthoring(packs.config, "ruined-keep", {
      op: "binding.put",
      binding: binding({ scope: { terrain: "lake" } }),
    });
    expect(json(packs.storyDir).beats).toEqual([
      packBinding(binding({ scope: { terrain: "lake" } })),
    ]);
    expect(sidecar(packs.storyDir).bindings).toEqual([binding({ id: "old-two" })]);
    // Deleting a legacy-only binding removes it from the sidecar.
    await applyAuthoring(packs.config, "ruined-keep", { op: "binding.delete", id: "old-two" });
    expect(sidecar(packs.storyDir).bindings).toEqual([]);
    const after = await openWorkspace(packs.config, "ruined-keep");
    expect(after.active.bindings).toEqual([
      binding({ scope: { terrain: "lake" }, mode: "shuffle-bag" }),
    ]);
  });

  it("compiles Gamefoundry-authored bindings into the runtime pack", async () => {
    await applyAuthoring(packs.config, "ruined-keep", { op: "binding.put", binding: binding() });
    const report = await compileOpenPack(packs.config, "ruined-keep");
    expect(report.ok).toBe(true);
    const runtime = JSON.parse(
      readFileSync(join(packs.config.packsDir, "ruined-keep", "manifest.json"), "utf8"),
    );
    expect(runtime.beats.story).toEqual([
      expect.objectContaining({ id: "arrive-north", beat: "space.arrive" }),
    ]);
  });

  it("refuses venue, modifiers the beat does not take and refs that are not assets", async () => {
    for (const bad of [
      binding({ scope: { venue: "inn" } as never }),
      binding({ beat: "building.leave", guard: { first_visit: true } }),
      binding({ refs: ["ghost"] }),
    ]) {
      expect(
        await codeOf(() =>
          applyAuthoring(packs.config, "ruined-keep", { op: "binding.put", binding: bad }),
        ),
      ).toBe("GF_BINDING_INVALID");
    }
    expect(existsSync(join(packs.storyDir, AUTHORING_FILE))).toBe(false);
  });

  it("never deletes a base binding from story mode", async () => {
    await applyAuthoring(packs.config, "base", {
      op: "binding.put",
      binding: binding({ id: "base-arrive", refs: ["hall-line"] }),
    });
    const basePack = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
    expect(
      await codeOf(() =>
        applyAuthoring(packs.config, "ruined-keep", { op: "binding.delete", id: "base-arrive" }),
      ),
    ).toBe("GF_BASE_READONLY");
    expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(basePack);
    await applyAuthoring(packs.config, "base", { op: "binding.delete", id: "base-arrive" });
    expect(json(packs.baseDir).beats).toEqual([]);
  });

  it("refuses to open a pack whose sidecar is invalid, with its code", async () => {
    packs.write(
      "src/bloodtower-pack-ruined-keep/gamefoundry.json",
      JSON.stringify({ version: 1, bindings: [binding({ scope: { venue: "x" } as never })] }),
    );
    expect(await codeOf(() => openWorkspace(packs.config, "ruined-keep"))).toBe(
      "GF_AUTHORING_INVALID",
    );
  });

  it("rejects a malformed op", () => {
    expect(() => parseOp({ op: "explode" })).toThrow(GfError);
    expect(() => parseOp({ op: "variant", row: "assets:x", ref: "y" })).toThrow(GfError);
  });
});

describe("prototype-named asset ids", () => {
  const withAsset = (asset: object) => {
    const pack = basePackJson() as { assets: Record<string, unknown> };
    pack.assets = { ...pack.assets, constructor: asset };
    packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(pack));
  };

  it("saves a prompt and its history for an asset called constructor", async () => {
    withAsset({ type: "atomic", kind: "portrait", file: "img/sage.png" });
    await applyAuthoring(packs.config, "base", {
      op: "prompt",
      row: "assets:constructor",
      prompt: "p1",
      seed: "1",
    });
    await applyAuthoring(packs.config, "base", {
      op: "anchor",
      row: "assets:constructor",
      x: 0.1,
      y: 0.2,
    });
    const side = sidecar(packs.baseDir);
    expect(side.history.constructor.map((h: { prompt: string }) => h.prompt)).toEqual(["p1"]);
    expect(side.anchors.constructor).toEqual({ x: 0.1, y: 0.2 });
    expect(json(packs.baseDir).assets.constructor.prompt).toBe("p1");
  });

  it("disables and enables a variant of a pool called constructor", async () => {
    withAsset({ type: "pool", refs: ["hall-line", "hall-voice"] });
    await applyAuthoring(packs.config, "base", {
      op: "variant",
      row: "assets:constructor",
      ref: "hall-line",
      enabled: false,
    });
    expect(sidecar(packs.baseDir).disabled.constructor).toEqual(["hall-line"]);
    expect(json(packs.baseDir).assets.constructor.refs).toEqual(["hall-voice"]);
    await applyAuthoring(packs.config, "base", {
      op: "variant",
      row: "assets:constructor",
      ref: "hall-line",
      enabled: true,
    });
    expect(sidecar(packs.baseDir).disabled).toEqual({});
  });
});
