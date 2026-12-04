import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir, writeStoryPack } from "../needs/fixtures.ts";
import { gradientPng, RENDER_CAST, RENDER_SCRIPT } from "../render/fixtures.ts";
import { type RunStudioFn, runAssetStudio } from "./cli.ts";

interface Setup {
  packs: string;
  workFolder: string;
  configDir: string;
}

const setup = (): Setup => {
  const packs = tempDir("packs");
  const dir = writeStoryPack(packs, "fx", {
    files: { "cast.yaml": RENDER_CAST, "script.yaml": RENDER_SCRIPT },
  });
  writeFileSync(join(dir, "assets/cover.png"), gradientPng());
  return { packs, workFolder: tempDir("work"), configDir: tempDir("config") };
};

describe("assets:studio", () => {
  it("writes the story job and launches studio on it", async () => {
    const s = setup();
    let seen: Parameters<RunStudioFn>[0] | undefined;
    let out = "";
    let err = "";
    const code = await runAssetStudio(
      ["fx", "--port", "49123", "--work-folder", s.workFolder, "--packs-dir", s.packs],
      {
        env: { ASSET_STUDIO_CONFIG_DIR: s.configDir },
        cwd: tempDir("cwd"),
        out: (t) => {
          out += t;
        },
        err: (t) => {
          err += t;
        },
        runStudio: async (opts) => {
          seen = opts;
          opts.stdout?.("studio listening\n");
        },
      },
    );
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out).toContain("studio listening");
    expect(seen?.port).toBe(49123);
    expect(seen?.workFolder).toBe(s.workFolder);
    expect(seen?.job).toBe(join(s.workFolder, "fx", "asset-job.json"));
    expect(existsSync(seen?.job ?? "")).toBe(true);
  });

  it("launches studio without a story or job when none is given", async () => {
    const s = setup();
    let seen: Parameters<RunStudioFn>[0] | undefined;
    const code = await runAssetStudio(["--work-folder", s.workFolder], {
      env: { ASSET_STUDIO_CONFIG_DIR: s.configDir },
      cwd: tempDir("cwd"),
      out: () => {},
      err: () => {},
      runStudio: async (opts) => {
        seen = opts;
      },
    });
    expect(code).toBe(0);
    expect(seen?.job).toBeUndefined();
    expect(seen?.workFolder).toBe(s.workFolder);
    expect(seen?.port).toBe(0);
  });

  it("exits 2 on an invalid port without starting studio", async () => {
    let called = 0;
    let err = "";
    const code = await runAssetStudio(["fx", "--port", "70000"], {
      env: {},
      cwd: tempDir("cwd"),
      out: () => {},
      err: (t) => {
        err += t;
      },
      runStudio: async () => {
        called++;
      },
    });
    expect(code).toBe(2);
    expect(err).toContain("--port needs a number from 0 to 65535");
    expect(called).toBe(0);
  });

  it("fails with AS-CONFIG-1 when a story is given without a work folder", async () => {
    const s = setup();
    let called = 0;
    let err = "";
    const code = await runAssetStudio(["fx", "--packs-dir", s.packs], {
      env: { ASSET_STUDIO_CONFIG_DIR: s.configDir },
      cwd: tempDir("cwd"),
      out: () => {},
      err: (t) => {
        err += t;
      },
      runStudio: async () => {
        called++;
      },
    });
    expect(code).not.toBe(0);
    expect(err).toContain("AS-CONFIG-1");
    expect(called).toBe(0);
  });

  it("supplies host.listPacks and host.preparePack for Bloodtower packs", async () => {
    const s = setup();
    let seen: Parameters<RunStudioFn>[0] | undefined;
    const code = await runAssetStudio(["--work-folder", s.workFolder, "--packs-dir", s.packs], {
      env: { ASSET_STUDIO_CONFIG_DIR: s.configDir },
      cwd: tempDir("cwd"),
      out: () => {},
      err: () => {},
      runStudio: async (opts) => {
        seen = opts;
      },
    });
    expect(code).toBe(0);
    const packs = await seen?.host?.listPacks?.();
    expect(packs?.map((p) => p.id)).toEqual(["fx"]);
    const prepared = await seen?.host?.preparePack?.("fx");
    expect(prepared?.jobPath).toBe(join(s.workFolder, "fx", "asset-job.json"));
    expect(existsSync(prepared?.jobPath ?? "")).toBe(true);
  });
});
