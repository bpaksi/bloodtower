// The compiled fixture, file by file, against `fixture-compiled.txt` (decision 0007): a change to the
// pack format may not change what an existing pack compiles to. When `packs/fixture` itself changes,
// update the list with `pnpm --filter bloodtower-server test -u fixtureCompiled`.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { CACHE_FILE } from "@dark-tower/pack-core/compiler";
import { expect, it } from "vitest";
import { FIXTURE_PACKS, FIXTURE_PACKS_DIR } from "./fixture.ts";

const files = FIXTURE_PACKS.flatMap(({ id }) =>
  readdirSync(join(FIXTURE_PACKS_DIR, id), { recursive: true, withFileTypes: true }),
)
  .filter((entry) => entry.isFile() && entry.name !== CACHE_FILE)
  .map((entry) => join(entry.parentPath, entry.name));

it("compiles to the same files as before", async () => {
  const lines = files.map((file) => ({
    name: relative(FIXTURE_PACKS_DIR, file).split(sep).join("/"),
    hash: createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16),
  }));
  lines.sort((a, b) => (a.name < b.name ? -1 : 1));
  const list = lines.map(({ name, hash }) => `${hash}  ${name}\n`).join("");
  await expect(list).toMatchFileSnapshot("./fixture-compiled.txt");
});
