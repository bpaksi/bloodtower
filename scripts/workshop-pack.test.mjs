// The workshop pack (#1342): the campfire beat every living-beats slice is built and tested on. It
// passes the pack check, and ArtDesign opens it as its README says.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { listPacks, openWorkspace } from "../apps/artdesign/lib/server/packs.ts";
import { packCheck } from "./pack-check.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const WORKSHOP = join(ROOT, "packs", "workshop");
const empty = mkdtempSync(join(tmpdir(), "workshop-packs-"));
after(() => rmSync(empty, { recursive: true, force: true }));

describe("the workshop pack", () => {
  it("passes the pack check, as a release too", async () => {
    for (const drafts of [true, false]) {
      const report = await packCheck({ packDir: WORKSHOP, drafts, cwd: ROOT });
      assert.deepEqual(report.errors, []);
      assert.equal(report.exitCode, 0);
    }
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
