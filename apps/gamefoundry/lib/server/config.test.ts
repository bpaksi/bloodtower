import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const home = "/home/author";

describe("loadConfig", () => {
  it("defaults to the packs checkout, ~/BloodTower/packs and the base pack", () => {
    expect(loadConfig({ env: {}, home, cwd: "/repo" })).toEqual({
      packsRoot: "/home/author/Development/Personal/BloodTower-Packs",
      packsDir: "/home/author/BloodTower/packs",
      defaultPack: "base",
    });
  });

  it("reads GAMEFOUNDRY_PACKS_ROOT, PACKS_DIR, GAMEFOUNDRY_BASE_DIR and GAMEFOUNDRY_PACK", () => {
    const config = loadConfig({
      env: {
        GAMEFOUNDRY_PACKS_ROOT: "~/packs-src",
        PACKS_DIR: "out/packs",
        GAMEFOUNDRY_BASE_DIR: "/abs/base",
        GAMEFOUNDRY_PACK: "ruined-keep",
      },
      home,
      cwd: "/repo",
    });
    expect(config).toEqual({
      packsRoot: "/home/author/packs-src",
      packsDir: "/repo/out/packs",
      baseDir: "/abs/base",
      defaultPack: "ruined-keep",
    });
  });

  it("ignores empty values", () => {
    const config = loadConfig({ env: { PACKS_DIR: "", GAMEFOUNDRY_PACK: "" }, home, cwd: "/" });
    expect(config.packsDir).toBe("/home/author/BloodTower/packs");
    expect(config.defaultPack).toBe("base");
  });
});
