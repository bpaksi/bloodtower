import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { basePackJson } from "../fixtures.ts";
import { openWorkspace } from "./packs.ts";
import { releaseSnapshot } from "./review.ts";
import { makeTestPacks } from "./test-packs.ts";

it("checks a story and its base for release without writing", async () => {
  const packs = makeTestPacks();
  try {
    const source = JSON.stringify(basePackJson());
    packs.write("src/bloodtower-pack-base/pack.json", source);
    await releaseSnapshot(await openWorkspace(packs.config, "ruined-keep"));
    expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(source);
    expect(existsSync(packs.config.packsDir)).toBe(false);
    expect(readdirSync(packs.storyDir)).toEqual(["pack.json"]);
  } finally {
    packs.cleanup();
  }
});
