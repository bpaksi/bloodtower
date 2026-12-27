// `pnpm beat shots` (#1315): pictures of one beat at chosen moments, and one sheet of them.
//
// The pack is compiled into a throwaway folder, as the game would load it, and drawn by the real
// <TimelinePlayer /> in a local headless browser. The player stands still at each moment, so nothing
// plays: a Tower clip is only listed. The page can reach nothing but its own server on this machine.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compilePack } from "../packages/pack-core/src/compiler/index.ts";
import { clipWindow } from "../packages/pack-core/src/index.ts";
import {
  BEAT_USAGE,
  beatArgs,
  endingWords,
  errorText,
  lineTimingFile,
  loadStudioPack,
  parseMs,
  readLineJson,
  reportBeat,
  STUDIO_CODE,
  StudioError,
  timelineId,
} from "../packages/pack-core/src/studio/index.ts";

const ROOT = resolve(import.meta.dirname, "..");
const PLAYER = join(ROOT, "packages", "stage-player");
const E2E = join(ROOT, "apps", "bloodtower", "src", "e2e");
const INSTALL = "pnpm --dir apps/bloodtower/src/e2e exec playwright install chromium";
const SHOT_FILE = /^\d{2,}-\d+(?:\.\d+)?s\.png$/;
const LONGEST_WAIT_MS = 30_000;
const BAT_TYPES = { ".json": "application/json", ".webp": "image/webp", ".png": "image/png" };

const refuse = (message) => new StudioError(STUDIO_CODE.shots, message);
const usage = (message) => new StudioError(STUDIO_CODE.usage, `${message}\n${BEAT_USAGE}`);

/** The start, middle and end of each picture and of each transition, in order. */
export function defaultMoments(timeline) {
  const moments = new Set();
  const span = (from, to) => {
    // The last moment is still this picture's own: at `to` the next one has already taken over.
    const last = Math.max(from, to - 1);
    for (const ms of [from, Math.round((from + last) / 2), last]) moments.add(ms);
  };
  for (const clip of timeline.clips) {
    if (clip.track !== "picture") continue;
    const window = clipWindow(timeline, clip);
    if (window === undefined) continue;
    span(window.startMs, window.endMs);
    if (clip.in !== undefined && clip.in.kind !== "cut") {
      span(window.startMs, Math.min(window.startMs + clip.in.durationMs, window.endMs));
    }
  }
  return [...moments].sort((a, b) => a - b);
}

/** The one timeline a beat plays. A chain has no clock, so it has no moments to stand at. */
function timelineOf(pack, beat) {
  try {
    return timelineId(pack, beat);
  } catch (error) {
    throw error instanceof StudioError && error.code === STUDIO_CODE.badAdd
      ? refuse(error.message)
      : error;
  }
}

/** An effect that shows only now and then, so a shot may have it on and nothing to see. */
const CROSSES = new Set(["figure", "bats"]);

/** Where the page fetches a compiled asset's file, as its `resolveUrl` says it. */
const urlIn = (assets) => (id) =>
  assets[id]?.file === undefined
    ? undefined
    : `/${assets[id].file.split("/").map(encodeURIComponent).join("/")}`;

/**
 * What the player told about one effect: no bats, a mask or a fire that did not load, or more effects
 * than the graphics card can draw.
 */
const toldOf = (clip, problems, urlOf) =>
  problems.find(
    ({ message }) =>
      (clip.kind === "bats" && /\bbats\b/.test(message)) ||
      [clip.mask, clip.art].some((id) => id && message.includes(`\`${urlOf(id)}\``)) ||
      (message.includes("more masked effects") && message.includes(` ${clip.id}\``)),
  )?.message;

/**
 * Every effect that is on at a moment, and whether it was drawn. `timeline` is the pack's own, and
 * `played` the compiled one, which leaves out an effect whose mask has no picture. `pictures` is what
 * the page says is on show, and `problems` what the player told. One that is not drawn always says why.
 */
export function effectsAt(
  timeline,
  played,
  atMs,
  pictures,
  problems = [],
  urlOf = () => undefined,
) {
  const kept = new Set(played.clips.map((clip) => clip.id));
  // At its last moment the beat holds, and the effects that ran to the end stay on.
  const over = (endMs) => atMs >= endMs && !(atMs === timeline.durationMs && endMs === atMs);
  return timeline.clips.flatMap((clip) => {
    if (clip.track !== "visual") return [];
    const window = clipWindow(timeline, clip);
    if (window === undefined || atMs < window.startMs || over(window.endMs)) return [];
    const shown = pictures.find((one) => one.clip === clip.picture);
    const why = !kept.has(clip.id)
      ? `the game leaves it out, since ${clip.mask === undefined ? "the compiler did" : `its mask ${clip.mask} has no picture yet`}`
      : clip.strength === 0
        ? "its strength is 0"
        : shown === undefined
          ? `its picture ${clip.picture} is not on show`
          : shown.living !== true
            ? "the picture was drawn without its effects"
            : toldOf(clip, problems, urlOf);
    return [
      {
        clip: clip.id,
        kind: clip.kind,
        drawn: why === undefined,
        ...(why === undefined ? {} : { why }),
        ...(CROSSES.has(clip.kind) ? { crosses: true } : {}),
      },
    ];
  });
}

/** A shot's effects in a few words, or nothing when it has none. */
export function effectWords(effects) {
  const name = ({ clip, kind }) => (clip === kind ? kind : `${clip} (${kind})`);
  const drawn = effects.filter((one) => one.drawn);
  return [
    ...(drawn.length === 0
      ? []
      : [
          `effects: ${drawn.map((one) => `${name(one)}${one.crosses ? " now and then" : ""}`).join(", ")}`,
        ]),
    ...effects.filter((one) => !one.drawn).map((one) => `NOT DRAWN: ${name(one)}, ${one.why}`),
  ].join("  ");
}

/** What stands above the sheet. */
export const sheetTitle = (beat, id, { durationMs, ending }) =>
  `${beat} (${id}, ${durationMs / 1000} s, then it ${endingWords(ending)})`;

/** Where a compiled media file came from: `media/<pack>/<file>`. */
function sourceOf(pack, file) {
  const [, owner, ...rest] = file.split("/");
  return join(pack.dirs[owner], ...rest);
}

/** The lip-sync timing that sits beside each voice take in its pack. A compiled pack has none. */
async function timingsOf(pack, assets) {
  const timings = {};
  for (const asset of Object.values(assets)) {
    if (asset.type !== "atomic" || asset.kind !== "voice" || asset.file === undefined) continue;
    const line = await readLineJson(lineTimingFile(sourceOf(pack, asset.file)));
    if (line !== undefined && line.cues.length > 0) timings[asset.file] = { cues: line.cues };
  }
  return timings;
}

/** A folder for the pictures: a new one, or one that holds nothing but an earlier run's. */
async function outFolder(out) {
  if (out === undefined) return mkdtemp(join(tmpdir(), "beat-shots-"));
  await mkdir(out, { recursive: true });
  const names = await readdir(out);
  const other = names.filter(
    (name) => !SHOT_FILE.test(name) && name !== "sheet.png" && name !== "shots.json",
  );
  if (other.length > 0 || (names.length > 0 && !names.includes("shots.json"))) {
    throw refuse(
      `${out} holds other files (${(other[0] ?? names[0]) || ""}). Name an empty folder.`,
    );
  }
  await Promise.all(names.map((name) => rm(join(out, name))));
  return out;
}

async function openBrowser() {
  // The Playwright the e2e suite pins. Nothing is added to the repo for this command.
  const { chromium } = createRequire(join(E2E, "package.json"))("@playwright/test");
  try {
    return await chromium.launch();
  } catch (error) {
    const text = errorText(error);
    if (!/executable doesn't exist/i.test(text)) throw error;
    throw refuse(`the test browser is not installed. Run: ${INSTALL}`);
  }
}

/** A Vite server on this machine only, for the page and the compiled pack's media. */
async function openServer(packDir, cacheDir, beat) {
  // Vite is Vitest's own. Its package names a CommonJS file first, which has no server.
  const vitest = createRequire(join(PLAYER, "package.json")).resolve("vitest/node");
  const { createViteServer } = await import(pathToFileURL(vitest.replace(/\.cjs$/, ".js")).href);
  const server = await createViteServer({
    root: PLAYER,
    configFile: false,
    cacheDir,
    publicDir: packDir,
    logLevel: "error",
    optimizeDeps: { entries: ["shots/index.html"] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    plugins: [
      {
        name: "beat",
        configureServer(vite) {
          // Serve the base pack's bats config and sprite sheets for packs without their own.
          vite.middlewares.use("/bats", (request, response, next) => {
            const name = new URL(request.url, "http://127.0.0.1").pathname.slice(1);
            if (!/^[\w-]+\.(?:json|webp|png)$/.test(name)) return next();
            readFile(join(ROOT, "packs", "fixture", "base", "assets", "bats", name)).then(
              (file) => {
                response.setHeader("content-type", BAT_TYPES[extname(name)]);
                response.end(file);
              },
              next,
            );
          });
          vite.middlewares.use("/beat.json", (_request, response) => {
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify(beat));
          });
        },
      },
    ],
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }
  const { port } = server.httpServer.address();
  return { server, origin: `http://127.0.0.1:${port}` };
}

const html = (text) => text.replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);

/** One picture of every shot in order, each with its time and its caption. */
async function drawSheet(context, folder, title, shots) {
  const tiles = await Promise.all(
    shots.map(async (shot) => {
      const image = (await readFile(join(folder, shot.file))).toString("base64");
      const about = [`${shot.atMs / 1000} s`, ...shot.pictures.map((one) => one.clip)].join("  ");
      const effects = effectWords(shot.effects);
      return `<figure><img src="data:image/png;base64,${image}"><figcaption>${html(effects === "" ? about : `${about}\n${effects}`)}</figcaption></figure>`;
    }),
  );
  const page = await context.newPage();
  await page.setViewportSize({ width: 1500, height: 100 });
  await page.setContent(`<!doctype html><style>
    body { margin: 0; padding: 20px; background: #16130f; color: #eadfc9; font: 16px sans-serif; }
    h1 { margin: 0 0 14px; font-size: 20px; }
    main { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    figure { margin: 0; } img { display: block; width: 100%; } figcaption { padding: 6px 0; white-space: pre-wrap; }
    </style><h1>${html(title)}</h1><main>${tiles.join("")}</main>`);
  await page.screenshot({ path: join(folder, "sheet.png"), fullPage: true });
  await page.close();
}

/**
 * Take the pictures. `pack` is an open Studio pack; `moments` are in ms, or the default ones.
 * Returns the report that is also written to `shots.json`.
 */
export async function takeShots(pack, beat, { moments, out, size }) {
  const ref = timelineOf(pack, beat);
  const { durationMs } = pack.merged.assets[ref];
  const late = moments?.find((ms) => ms > durationMs);
  if (late !== undefined) {
    throw refuse(
      `${beat} is ${durationMs / 1000} s long, so it has no moment at ${late / 1000} s.`,
    );
  }
  const work = await mkdtemp(join(tmpdir(), "beat-shots-work-"));
  const closing = [() => rm(work, { recursive: true, force: true })];
  try {
    const compiled = await compilePack({
      sourceDir: pack.dir,
      baseDir: pack.source.kind === "story" ? pack.dirs[pack.source.extends] : undefined,
      outDir: join(work, "pack"),
      mode: "dev",
    });
    if (!compiled.ok) {
      const lines = compiled.errors.map((item) => `  ${item.path}  ${item.message}`);
      throw refuse(`the pack does not compile, so it cannot be played:\n${lines.join("\n")}`);
    }
    const manifest = JSON.parse(await readFile(join(compiled.outPath, "manifest.json"), "utf8"));
    const timeline = manifest.assets[ref];
    const { server, origin } = await openServer(compiled.outPath, join(work, "vite"), {
      timeline,
      assets: manifest.assets,
      characters: manifest.characters,
      timings: await timingsOf(pack, manifest.assets),
    });
    closing.unshift(() => server.close());
    const browser = await openBrowser();
    closing.unshift(() => browser.close());

    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
    await context.route(
      (url) => url.origin !== origin && !["data:", "blob:"].includes(url.protocol),
      (route) => route.abort(),
    );
    const page = await context.newPage();
    const failures = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await page.goto(`${origin}/shots/index.html`);
    try {
      await page.waitForFunction(() => window.standAt !== undefined, undefined, {
        timeout: LONGEST_WAIT_MS,
      });
    } catch (error) {
      throw refuse(`the page did not open: ${failures.join("; ") || errorText(error)}`);
    }

    const folder = await outFolder(out);
    const shots = [];
    for (const [index, atMs] of (moments ?? defaultMoments(timeline)).entries()) {
      const shown = await page.evaluate((ms) => window.standAt(ms), atMs);
      const file = `${String(index + 1).padStart(2, "0")}-${atMs / 1000}s.png`;
      await page.screenshot({ path: join(folder, file) });
      shots.push({ atMs, file, ...shown });
    }
    const problems = [
      ...(await page.evaluate(() => window.problems)),
      ...failures.map((message) => ({ code: "PAGE", message })),
    ];
    for (const shot of shots) {
      shot.effects = effectsAt(
        pack.merged.assets[ref],
        timeline,
        shot.atMs,
        shot.pictures,
        problems,
        urlIn(manifest.assets),
      );
    }
    await drawSheet(context, folder, sheetTitle(beat, ref, timeline), shots);
    const { parts } = await reportBeat(pack, ref);
    const tower = parts[0].clips
      .filter((clip) => clip.track === "tower")
      .map(({ id, startMs, endMs, what, pieces }) => ({
        clip: id,
        atMs: startMs,
        durationMs: endMs - startMs,
        cue: pieces[0]?.id,
        what,
      }));
    const ending = timeline.ending ?? { kind: "hold" };
    const report = {
      beat,
      timeline: ref,
      durationMs,
      ending,
      size,
      shots,
      tower,
      problems,
    };
    await writeFile(join(folder, "shots.json"), `${JSON.stringify(report, null, 2)}\n`);
    return { folder, ...report };
  } finally {
    for (const close of closing) await close();
  }
}

async function run(argv, io) {
  const args = beatArgs(argv, ["--base", "--at", "--out", "--size"], ["--json"]);
  const [dir, beat, extra] = args.positional;
  if (dir === undefined || beat === undefined) throw usage("a pack folder and a beat are needed.");
  if (extra !== undefined) throw usage(`"${extra}" is one too many.`);
  const sizeText = args.value("--size") ?? "1280x720";
  const [, width, height] = /^(\d{2,4})x(\d{2,4})$/.exec(sizeText) ?? [];
  if (width === undefined) throw usage(`--size is such as 1280x720, not "${sizeText}".`);
  const at = args.value("--at");
  const base = args.value("--base");
  const out = args.value("--out");
  const pack = await loadStudioPack(resolve(io.cwd, dir), {
    baseDir: base === undefined ? undefined : resolve(io.cwd, base),
  });
  const report = await takeShots(pack, beat, {
    moments: at
      ?.split(",")
      .map((text) => parseMs(text, "--at"))
      .sort((a, b) => a - b)
      .filter((ms, index, all) => ms !== all[index - 1]),
    out: out === undefined ? undefined : resolve(io.cwd, out),
    size: { width: Number(width), height: Number(height) },
  });
  // A picture that did not load is not a picture of the beat.
  const failed = report.problems.some((one) => ["STAGE_PICTURE", "PAGE"].includes(one.code));
  if (args.has("--json")) {
    io.out(`${JSON.stringify(report, null, 2)}\n`);
    return failed ? 1 : 0;
  }
  for (const shot of report.shots) {
    const shown = shot.pictures.map((one) => `${one.clip} ${Math.round(one.opacity * 100)}%`);
    const caption = shot.caption === undefined ? [] : [JSON.stringify(shot.caption)];
    const effects = effectWords(shot.effects);
    io.out(
      `${shot.file}  ${[...shown, ...caption, ...(effects === "" ? [] : [effects])].join("  ")}\n`,
    );
  }
  for (const one of report.tower) {
    io.out(
      `not sent to the Tower: ${one.clip} at ${one.atMs / 1000} s for ${one.durationMs / 1000} s, ${one.what ?? one.cue}\n`,
    );
  }
  io.out(`after ${report.durationMs / 1000} s it ${endingWords(report.ending)}\n`);
  for (const one of report.problems) io.out(`problem  ${one.code}: ${one.message}\n`);
  io.out(`${report.shots.length} pictures and sheet.png in ${report.folder}\n`);
  return failed ? 1 : 0;
}

/** The command. Returns the exit code: 1 for a problem, 2 for a usage error. */
export async function runShots(argv, io) {
  try {
    return await run(argv, io);
  } catch (error) {
    if (!(error instanceof StudioError)) {
      io.err(`beat: ${errorText(error)}\n`);
      return 1;
    }
    io.err(`${error.code}: ${error.message}\n`);
    return error.code === STUDIO_CODE.usage ? 2 : 1;
  }
}
