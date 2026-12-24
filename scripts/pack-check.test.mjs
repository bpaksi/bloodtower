import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { packCheck, parseArgs, summaryMarkdown } from "./pack-check.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURE = join(ROOT, "packs", "fixture");
const SCRIPT = join(ROOT, "scripts", "pack-check.mjs");

const work = mkdtempSync(join(tmpdir(), "pack-check-test-"));
after(() => rmSync(work, { recursive: true, force: true }));

let counter = 0;
/** A temp copy of one fixture pack folder, with `edit` applied to its pack.json. */
const copyPack = (folder, edit = () => {}, into = join(work, `case-${++counter}`)) => {
  const dir = join(into, folder);
  cpSync(join(FIXTURE, folder), dir, { recursive: true });
  const file = join(dir, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  edit(pack);
  writeFileSync(file, JSON.stringify(pack));
  return dir;
};

describe("pack-check", () => {
  it("passes on packs/fixture, a folder of base and story packs", async () => {
    const report = await packCheck({ packDir: "packs/fixture", cwd: ROOT });
    assert.deepEqual(report.errors, []);
    assert.equal(report.exitCode, 0);
    assert.deepEqual(
      report.packs.map((pack) => pack.id),
      ["base", "test", "dracula"],
    );
    // The stories repeat the base's warnings; the report lists each once.
    assert.equal(new Set(report.warnings).size, report.warnings.length);
  });

  it("fails on a pack with a compile error", async () => {
    const dir = copyPack("base", (pack) => {
      const [id] = Object.keys(pack.assets);
      pack.assets[id].status = "draft";
    });
    const report = await packCheck({ packDir: dir, cwd: ROOT });
    assert.equal(report.exitCode, 1);
    assert.match(report.errors.join("\n"), /rule=A1-20 .*is a draft/);
  });

  it("compiles a story against a base pack in another folder with --base", async () => {
    const story = copyPack("story");
    const base = copyPack("base", () => {}, join(work, "base-repo"));
    const report = await packCheck({ packDir: story, baseDir: base, cwd: ROOT });
    assert.deepEqual(report.errors, []);
    assert.equal(report.exitCode, 0);
    assert.deepEqual(
      report.packs.map((pack) => pack.id),
      ["test"],
    );
  });

  it("fails a story pack whose base it cannot find", async () => {
    const story = copyPack("story");
    const report = await packCheck({ packDir: story, cwd: ROOT });
    assert.equal(report.exitCode, 1);
    assert.match(report.errors.join("\n"), /pass its base pack folder/);
  });

  it("fails a folder with no pack in it", async () => {
    const empty = mkdtempSync(join(work, "empty-"));
    const report = await packCheck({ packDir: empty, cwd: ROOT });
    assert.equal(report.exitCode, 1);
    assert.match(report.errors.join("\n"), /no pack\.json/);
  });

  it("passes with warnings and lists them in the summary", async () => {
    const dir = copyPack("base", (pack) => {
      pack.assets["pool.pack-check-empty"] = { type: "pool", refs: [] };
    });
    const report = await packCheck({ packDir: dir, cwd: ROOT });
    assert.deepEqual(report.errors, []);
    assert.equal(report.exitCode, 0);
    assert.match(report.warnings.join("\n"), /pool\.pack-check-empty/);
    const summary = summaryMarkdown(report);
    assert.match(summary, /passed/);
    assert.match(summary, /pool\.pack-check-empty/);
  });

  it("runs as a command: exit 1 on an error and the step summary names it", () => {
    const dir = copyPack("base", (pack) => {
      const [id] = Object.keys(pack.assets);
      pack.assets[id].status = "draft";
    });
    const summaryFile = join(work, "summary.md");
    writeFileSync(summaryFile, "");
    const run = spawnSync(process.execPath, [SCRIPT, dir], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryFile, INIT_CWD: ROOT },
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /rule=A1-20 .*is a draft/);
    const summary = readFileSync(summaryFile, "utf8");
    assert.match(summary, /failed/);
    assert.match(summary, /is a draft/);
  });

  it("with --since, refuses new media with no status and lists what is newly final (#1315)", async () => {
    const into = join(work, `case-${++counter}`);
    const dir = copyPack(
      "base",
      (pack) => {
        // A copy of a picture the pack has, under two new ids.
        const known = pack.assets["bd.dawn"];
        assert.equal(known.status, undefined);
        pack.assets["bd.no-status"] = { ...known };
        pack.assets["bd.approved"] = { ...known, status: "final" };
      },
      into,
    );
    const plain = await packCheck({ packDir: dir, cwd: ROOT });
    assert.deepEqual(plain.errors, []);

    // Against its own folder, and against the folder of packs it is in.
    for (const since of [join(FIXTURE, "base"), FIXTURE]) {
      const report = await packCheck({ packDir: dir, since, cwd: ROOT });
      assert.equal(report.exitCode, 1);
      assert.equal(report.errors.length, 1, report.errors.join("\n"));
      assert.match(report.errors[0], /bd\.no-status rule=draft-guard .*no status/);
      assert.equal(report.finals.length, 1);
      assert.match(summaryMarkdown(report), /### Newly final \(1\)[^#]*bd\.approved/);
    }
    // Nothing changed: an asset that never had a status is left alone.
    const same = await packCheck({ packDir: "packs/fixture", since: "packs/fixture", cwd: ROOT });
    assert.deepEqual([same.errors, same.finals], [[], []]);
    const unknown = await packCheck({ packDir: dir, since: "no-such-commit", cwd: ROOT });
    assert.match(unknown.errors.join("\n"), /cannot compare .* with no-such-commit/);
  });

  it("reads <pack folder> [--base <folder>] and refuses anything else", () => {
    assert.deepEqual(parseArgs(["pack"]), {
      packDir: "pack",
      baseDir: undefined,
      drafts: false,
      since: undefined,
    });
    const withBase = { packDir: "pack", baseDir: "b", drafts: false, since: undefined };
    assert.deepEqual(parseArgs(["--", "pack", "--base", "b"]), withBase);
    assert.deepEqual(parseArgs(["--base", "b", "pack"]), withBase);
    assert.equal(parseArgs(["pack", "--drafts"])?.drafts, true);
    assert.equal(parseArgs(["pack", "--since", "HEAD~1"])?.since, "HEAD~1");
    assert.equal(parseArgs(["pack", "--since"]), undefined);
    assert.equal(parseArgs([]), undefined);
    assert.equal(parseArgs(["pack", "--base"]), undefined);
    assert.equal(parseArgs(["pack", "other"]), undefined);
    assert.equal(parseArgs(["pack", "--release"]), undefined);
  });

  it("runs as a command: usage error exits 2", () => {
    const run = spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /Usage: pnpm pack:check/);
  });
});
