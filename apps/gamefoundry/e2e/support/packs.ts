// Reading what the server wrote: source `pack.json` and `gamefoundry.json`, the compiled runtime
// manifest, and Bloodtower's own view of PACKS_DIR.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MANIFEST_FILE, SOURCE_FILE } from "@dark-tower/pack-core/compiler";
import { REPO_ROOT } from "./workspace.ts";

// biome-ignore lint/suspicious/noExplicitAny: the specs read arbitrary pack JSON by path.
export type Json = Record<string, any>;

const readJson = (file: string): Json => JSON.parse(readFileSync(file, "utf8")) as Json;

/** A source pack folder's `pack.json`. */
export const readPack = (dir: string): Json => readJson(join(dir, SOURCE_FILE));

/** A source pack folder's `gamefoundry.json`, or `{}` when there is none yet. */
export const readSidecar = (dir: string): Json => {
  const file = join(dir, "gamefoundry.json");
  return existsSync(file) ? readJson(file) : {};
};

/** The runtime manifest compile wrote for `packId`, or undefined when it has not been written. */
export const readManifest = (packsDir: string, packId: string): Json | undefined => {
  const file = join(packsDir, packId, MANIFEST_FILE);
  return existsSync(file) ? readJson(file) : undefined;
};

export type BloodtowerScan = {
  packs: { id: string; kind: string; assets: string[] }[];
  issues: { rule: string; file: string; path: string; message: string }[];
};

/**
 * Run Bloodtower's runtime pack discovery (`scanPacks` in apps/bloodtower/src/server/pack/runtime.ts)
 * on `packsDir`, in Bloodtower's own server package, and return what it loaded. A child process,
 * not an import: Gamefoundry code never imports another app's folder.
 */
export function scanWithBloodtower(packsDir: string): BloodtowerScan {
  const runtime = pathToFileURL(join(REPO_ROOT, "apps/bloodtower/src/server/pack/runtime.ts")).href;
  const script = [
    `const { scanPacks } = await import(${JSON.stringify(runtime)});`,
    `const scan = scanPacks(${JSON.stringify(packsDir)});`,
    "const packs = scan.packs.map((p) => ({ id: p.id, kind: p.kind, assets: Object.keys(p.manifest.assets) }));",
    "process.stdout.write(JSON.stringify({ packs, issues: scan.issues }));",
  ].join("\n");
  const out = execFileSync(
    "pnpm",
    ["--silent", "-F", "bloodtower-server", "exec", "tsx", "--input-type=module", "--eval", script],
    { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(out) as BloodtowerScan;
}

/** A 64 × 64 PNG header: enough for the pack compiler's size reader. */
export const png = (): Buffer => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(64, 16);
  buf.writeUInt32BE(64, 20);
  return buf;
};
