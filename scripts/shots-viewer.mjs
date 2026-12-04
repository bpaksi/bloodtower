// Visual testing, Phase 3 (#869; apps/bloodtower/plans/visual-testing-design.md). Writes a static
// `BT_SHOTS_DIR/index.html` from `shots.json` (capturePair) and the screen catalog
// (scripts/extract-screens.mjs, also kept as `expected-screens.json`). No server: open the file.
// Each captured moment shows the Story board (1920×1080) beside every iPad (768×1024); each
// declared state no test captured shows as an empty, uncovered row. Filters: chapter, screen,
// coverage. Copy bug stub copies the screen, meta, component, test, PNG paths and mockup.
//
// Usage: BT_SHOTS_DIR=<dir> pnpm shots:view, or --dir <dir>. The output is never committed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractScreens, writeCatalog } from "./extract-screens.mjs";

const NA = "unavailable";
const key = (screen, variant) => `${screen}#${variant}`;

/** "C4" for a `c4.…` key; every other key groups as "shell". */
export const chapterOf = (screen) => {
  const match = /^c(\d+)\./.exec(screen ?? "");
  return match ? `C${match[1]}` : "shell";
};

/** A page of a row as the viewer shows it: its seat label and what its innermost mark says. */
const viewerPage = (seat, page) => ({
  seat,
  screen: page?.screenId ?? null,
  variant: page?.variant ?? null,
  meta: page?.meta ?? null,
  component: page?.source ?? null,
  png: page?.png ?? null,
});

/**
 * The rows of the page: captured moments first, then the declared states never captured. A
 * captured row keeps every page (board and each iPad) with its own screen, meta and component,
 * and `screens` lists every state stamped on any page, for the screen filter.
 */
export function viewerRows(catalog, shots) {
  const declared = new Map(catalog.map((row) => [key(row.screen, row.variant), row]));
  const seen = new Set();
  const rows = shots.map((shot) => {
    const pads = shot.pads ?? [];
    const pages = [
      viewerPage("Board", shot.board),
      ...pads.map((pad, index) =>
        viewerPage(pads.length === 1 ? "iPad" : `iPad ${index + 1}`, pad),
      ),
    ];
    let status = "covered";
    const screens = new Set();
    for (const page of [shot.board, ...pads]) {
      if ((page?.marks ?? []).length === 0) status = "unregistered";
      for (const mark of page?.marks ?? []) {
        screens.add(mark.screen);
        if (declared.has(key(mark.screen, mark.variant))) seen.add(key(mark.screen, mark.variant));
        else status = "unregistered";
      }
    }
    const lead = pages.find((page) => page.screen) ?? pages[0];
    return {
      status,
      chapter: chapterOf(lead.screen),
      screens: [...screens],
      pages,
      pair: `${shot.project ?? "default"}/${shot.pairId}`,
      testName: shot.testName ?? null,
      mockupRef:
        shot.mockupRef ?? [shot.board, ...pads].find((page) => page?.mockupRef)?.mockupRef ?? null,
    };
  });
  for (const [id, row] of declared) {
    if (seen.has(id)) continue;
    rows.push({
      status: "uncovered",
      chapter: chapterOf(row.screen),
      screens: [row.screen],
      pages: [
        {
          seat: row.role === "device" ? "iPad" : "Board",
          screen: row.screen,
          variant: row.variant,
          meta: null,
          component: row.componentFile,
          png: null,
        },
      ],
      pair: null,
      testName: null,
      mockupRef: row.mockupRef,
    });
  }
  return rows;
}

const pageKey = (page) => (page.screen ? key(page.screen, page.variant) : NA);

/** The row's heading: each page's state, board first. */
const rowTitle = (row) => row.pages.map((page) => `${page.seat}: ${pageKey(page)}`).join(" · ");

/**
 * The text Copy bug stub puts on the clipboard: the row's test and mockup, then each page's
 * screen, meta, component and PNG. A field the row does not have is unavailable.
 */
export const bugStub = (row) =>
  [
    `Coverage: ${row.status}`,
    `Test: ${row.testName ?? NA}`,
    `Pair: ${row.pair ?? NA}`,
    `Mockup: ${row.mockupRef ?? NA}`,
    ...row.pages.flatMap((page) => [
      `${page.seat} screen: ${pageKey(page)}`,
      `  Meta: ${page.meta ? JSON.stringify(page.meta) : NA}`,
      `  Component: ${page.component ?? NA}`,
      `  PNG: ${page.png ?? NA}`,
    ]),
  ].join("\n");

const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const mockupHref = (root, ref) => {
  const [path, hash] = ref.split("#");
  return `${pathToFileURL(join(root, path)).href}${hash ? `#${hash}` : ""}`;
};

const picture = (png, seat, width, height) =>
  png
    ? `<a href="${esc(png)}"><img src="${esc(png)}" alt="${seat}" width="${width}" height="${height}" loading="lazy"></a>`
    : `<div class="empty" style="width:${width}px;height:${height}px">${seat}: not captured</div>`;

const options = (name, values) =>
  `<select data-filter="${name}"><option value="">All ${name === "status" ? "coverage" : `${name}s`}</option>${values
    .map((value) => `<option value="${esc(value)}">${esc(value)}</option>`)
    .join("")}</select>`;

/** The board slot, then one slot per iPad; a seat the row has no picture for shows empty. */
const pictures = (row) => {
  const board = row.pages.find((page) => page.seat === "Board");
  const pads = row.pages.filter((page) => page.seat !== "Board");
  return [
    picture(board?.png ?? null, `Board: ${board ? pageKey(board) : NA}`, 480, 270),
    ...(pads.length > 0 ? pads : [{ seat: "iPad", png: null, screen: null }]).map((pad) =>
      picture(pad.png, `${pad.seat}: ${pageKey(pad)}`, 203, 270),
    ),
  ].join("");
};

const rowHtml = (
  row,
  root,
) => `<section class="row ${row.status}" data-chapter="${esc(row.chapter)}" data-screen="${esc(row.screens.join(" "))}" data-status="${row.status}">
<header><b>${esc(rowTitle(row))}</b> <span class="tag">${row.status}</span> <span>${esc(row.pair ?? "")}</span>
${row.mockupRef ? `<a href="${esc(mockupHref(root, row.mockupRef))}">mockup</a>` : ""}
<button type="button" class="copy" data-copy-stub>Copy bug stub</button> <span class="copied" role="status"></span></header>
<p class="test">${esc(row.testName ?? "")}</p>
<div class="pair">${pictures(row)}</div>
<pre class="stub" hidden>${esc(bugStub(row))}</pre></section>`;

const SCRIPT = `
const rows = [...document.querySelectorAll(".row")];
const filters = [...document.querySelectorAll("select")];
const apply = () => {
  for (const row of rows) {
    // A row can carry several screens (board and iPads), space-separated.
    row.hidden = filters.some(
      (f) => f.value !== "" && !(row.dataset[f.dataset.filter] ?? "").split(" ").includes(f.value),
    );
  }
};
for (const f of filters) f.addEventListener("change", apply);
for (const button of document.querySelectorAll("button.copy")) {
  button.addEventListener("click", () => {
    const row = button.closest(".row");
    const stub = row.querySelector(".stub");
    const note = row.querySelector(".copied");
    const failed = (error) => {
      console.error("[shots-viewer] Copy bug stub failed", error);
      stub.hidden = false;
      note.textContent = "Copy failed (shots-viewer-copy): the stub is shown below to copy by hand.";
    };
    if (!navigator.clipboard) return failed(new Error("no clipboard on this page"));
    navigator.clipboard.writeText(stub.textContent).then(() => { note.textContent = "Copied."; }, failed);
  });
}`;

/** The whole page. `root` is the repo, for the mockup links. */
export function renderViewer(rows, { root }) {
  const count = (status) => rows.filter((row) => row.status === status).length;
  const chapters = [...new Set(rows.map((row) => row.chapter))].sort();
  const screens = [...new Set(rows.flatMap((row) => row.screens))].sort();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bloodtower shots</title>
<style>
body{margin:0;padding:16px;background:#14110f;color:#efe4c8;font:14px/1.4 system-ui,sans-serif}
.bar{position:sticky;top:0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;background:#14110f}
.row{margin:12px 0;padding:8px;border:1px solid #4a3f33;border-radius:6px}
.row.uncovered{border-style:dashed;opacity:.85}.row.unregistered{border-color:#d4543a}
.tag{padding:0 6px;border-radius:3px;background:#2c251f}.test{margin:4px 0;color:#b9ab8c}
.pair{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}.pair img{display:block;object-fit:contain;background:#000}
.empty{display:flex;align-items:center;justify-content:center;border:1px dashed #6b5d4b;color:#8f8068}
a{color:#e0b35a}pre{white-space:pre-wrap}
</style></head><body>
<h1>Bloodtower shots</h1>
<div class="bar">${options("chapter", chapters)}${options("screen", screens)}${options("status", ["covered", "uncovered", "unregistered"])}
<span>covered ${count("covered")} · uncovered ${count("uncovered")} · unregistered ${count("unregistered")}</span></div>
${rows.map((row) => rowHtml(row, root)).join("\n")}
<script>${SCRIPT}</script>
</body></html>
`;
}

/** Writes `dir/index.html`. Returns the exit code and the report lines. */
export function runShotsViewer(root, dir) {
  const file = join(dir, "shots.json");
  if (!existsSync(file)) {
    return {
      code: 1,
      lines: [`shots:view: no ${file}. Run the e2e with BT_SHOTS_DIR=${dir} first.`],
    };
  }
  const { screens, errors } = extractScreens(root);
  if (errors.length > 0) {
    return { code: 1, lines: [...errors, "shots:view: the screen catalog has errors."] };
  }
  writeCatalog(join(dir, "expected-screens.json"), screens);
  const shots = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(shots?.rows)) {
    return { code: 1, lines: [`shots:view: ${file} has no rows array; no page was written.`] };
  }
  const rows = viewerRows(screens, shots.rows);
  const out = join(dir, "index.html");
  writeFileSync(out, renderViewer(rows, { root }));
  const captured = rows.filter((row) => row.status !== "uncovered").length;
  return {
    code: 0,
    lines: [`shots:view: wrote ${out} (${captured} captured moments, ${rows.length} rows).`],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const dirAt = args.indexOf("--dir");
  const dir = dirAt >= 0 ? args[dirAt + 1] : process.env.BT_SHOTS_DIR;
  if (!dir) {
    console.error("shots:view: set BT_SHOTS_DIR or pass --dir <folder> (the e2e capture folder).");
    process.exit(1);
  }
  const { code, lines } = runShotsViewer(root, resolve(dir));
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exit(code);
}
