// What ArtDesign's code may never do: publish from anywhere but its route, rewrite git history, run
// outside programs or call a provider.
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

describe("ArtDesign guardrails", () => {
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
