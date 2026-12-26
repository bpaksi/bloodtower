// DEC-384 in the code's shape: only the Approve route reaches `approveAsset`, and no studio, drop-in
// or making module ever writes `status: "final"`. Behaviour is covered in studio, draft and making tests.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const app = fileURLToPath(new URL("../..", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : sources(path);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const all = ["app", "lib", "components"].flatMap((dir) => sources(join(app, dir)));
const rel = (path: string) => relative(app, path);
const text = (path: string) => readFileSync(path, "utf8");

/** The modules that make or change assets for the studio, drop-ins and pasted takes. */
const NEVER_FINAL = [
  "lib/server/studio.ts",
  "lib/server/draft.ts",
  "lib/server/making.ts",
  "lib/server/adopt.ts",
  "lib/server/auto-compile.ts",
  "lib/server/gameart.ts",
  "app/api/studio/route.ts",
  "app/api/studio/draft/route.ts",
  "app/api/studio/glow/route.ts",
  "app/api/studio/take/route.ts",
  "app/api/gameart/route.ts",
  "app/api/gameart/media/route.ts",
  "app/api/making/route.ts",
  "components/StudioPanel.tsx",
  "components/RowStudio.tsx",
  "components/AddTake.tsx",
  "components/studio-context.ts",
];

const SETS_FINAL = /status\s*(=|:)\s*["']final["']/;

describe("DEC-384 guardrail", () => {
  it("only the Approve route imports approve.ts", () => {
    const importers = all
      .filter((path) => /from\s+["'][^"']*\/approve\.ts["']/.test(text(path)))
      .map(rel);
    expect(importers).toEqual(["app/api/studio/approve/route.ts"]);
  });

  it("only the Publish route imports publish.ts (#1358)", () => {
    const importers = all
      .filter((path) => /from\s+["'][^"']*\/publish\.ts["']/.test(text(path)))
      .map(rel);
    expect(importers).toEqual(["app/api/publish/route.ts"]);
    const callers = all.filter((path) => /["'`]\/api\/publish["'`]/.test(text(path))).map(rel);
    expect(callers).toEqual(["components/Publish.tsx"]);
  });

  it("git here never forces, resets, stashes or cleans (#1358)", () => {
    const code = (path: string) => text(path).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
    const users = all.filter((path) => /\/git\.ts["']/.test(text(path)));
    expect(users.map(rel).sort()).toEqual([
      "lib/server/check-run.ts",
      "lib/server/pack-folder.ts",
      "lib/server/publish.ts",
      "lib/server/sync.ts",
    ]);
    for (const path of users) {
      expect(code(path), rel(path)).not.toMatch(
        /["'`](--force[\w-]*|--hard|--mirror|--no-verify|reset|stash|clean|rebase|checkout|restore|switch)["'`]/,
      );
      // The one in `recover`, for files that are known to be a half-written update.
      const forced = code(path).match(/["'`]-f["'`]/g)?.length ?? 0;
      expect(forced, rel(path)).toBe(rel(path) === "lib/server/pack-folder.ts" ? 1 : 0);
    }
  });

  it("no studio, drop-in or making module sets status final", () => {
    for (const path of NEVER_FINAL) {
      expect(SETS_FINAL.test(text(join(app, path))), path).toBe(false);
    }
  });

  it("the only server module that sets status final is approve.ts", () => {
    const setters = all
      .filter((path) => rel(path).startsWith("lib/server/") || rel(path).startsWith("app/api/"))
      .filter((path) => SETS_FINAL.test(text(path)))
      .map(rel);
    expect(setters).toEqual(["lib/server/approve.ts"]);
  });

  it("nothing here runs an outside program to make a picture or a sound (#1273)", () => {
    const starters = all.filter((path) => /PACK_STUDIO_RENDERER|commandRenderer/.test(text(path)));
    expect(starters.map(rel)).toEqual([]);
    const spawners = all.filter((path) => /node:child_process/.test(text(path)));
    for (const path of spawners) expect(text(path), rel(path)).not.toMatch(/asset-studio/);
  });

  it("asks no provider for anything and reads no key (#1301)", () => {
    const provider =
      /generativelanguage|googleapis|api\.openai|api\.anthropic|elevenlabs|replicate\.com|stability\.ai|(GEMINI|OPENAI|ANTHROPIC|GOOGLE|ELEVENLABS)_API_KEY|ARTDESIGN_AI_/i;
    expect(all.filter((path) => provider.test(text(path))).map(rel)).toEqual([]);
  });

  it("a pasted take is kept on this computer, and never written to a pack", () => {
    const making = text(join(app, "lib/server/making.ts"));
    expect(making).not.toMatch(/writePack|writeAuthoring|saveAsset|saveStudioPack|adopt\(/);
  });
});
