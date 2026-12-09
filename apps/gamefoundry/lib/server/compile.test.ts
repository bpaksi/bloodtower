import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimePackSchema } from "@dark-tower/pack-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { basePackJson, storyPackJson } from "../fixtures.ts";
import { compileOpenPack } from "./compile.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => packs.cleanup());

const manifest = (id: string) =>
  runtimePackSchema.parse(
    JSON.parse(readFileSync(join(packs.config.packsDir, id, "manifest.json"), "utf8")),
  );

describe("compileOpenPack", () => {
  it("compiles a story pack over its base straight into PACKS_DIR", async () => {
    const result = await compileOpenPack(packs.config, "ruined-keep");
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.outPath).toBe(join(packs.config.packsDir, "ruined-keep"));
    expect(manifest("ruined-keep").compiledFrom).toEqual(["base", "ruined-keep"]);
    // Missing media and drafts warn in a dev compile; they are surfaced, not hidden.
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("compiles the base pack on its own in base mode once its errors are fixed", async () => {
    // The fixture's base has an sfx with no file: a blocking A1-19 error on its own.
    const first = await compileOpenPack(packs.config, "base");
    expect(first.ok).toBe(false);
    expect(first.errors).toContainEqual(
      expect.objectContaining({ rule: "A1-19", path: "assets.gate-sfx.file" }),
    );

    const base = basePackJson();
    base.assets["gate-sfx"] = { type: "atomic", kind: "sfx", file: "sfx/gate.ogg" } as never;
    packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(base));
    const result = await compileOpenPack(packs.config, "base");
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(manifest("base").compiledFrom).toEqual(["base"]);
  });

  it("surfaces compiler errors and writes no manifest", async () => {
    const { tower: _t, ...noTower } = storyPackJson();
    packs.write("src/bloodtower-pack-ruined-keep/pack.json", JSON.stringify(noTower));
    const result = await compileOpenPack(packs.config, "ruined-keep");
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ rule: "P2-1", path: "tower.unlock" }),
    );
    expect(existsSync(join(packs.config.packsDir, "ruined-keep", "manifest.json"))).toBe(false);
  });
});
