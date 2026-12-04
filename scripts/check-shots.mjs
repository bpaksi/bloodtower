// Visual testing, Phase 2 (#868; apps/bloodtower/plans/visual-testing-design.md). Compares what
// an e2e capture run rendered (`BT_SHOTS_DIR/shots.json`, written by capturePair) with what the
// components declare (the catalog from scripts/extract-screens.mjs), and keeps a copy of that
// catalog as `BT_SHOTS_DIR/expected-screens.json` for the viewer.
//
//   covered       declared in code and captured (any mark on any page of a pair counts)
//   uncovered     declared in code, never captured: reported; fails only with --strict-uncovered
//   unregistered  captured, not declared (or a page with no mark at all): fails
//   stale         a test expected a state the code no longer declares: fails
//
// Usage: BT_SHOTS_DIR=<dir> pnpm check:shots [--strict-uncovered], or --dir <dir>. Not part of
// pnpm check:repo: that gate has no screenshots.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractScreens, writeCatalog } from "./extract-screens.mjs";

const key = (screen, variant) => `${screen}#${variant}`;

/** The pair's label in reports: `{project}/{pairId}`. */
const pairLabel = (row) => `${row.project ?? "default"}/${row.pairId}`;

/** Sorts the catalog's states and the captured ones into the four results. */
export function diffShots(catalog, rows) {
  const declared = new Map(catalog.map((row) => [key(row.screen, row.variant), row]));
  const seen = new Map();
  const unregistered = new Map();
  const stale = new Map();
  const add = (map, screen, variant, label) => {
    const id = key(screen, variant);
    const entry = map.get(id) ?? { screen, variant, pairs: [] };
    if (!entry.pairs.includes(label)) entry.pairs.push(label);
    map.set(id, entry);
  };
  for (const row of rows) {
    const label = pairLabel(row);
    const pages = [["board", row.board], ...(row.pads ?? []).map((pad) => ["device", pad])];
    for (const [seat, page] of pages) {
      const marks = page?.marks ?? [];
      if (marks.length === 0) add(unregistered, null, null, `${label} (${seat})`);
      for (const mark of marks) {
        const id = key(mark.screen, mark.variant);
        if (declared.has(id)) add(seen, mark.screen, mark.variant, label);
        else add(unregistered, mark.screen, mark.variant, label);
      }
    }
    for (const want of row.expected ?? []) {
      if (!declared.has(key(want.screen, want.variant))) {
        add(stale, want.screen, want.variant, label);
      }
    }
  }
  const covered = [];
  const uncovered = [];
  for (const [id, row] of declared) {
    const hit = seen.get(id);
    if (hit) covered.push(hit);
    else uncovered.push({ screen: row.screen, variant: row.variant });
  }
  return {
    covered,
    uncovered,
    unregistered: [...unregistered.values()],
    stale: [...stale.values()],
  };
}

const show = (entry) =>
  entry.screen === null ? "(no screen mark on the page)" : key(entry.screen, entry.variant);

/** Runs the check for one shots folder. Returns the exit code and the report lines. */
export function runCheckShots(root, dir, { strictUncovered = false } = {}) {
  const lines = [];
  const file = join(dir, "shots.json");
  if (!existsSync(file)) {
    lines.push(
      `check:shots: no ${file}. Run the e2e with BT_SHOTS_DIR=${dir} first; capturePair writes it.`,
    );
    return { code: 1, lines };
  }
  const { screens, errors } = extractScreens(root);
  if (errors.length > 0) {
    lines.push(...errors, "check:shots: the screen catalog has errors; fix them first.");
    return { code: 1, lines };
  }
  writeCatalog(join(dir, "expected-screens.json"), screens);
  const shots = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(shots.rows)) {
    lines.push(`check:shots: ${file} has no rows array.`);
    return { code: 1, lines };
  }
  const result = diffShots(screens, shots.rows);
  lines.push(
    `check:shots: covered ${result.covered.length} · uncovered ${result.uncovered.length} · unregistered ${result.unregistered.length} · stale ${result.stale.length} (${shots.rows.length} captured moments)`,
  );
  for (const entry of result.unregistered) {
    lines.push(`  unregistered ${show(entry)}: ${entry.pairs.join(", ")}`);
  }
  for (const entry of result.stale) {
    lines.push(`  stale ${show(entry)}: expected by ${entry.pairs.join(", ")}`);
  }
  for (const entry of result.uncovered) lines.push(`  uncovered ${show(entry)}`);
  const failed =
    result.unregistered.length > 0 ||
    result.stale.length > 0 ||
    (strictUncovered && result.uncovered.length > 0);
  if (failed) {
    lines.push(
      "check:shots: failed. Declare the state in its component's tuple, or fix the test's expectation.",
    );
  }
  return { code: failed ? 1 : 0, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const dirAt = args.indexOf("--dir");
  const dir = dirAt >= 0 ? args[dirAt + 1] : process.env.BT_SHOTS_DIR;
  if (!dir) {
    console.error("check:shots: set BT_SHOTS_DIR or pass --dir <folder> (the e2e capture folder).");
    process.exit(1);
  }
  const { code, lines } = runCheckShots(root, resolve(dir), {
    strictUncovered: args.includes("--strict-uncovered"),
  });
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exit(code);
}
