// The workshop pack (#1342) compiles with the beat as written, and the game never offers it. Here
// because a change to `packs/` alone runs the server's tests and not pack-core's.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { timelineWarnings } from "@dark-tower/pack-core";
import { compilePack } from "@dark-tower/pack-core/compiler";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadStoryCatalog } from "../core/loadStories.ts";
import { FIXTURE_PACKS_DIR } from "./fixture.ts";
import { readCompiledPack } from "./runtime.ts";

const SOURCE = resolve(import.meta.dirname, "../../../../../packs/workshop");
let packs: string;
let result: Awaited<ReturnType<typeof compilePack>>;
beforeAll(async () => {
  packs = mkdtempSync(join(tmpdir(), "bloodtower-workshop-"));
  cpSync(FIXTURE_PACKS_DIR, packs, { recursive: true });
  result = await compilePack({ sourceDir: SOURCE, outDir: packs });
});
afterAll(() => rmSync(packs, { recursive: true, force: true }));

it("compiles, with drafts and the missing fire sound as its only warnings", () => {
  expect(result.errors).toEqual([]);
  expect(new Set(result.warnings.map((item) => item.rule))).toEqual(new Set(["A1-19", "A1-20"]));
});

it("roots its trees on the ground, and stands its fire on it", () => {
  const { pack } = readCompiledPack(join(packs, "workshop"), "workshop");
  const assets = pack?.manifest.assets ?? {};
  const painting = assets["painting.campfire"];
  if (painting?.type !== "atomic") throw new Error("the painting did not compile");
  expect(painting.stack?.map((layer) => Number(layer.travel.toFixed(3)))).toEqual([
    0.04, 0.26, 0.097, 0.216,
  ]);
  const beat = assets["beat.campfire"];
  if (beat?.type !== "timeline") throw new Error("the beat did not compile");
  expect(beat.ending).toEqual({ kind: "hold" });
  expect(timelineWarnings(beat, (id) => assets[id])).toEqual([]);
});

it("is not one of the game's stories", () => {
  const stories = (dir: string) => JSON.stringify(loadStoryCatalog(dir).stories);
  expect(stories(packs)).not.toContain("workshop");
  expect(stories(packs)).toBe(stories(FIXTURE_PACKS_DIR));
});
