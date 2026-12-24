// The workshop pack (#1342): the campfire beat every living-beats slice is built and tested on. It
// passes the pack check while its media are drafts, and ArtDesign opens it as its README says.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { listPacks, openWorkspace } from "../apps/artdesign/lib/server/packs.ts";
import { packCheck } from "./pack-check.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const WORKSHOP = join(ROOT, "packs", "workshop");
const pack = JSON.parse(readFileSync(join(WORKSHOP, "pack.json"), "utf8"));
const empty = mkdtempSync(join(tmpdir(), "workshop-packs-"));
after(() => rmSync(empty, { recursive: true, force: true }));

describe("the workshop pack", () => {
  it("passes the pack check as drafts, and is refused as a release", async () => {
    const report = await packCheck({ packDir: WORKSHOP, drafts: true, cwd: ROOT });
    assert.deepEqual(report.errors, []);
    assert.equal(report.exitCode, 0);
    const release = await packCheck({ packDir: WORKSHOP, cwd: ROOT });
    assert.equal(release.exitCode, 1);
    // Only drafts and the fire sound nobody has made keep it out of a release.
    const rules = release.errors.map((line) => / rule=(\S+)/.exec(line)?.[1]);
    assert.deepEqual([...new Set(rules)].sort(), ["A1-19", "A1-20"]);
  });

  it("holds only drafts", () => {
    const atoms = Object.values(pack.assets).filter((asset) => asset.type === "atomic");
    assert.ok(atoms.length > 0);
    for (const asset of atoms) assert.equal(asset.status, "draft");
  });

  it("opens in ArtDesign with ARTDESIGN_BASE_DIR", async () => {
    const config = { packsRoot: empty, baseDir: WORKSHOP, defaultPack: "workshop" };
    assert.deepEqual(
      (await listPacks(config)).map((found) => [found.id, found.error]),
      [["workshop", undefined]],
    );
    const workspace = await openWorkspace(config, undefined);
    assert.equal(workspace.active.pack.id, "workshop");
    assert.ok(workspace.rows.length > 0);
  });
});
