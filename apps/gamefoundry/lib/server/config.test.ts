import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const home = "/home/author";

describe("loadConfig", () => {
  it("defaults to the packs checkout, ~/BloodTower/packs and the base pack", () => {
    expect(loadConfig({ env: {}, home, cwd: "/repo" })).toEqual({
      packsRoot: "/home/author/Development/Personal/BloodTower-Packs",
      packsDir: "/home/author/BloodTower/packs",
      defaultPack: "base",
      autoCompile: true,
      ai: { url: "http://localhost:11434/v1", healthTimeoutMs: 1500, timeoutMs: 60_000 },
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
    expect(config).toMatchObject({
      packsRoot: "/home/author/packs-src",
      packsDir: "/repo/out/packs",
      baseDir: "/abs/base",
      defaultPack: "ruined-keep",
    });
  });

  it("reads the auto-compile switch, the renderer and the AI helper settings", () => {
    const config = loadConfig({
      env: {
        GAMEFOUNDRY_AUTO_COMPILE: "off",
        PACK_STUDIO_RENDERER: "/bin/render",
        GAMEFOUNDRY_AI_URL: "http://127.0.0.1:8080/v1/",
        GAMEFOUNDRY_AI_MODEL: "qwen3",
        GAMEFOUNDRY_AI_TIMEOUT_MS: "5000",
      },
      home,
      cwd: "/",
    });
    expect(config.autoCompile).toBe(false);
    expect(config.renderer).toBe("/bin/render");
    expect(config.ai).toEqual({
      url: "http://127.0.0.1:8080/v1",
      model: "qwen3",
      healthTimeoutMs: 1500,
      timeoutMs: 5000,
    });
  });

  it("ignores empty values", () => {
    const config = loadConfig({ env: { PACKS_DIR: "", GAMEFOUNDRY_PACK: "" }, home, cwd: "/" });
    expect(config.packsDir).toBe("/home/author/BloodTower/packs");
    expect(config.defaultPack).toBe("base");
  });
});
