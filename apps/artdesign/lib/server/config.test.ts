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
      ai: { url: "http://127.0.0.1:8000/v1", healthTimeoutMs: 1500, timeoutMs: 60_000 },
    });
  });

  it("resolves the AI URL as ARTDESIGN_AI_URL, then GAMEFOUNDRY_URL/v1, then the local default", () => {
    const url = (env: Record<string, string>) => loadConfig({ env, home, cwd: "/" }).ai?.url;
    expect(url({})).toBe("http://127.0.0.1:8000/v1");
    expect(url({ GAMEFOUNDRY_URL: "http://gamefoundry.test:9000/" })).toBe(
      "http://gamefoundry.test:9000/v1",
    );
    expect(
      url({ GAMEFOUNDRY_URL: "http://gamefoundry.test:9000", ARTDESIGN_AI_URL: "http://x/v1/" }),
    ).toBe("http://x/v1");
    expect(url({ GAMEFOUNDRY_URL: "" })).toBe("http://127.0.0.1:8000/v1");
  });

  it("reads ARTDESIGN_PACKS_ROOT, PACKS_DIR, ARTDESIGN_BASE_DIR and ARTDESIGN_PACK", () => {
    const config = loadConfig({
      env: {
        ARTDESIGN_PACKS_ROOT: "~/packs-src",
        PACKS_DIR: "out/packs",
        ARTDESIGN_BASE_DIR: "/abs/base",
        ARTDESIGN_PACK: "ruined-keep",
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
        ARTDESIGN_AUTO_COMPILE: "off",
        PACK_STUDIO_RENDERER: "/bin/render",
        ARTDESIGN_AI_URL: "http://127.0.0.1:8080/v1/",
        ARTDESIGN_AI_MODEL: "qwen3",
        ARTDESIGN_AI_TIMEOUT_MS: "5000",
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

  it("takes the packs root and compiled packs from BLOODTOWER_HOME when it is set", () => {
    for (const value of ["~/BT", "~/BT/", "BT"]) {
      const config = loadConfig({ env: { BLOODTOWER_HOME: value }, home, cwd: "/home/author" });
      expect(config.packsRoot).toBe("/home/author/BT/packs-src");
      expect(config.packsDir).toBe("/home/author/BT/packs");
    }
  });

  it("keeps today's defaults when BLOODTOWER_HOME is blank or only whitespace", () => {
    for (const value of ["", "  "]) {
      const config = loadConfig({ env: { BLOODTOWER_HOME: value }, home, cwd: "/repo" });
      expect(config.packsRoot).toBe("/home/author/Development/Personal/BloodTower-Packs");
      expect(config.packsDir).toBe("/home/author/BloodTower/packs");
    }
  });

  it("lets ARTDESIGN_PACKS_ROOT and PACKS_DIR win over BLOODTOWER_HOME", () => {
    const config = loadConfig({
      env: { BLOODTOWER_HOME: "/bt", ARTDESIGN_PACKS_ROOT: "/src", PACKS_DIR: "/out" },
      home,
      cwd: "/repo",
    });
    expect(config.packsRoot).toBe("/src");
    expect(config.packsDir).toBe("/out");
  });

  it("ignores empty values", () => {
    const config = loadConfig({ env: { PACKS_DIR: "", ARTDESIGN_PACK: "" }, home, cwd: "/" });
    expect(config.packsDir).toBe("/home/author/BloodTower/packs");
    expect(config.defaultPack).toBe("base");
  });
});
