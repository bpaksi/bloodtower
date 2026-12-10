import { rmSync } from "node:fs";
import { compileFixturePacks, FIXTURE_PACKS_DIR } from "./fixture.ts";

/** Vitest global setup: a fresh compile of `packs/fixture` for the tests that load packs. */
export default async function setup(): Promise<() => void> {
  rmSync(FIXTURE_PACKS_DIR, { recursive: true, force: true });
  await compileFixturePacks(FIXTURE_PACKS_DIR);
  return () => rmSync(FIXTURE_PACKS_DIR, { recursive: true, force: true });
}
