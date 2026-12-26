import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

/**
 * `pnpm beat shots` (#1315): pictures of one beat, by the real player. Here because it needs a
 * browser, which only this suite's CI image has. It uses nothing of the running game.
 */

const REPO = resolve(import.meta.dirname, "../../../../..");
const run = promisify(execFile);

type Shot = {
  atMs: number;
  file: string;
  pictures: { clip: string; opacity: number; images: string[] }[];
  caption?: string;
  speaker?: { character: string; mouthFrame: number; lipsync: string };
};
type Report = { shots: Shot[]; tower: { clip: string; cue: string }[]; problems: object[] };

let root: string;
test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "beat-shots-spec-"));
  cpSync(join(REPO, "packs/fixture"), root, { recursive: true });
});
test.afterEach(() => rmSync(root, { recursive: true, force: true }));

/** How far each image of a picture is moved, in percent of its width. */
const moved = (shot: Shot | undefined, clip: string) =>
  shot?.pictures
    .find((one) => one.clip === clip)
    ?.images.map((transform) => Number(/translate3d\((-?[\d.]+)%/.exec(transform)?.[1])) ?? [];

const beat = (...args: string[]) =>
  run(process.execPath, [join(REPO, "scripts/beat.mjs"), "shots", "story", ...args], {
    cwd: root,
    env: { ...process.env, INIT_CWD: root },
  });

test("shows a beat's crossfade, caption, mouth and both ends of a movement (#1315)", async () => {
  test.setTimeout(120_000);
  const file = join(root, "story", "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  pack.assets["cue.crossroads"] = {
    type: "atomic",
    kind: "tower_cue",
    tower: { kind: "sound", sound: 74 },
  };
  pack.assets["tl.crossroads"].clips.push({
    id: "wolves",
    track: "tower",
    ref: "cue.crossroads",
    startMs: 2500,
    durationMs: 1000,
  });
  writeFileSync(file, JSON.stringify(pack));
  // The voice takes in the fixture have no lip-sync timing; this one gets some.
  writeFileSync(
    join(root, "story", "assets", "chapter-card.01~vo-01.line.json"),
    JSON.stringify({
      lineId: "chapter-card.01~vo-01",
      text: "Hear the herald.",
      audio: "chapter-card.01~vo-01.m4a",
      cues: [
        { time: 0, shape: "REST" },
        { time: 0.5, shape: "AH" },
        { time: 1.9, shape: "REST" },
      ],
      words: [],
      captionTiming: "whisper",
    }),
  );

  const { stdout } = await beat("crossroads", "--base", "base", "--out", "shots");
  const out = join(root, "shots");
  const report = JSON.parse(readFileSync(join(out, "shots.json"), "utf8")) as Report;
  expect(report.problems).toEqual([]);
  expect(stdout).toContain("after 8 s it holds");
  // Start, middle and end of each picture and each transition.
  expect(report.shots.map((shot) => shot.atMs)).toEqual([
    0, 250, 499, 2000, 3000, 3500, 3999, 5500, 7999,
  ]);
  const at = (ms: number) => report.shots.find((shot) => shot.atMs === ms);

  // Halfway through the crossfade both pictures are on show.
  expect(at(3500)?.pictures.map((one) => one.clip)).toEqual(["road", "post"]);
  expect(at(3500)?.pictures[1]?.opacity).toBeCloseTo(0.5, 1);
  expect(at(2000)?.pictures.map((one) => one.clip)).toEqual(["road"]);

  expect(at(2000)?.caption).toBe("Hear the herald in Greyford. Then open the forest road.");
  expect(at(5500)?.caption).toBe("The signpost points three ways.");

  // Wide open while the line is said, and shut after it.
  expect(at(2000)?.speaker).toMatchObject({ character: "warden", lipsync: "timed" });
  expect(at(2000)?.speaker?.mouthFrame).toBeGreaterThan(0);
  expect(at(7999)?.speaker?.mouthFrame).toBe(0);

  // The movement: each image goes its own way, and the front one the furthest.
  const start = moved(at(3500), "post");
  const end = moved(at(7999), "post");
  expect(start).toHaveLength(3);
  const travel = start.map((from, index) => Math.abs(from - (end[index] ?? Number.NaN)));
  expect(travel[2]).toBeGreaterThan(5 * (travel[0] ?? Number.NaN));

  // Every picture is there, at the asked size, and no two of the crossfade are alike.
  const png = (name: string) => readFileSync(join(out, name));
  for (const shot of report.shots) {
    expect([png(shot.file).readUInt32BE(16), png(shot.file).readUInt32BE(20)]).toEqual([1280, 720]);
  }
  const fade = [3000, 3500, 3999].map((ms) => png(at(ms)?.file ?? "").toString("base64"));
  expect(new Set(fade).size).toBe(3);
  expect(png("sheet.png").readUInt32BE(16)).toBe(1500);

  // The Tower clip is told, and that is all.
  expect(report.tower).toMatchObject([{ clip: "wolves", cue: "cue.crossroads" }]);
  expect(stdout).toContain("not sent to the Tower: wolves at 2.5 s for 1 s, Tower sound 74");
});

test("names each effect, and says why one was not drawn (#1328)", async () => {
  test.setTimeout(120_000);
  rmSync(join(root, "base", "assets", "mask.shell-window.webp"));
  const { stdout } = await run(
    process.execPath,
    [join(REPO, "scripts/beat.mjs"), "shots", "base", "beat.landing", "--at", "1s", "--out", "out"],
    { cwd: root, env: { ...process.env, INIT_CWD: root } },
  );
  expect(stdout).toMatch(/effects: .*lantern-1 \(light\).*far-mist \(mist\)/);
  expect(stdout).toMatch(/NOT DRAWN: window \(light\), .*mask\.shell-window has no picture yet/);
  expect(stdout).toMatch(/NOT DRAWN: figure, /);
});

test("says why a beat cannot be shown, and leaves other files alone (#1315)", async () => {
  test.setTimeout(60_000);
  await expect(beat("egans-end-first", "--base", "base")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringMatching(/^PS-BEAT-5: .* is not a timeline yet/),
  });
  await expect(beat("crossroads", "--base", "base", "--at", "9s")).rejects.toMatchObject({
    stderr: expect.stringMatching(/^PS-BEAT-5: .* 8 s long/),
  });
  await expect(beat("crossroads", "--base", "base", "--out", "story")).rejects.toMatchObject({
    stderr: expect.stringMatching(/^PS-BEAT-5: .* holds other files/),
  });
});
