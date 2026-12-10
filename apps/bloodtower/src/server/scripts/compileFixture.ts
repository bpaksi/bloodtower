import { resolve } from "node:path";
import { compileFixturePacks, FIXTURE_PACKS_DIR, FixtureCompileError } from "../pack/fixture.ts";

/*
 * `pnpm fixture:compile [outDir]` (#952): compiles `packs/fixture` (base, then the test story) in
 * release mode into `outDir` (default: this checkout's temp fixture folder) and prints the folder,
 * so a dev host can run on it with `PACKS_DIR=<folder>`.
 */
const outDir = resolve(process.argv.slice(2).find((arg) => arg !== "--") ?? FIXTURE_PACKS_DIR);
try {
  const warnings = await compileFixturePacks(outDir);
  for (const item of warnings)
    console.warn(`${item.rule} ${item.pack} ${item.path}: ${item.message}`);
  console.log(outDir);
} catch (error) {
  if (error instanceof FixtureCompileError) console.error(error.message);
  else console.error(`fixture:compile: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
