import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir, writeStoryPack } from "../needs/fixtures.ts";
import { runRender } from "../render/cli.ts";
import { gradientPng, RENDER_CAST, RENDER_SCRIPT } from "../render/fixtures.ts";
import { runQa } from "./cli.ts";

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

const envFor = (s: Setup) => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  ASSET_STUDIO_FAKE_PROVIDERS: "1",
  ASSET_STUDIO_CONFIG_DIR: s.configDir,
});

describe("assets:qa", () => {
  it("runs asset-studio qa --drafts --json on rendered drafts", async () => {
    const s = setup();
    const renderCode = await runRender(
      ["fx", "--ai", "--packs-dir", s.packs, "--work-folder", s.workFolder],
      {
        env: envFor(s),
        cwd: tempDir("cwd"),
        out: () => {},
        err: () => {},
      },
    );
    expect(renderCode).toBe(0);

    let out = "";
    let err = "";
    const qaCode = await runQa(
      ["fx", "--drafts", "--json", "--packs-dir", s.packs, "--work-folder", s.workFolder],
      {
        env: envFor(s),
        cwd: tempDir("cwd"),
        out: (t) => {
          out += t;
        },
        err: (t) => {
          err += t;
        },
      },
    );
    expect(qaCode, err).toBe(0);
    const report = JSON.parse(out) as { checked: number; passed: number; issues: unknown[] };
    expect(report.checked).toBe(4);
    expect(report.passed).toBe(4);
    expect(report.issues).toEqual([]);
  }, 60000);

  it("exits 2 on invalid --max-kb without running qa", async () => {
    let called = 0;
    let err = "";
    const code = await runQa(["fx", "--max-kb", "0"], {
      env: {},
      cwd: tempDir("cwd"),
      out: () => {},
      err: (t) => {
        err += t;
      },
      qaJob: async () => {
        called++;
        return { checked: 0, passed: 0, issues: [] };
      },
    });
    expect(code).toBe(2);
    expect(err).toContain("--max-kb must be a positive number");
    expect(called).toBe(0);
  });

  it("stops with AS-CONFIG-1 when no work folder is configured", async () => {
    const s = setup();
    let called = 0;
    let err = "";
    const code = await runQa(["fx", "--packs-dir", s.packs], {
      env: { ASSET_STUDIO_CONFIG_DIR: s.configDir },
      cwd: tempDir("cwd"),
      out: () => {},
      err: (t) => {
        err += t;
      },
      qaJob: async () => {
        called++;
        return { checked: 0, passed: 0, issues: [] };
      },
    });
    expect(code).not.toBe(0);
    expect(err).toContain("AS-CONFIG-1");
    expect(called).toBe(0);
  });
});
