import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, type Page, test } from "@playwright/test";
import { closeAll, startGame, WAIT_MS } from "./support/battle.ts";
import { actOn, deviceMain } from "./support/device.ts";
import { editedPacks } from "./support/packs.ts";

/**
 * Living beats (#1321 to #1325, #1344) in a real browser. The pictures are taken by `pnpm beat
 * shots`, which stands the game's own player still at a moment; the test browser has no graphics
 * card, so it draws them in software. Then one beat goes on into the next in a real game.
 */

const REPO = resolve(import.meta.dirname, "../../../../..");
const run = promisify(execFile);
const WIDTH = 1280;
const HEIGHT = 720;

type Report = {
  shots: { atMs: number; file: string }[];
  problems: { code: string; message: string }[];
};
/** Colours of a picture, 4 bytes a pixel. */
type Pixels = Uint8Array;
type Color = [r: number, g: number, b: number];
type Box = [x: number, y: number, width: number, height: number, color: string];

let root: string;
test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "living-beats-spec-"));
});
test.afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Writes a painting of plain boxes, each a share of its size, on `fill` or on nothing. */
const paint = async (page: Page, file: string, fill: string | null, boxes: readonly Box[]) => {
  const url = await page.evaluate(
    ({ fill, boxes, width, height }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const pen = canvas.getContext("2d");
      if (!pen) throw new Error("No 2d canvas.");
      if (fill) {
        pen.fillStyle = fill;
        pen.fillRect(0, 0, width, height);
      }
      for (const [x, y, w, h, color] of boxes) {
        pen.fillStyle = color;
        pen.fillRect(x * width, y * height, w * width, h * height);
      }
      return canvas.toDataURL("image/png");
    },
    { fill, boxes: [...boxes], width: WIDTH, height: HEIGHT },
  );
  writeFileSync(file, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
};

const pixelsOf = async (page: Page, file: string): Promise<Pixels> => {
  const text = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), {
      width: image.naturalWidth,
      height: image.naturalHeight,
    });
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("No 2d canvas.");
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let out = "";
    for (let at = 0; at < data.length; at += 8192) {
      out += String.fromCharCode(...data.subarray(at, at + 8192));
    }
    return btoa(out);
  }, readFileSync(file).toString("base64"));
  return new Uint8Array(Buffer.from(text, "base64"));
};

const shots = async (pack: string, beat: string, at: string, name = beat) => {
  const out = join(root, `out-${name}`);
  await run(
    process.execPath,
    [join(REPO, "scripts/beat.mjs"), "shots", pack, beat, "--at", at, "--out", out],
    { cwd: root, env: { ...process.env, INIT_CWD: root } },
  );
  const report = JSON.parse(readFileSync(join(out, "shots.json"), "utf8")) as Report;
  return {
    problems: report.problems,
    files: report.shots.map((shot) => join(out, shot.file)),
  };
};

/** The greatest difference of one colour, over the pixels `where` picks. */
const difference = (one: Pixels, two: Pixels, where: (x: number, y: number) => boolean) => {
  let most = 0;
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      if (!where((x + 0.5) / WIDTH, (y + 0.5) / HEIGHT)) continue;
      const at = (y * WIDTH + x) * 4;
      for (let part = 0; part < 3; part += 1) {
        most = Math.max(most, Math.abs((one[at + part] ?? 0) - (two[at + part] ?? 0)));
      }
    }
  }
  return most;
};

/** The middle, across, of the pixels of one plain colour. */
const middleOf = (pixels: Pixels, is: (r: number, g: number, b: number) => boolean) => {
  let sum = 0;
  let count = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    if (!is(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0)) continue;
    sum += (at / 4) % WIDTH;
    count += 1;
  }
  expect(count).toBeGreaterThan(50);
  return sum / count;
};

const countOf = (pixels: Pixels, is: (r: number, g: number, b: number) => boolean): number => {
  let count = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    if (is(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0)) count += 1;
  }
  return count;
};

/** A recording of nothing: 8,000 numbers a second, one byte each. */
const silence = (ms: number): Buffer => {
  const length = ms * 8;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8_000, 24);
  head.writeUInt32LE(8_000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write("data", 36);
  head.writeUInt32LE(length, 40);
  return Buffer.concat([head, Buffer.alloc(length, 128)]);
};

const NOBODY = { type: "pool", refs: [] };

const image = (file: string, more: object = {}) => ({
  type: "atomic",
  kind: "image",
  file: `art/${file}.png`,
  status: "draft",
  ...more,
});

test("a living picture: the campfire, a rooted foot, and effects inside their masks (#1321 to #1323)", {
  tag: "@desktop-only",
}, async ({ page }) => {
  test.setTimeout(240_000);
  const pack = join(root, "pack");
  mkdirSync(join(pack, "art"), { recursive: true });
  const art = (name: string) => join(pack, "art", `${name}.png`);
  await paint(page, art("sky"), "#101820", []);
  // The foot of the green post stands between two red marks, whose middle is the same spot of ground.
  const FOOT = 0.8;
  await paint(page, art("road"), null, [
    [0, 0.5, 1, 0.5, "#303030"],
    [0.46, FOOT - 0.006, 0.02, 0.012, "#ff0000"],
    [0.52, FOOT - 0.006, 0.02, 0.012, "#ff0000"],
  ]);
  await paint(page, art("post"), null, [[0.49, 0.6, 0.02, FOOT - 0.6, "#00ff00"]]);
  // Bars of many colours, so a ripple or a shape is seen wherever it falls.
  const bars: Box[] = Array.from({ length: 40 }, (_, at) => [
    at / 40,
    0,
    1 / 80,
    1,
    at % 2 ? "#b0a080" : "#6080b0",
  ]);
  await paint(page, art("lake"), "#404850", bars);
  const WATER = [0.1, 0.55, 0.3, 0.35] as const;
  const GLASS = [0.6, 0.2, 0.2, 0.4] as const;
  await paint(page, art("lake-water"), "#000000", [[...WATER, "#ffffff"]]);
  await paint(page, art("lake-glass"), "#000000", [[...GLASS, "#ffffff"]]);

  // A blue person stands in front of a warm fire. Nothing else here is more blue than red.
  const PERSON = [0.47, 0.4, 0.06, 0.4] as const;
  const FIRE = { x: 0.35, y: 0.25, width: 0.3, height: 0.6 };
  const flames: Box[] = Array.from({ length: 12 }, (_, at) => [
    FIRE.x + (at * FIRE.width) / 12,
    FIRE.y + (at % 3) * 0.08,
    FIRE.width / 24,
    FIRE.height,
    at % 2 ? "#ffb040" : "#e06010",
  ]);
  await paint(page, art("camp"), "#806040", [...flames, [...PERSON, "#0000ff"]]);
  await paint(page, art("camp-fire"), "#ffffff", [[...PERSON, "#000000"]]);
  await paint(
    page,
    art("flames"),
    "#000000",
    Array.from({ length: 10 }, (_, at) => [at / 10, (at % 3) * 0.1, 0.06, 0.9, "#ffb040"]),
  );

  const picture = { id: "p", track: "picture", startMs: 0, durationMs: 10_000 };
  const stack = {
    stack: [
      { name: "Sky", file: "art/sky.png", travel: 0.02 },
      { name: "Road", file: "art/road.png", ground: { top: 0.5, far: 0.04, near: 0.26 } },
      { name: "Post", file: "art/post.png", foot: FOOT },
    ],
  };
  const beat = (ref: string, clips: object[]) => ({
    type: "timeline",
    durationMs: 10_000,
    clips: [{ ...picture, ref }, ...clips],
    ending: { kind: "hold" },
  });
  // Somebody whose fourth mouth is pink, on the ground of the road and on the lake.
  await paint(page, art("mouths"), "#ffff00", [[3 / 8, 0, 1 / 8, 1, "#ff00ff"]]);
  const wav = silence(4_000);
  writeFileSync(join(pack, "art/line.wav"), wav);
  writeFileSync(
    join(pack, "art/line.json"),
    JSON.stringify({
      sha256: createHash("sha256").update(wav).digest("hex"),
      seconds: 4,
      shapes: [{ shape: "D", start: 0, end: 4 }],
    }),
  );
  const says = [
    { id: "d", track: "dialogue", caption: "words", voice: "line", startMs: 0, durationMs: 4_000 },
    { id: "m", track: "mouth", follows: "d", character: "ana" },
  ];
  const onLake = { x: 0.8, y: 0.8, width: 0.12, tilt: 20, chin: 0.84, mouths: "mouths" };
  const effects = (strength: number) =>
    beat("lake", [
      {
        id: "w",
        track: "visual",
        kind: "water",
        picture: "p",
        mask: "lake.water",
        strength,
      },
      {
        id: "f",
        track: "visual",
        row: 1,
        kind: "figure",
        picture: "p",
        mask: "lake.glass",
        place: { x: GLASS[0], y: GLASS[1], width: GLASS[2], height: GLASS[3] },
        atMs: 0,
        strength,
      },
    ]);
  const fire = (more: object) =>
    beat("camp", [
      {
        id: "f",
        track: "visual",
        kind: "fire",
        picture: "p",
        mask: "camp.fire",
        place: FIRE,
        ...more,
      },
    ]);
  writeFileSync(
    join(pack, "pack.json"),
    JSON.stringify({
      format: "pack-v3",
      kind: "base",
      id: "living",
      version: "0.1.0",
      name: "Living",
      characters: {
        ana: {
          name: "Ana",
          voice: { voice: "Charon", moods: {} },
          presentation: {
            default: { portrait: NOBODY, mouths: NOBODY, anchor: NOBODY },
            moods: {},
          },
        },
      },
      assets: {
        rooted: image("sky", stack),
        lake: image("lake", { talks: { ana: onLake } }),
        standing: image("sky", {
          ...stack,
          talks: { ana: { x: 0.5, y: FOOT, width: 0.03, image: 1, mouths: "mouths" } },
        }),
        mouths: { ...image("mouths"), kind: "mouth_set", frames: 8 },
        words: { type: "atomic", kind: "caption", text: "Winter.", status: "draft" },
        line: {
          type: "atomic",
          kind: "voice",
          file: "art/line.wav",
          mouth_map: "art/line.json",
          status: "draft",
        },
        talking: beat("standing", [
          { id: "c", track: "camera", picture: "p", move: "drift-right" },
          ...says,
        ]),
        "talking.card": beat("lake", [
          {
            id: "w",
            track: "visual",
            kind: "water",
            picture: "p",
            mask: "lake.water",
            strength: 0,
          },
          ...says,
        ]),
        "talking.page": beat("lake", says),
        "lake.water": image("lake-water", { mask_of: "lake" }),
        "lake.glass": image("lake-glass", { mask_of: "lake" }),
        pan: beat("rooted", [{ id: "c", track: "camera", picture: "p", move: "drift-right" }]),
        push: beat("rooted", [{ id: "c", track: "camera", picture: "p", move: "push-in" }]),
        shown: effects(1),
        none: effects(0),
        plain: beat("lake", []),
        camp: image("camp"),
        "camp.fire": image("camp-fire", { mask_of: "camp" }),
        flames: image("flames"),
        painted: fire({}),
        placed: fire({ art: "flames" }),
      },
    }),
  );

  const [
    campfire,
    later,
    pan,
    push,
    shown,
    none,
    plain,
    painted,
    placed,
    silent,
    talking,
    onCard,
    onPage,
  ] = await Promise.all([
    shots(join(REPO, "packs/workshop"), "beat.campfire", "4s,8s"),
    shots(join(REPO, "packs/workshop"), "beat.campfire", "8s", "later"),
    shots(pack, "pan", "0s,5s,9.9s"),
    shots(pack, "push", "0s,5s,9.9s"),
    shots(pack, "shown", "3s,5s"),
    shots(pack, "none", "3s"),
    shots(pack, "plain", "3s"),
    shots(pack, "painted", "2s,3.3s,5s"),
    shots(pack, "placed", "2s,3.3s,5s"),
    shots(pack, "pan", "0s,2s,3.9s", "silent"),
    shots(pack, "talking", "0s,2s,3.9s"),
    shots(pack, "talking.card", "2s"),
    shots(pack, "talking.page", "2s"),
  ]);
  for (const one of [
    pan,
    push,
    shown,
    none,
    plain,
    painted,
    placed,
    silent,
    talking,
    onCard,
    onPage,
  ]) {
    expect(one.problems).toEqual([]);
  }
  // Nobody has made the campfire's own sound yet, and nothing else is wrong with it.
  expect(campfire.problems.filter((one) => !one.message.includes("amb.campfire"))).toEqual([]);

  const read = (files: string[]) => Promise.all(files.map((file) => pixelsOf(page, file)));
  const [early, late] = await read(campfire.files);
  const [again] = await read(later.files);
  if (!early || !late || !again) throw new Error("A picture of the campfire is missing.");
  const everywhere = () => true;
  // The same moment is the same picture, also in a page that never stood at another one.
  expect(difference(late, again, everywhere)).toBe(0);
  expect(difference(early, late, everywhere)).toBeGreaterThan(40);
  // The fire is on it: the painting is dark and cold there.
  const { length } = early.filter(
    (value, at) => at % 4 === 0 && value > 200 && value > 2 * (early[at + 2] ?? 0),
  );
  expect(length).toBeGreaterThan(300);

  for (const files of [pan.files, push.files]) {
    const gaps: number[] = [];
    const feet: number[] = [];
    for (const pixels of await read(files)) {
      const foot = middleOf(pixels, (r, g, b) => g > 200 && r < 60 && b < 60);
      gaps.push(foot - middleOf(pixels, (r, g, b) => r > 200 && g < 60 && b < 60));
      feet.push(foot);
    }
    for (const gap of gaps) expect(Math.abs(gap)).toBeLessThan(1);
    if (files === pan.files) expect(Math.abs((feet[0] ?? 0) - (feet[2] ?? 0))).toBeGreaterThan(20);
  }

  const [first, second] = await read(shown.files);
  const [still] = await read(none.files);
  const [painting] = await read(plain.files);
  if (!first || !second || !still || !painting) throw new Error("A picture is missing.");
  const EDGE = 2 / HEIGHT;
  const inside =
    ([left, top, width, height]: readonly [number, number, number, number]) =>
    (x: number, y: number) =>
      x > left - EDGE && x < left + width + EDGE && y > top - EDGE && y < top + height + EDGE;
  const water = inside(WATER);
  const glass = inside(GLASS);
  for (const moment of [first, second]) {
    // Far from the window nothing outside the water changes. Round the window the light on the
    // stone dims as the figure stands in it: never brighter, and never the dark shape itself.
    expect(difference(moment, still, (x, y) => x < 0.42 && !water(x, y))).toBe(0);
    let brighter = 0;
    let darkest = 1;
    for (let at = 0; at < moment.length; at += 4) {
      const x = (((at / 4) % WIDTH) + 0.5) / WIDTH;
      const y = (Math.floor(at / 4 / WIDTH) + 0.5) / HEIGHT;
      if (water(x, y) || glass(x, y)) continue;
      const [now, was] = [moment[at + 1] ?? 0, still[at + 1] ?? 0];
      brighter = Math.max(brighter, now - was);
      darkest = Math.min(darkest, now / was);
    }
    expect(brighter).toBeLessThanOrEqual(1);
    expect(darkest).toBeGreaterThan(0.55);
    expect(difference(moment, still, water)).toBeGreaterThan(10);
  }
  expect(
    Math.max(difference(first, still, glass), difference(second, still, glass)),
  ).toBeGreaterThan(10);
  // The flames move, and the person in front of them keeps every pixel of their shape.
  const near = (edge: number) => (x: number, y: number) =>
    x > PERSON[0] - edge &&
    x < PERSON[0] + PERSON[2] + edge &&
    y > PERSON[1] - edge &&
    y < PERSON[1] + PERSON[3] + edge;
  const [person, round] = [near(-EDGE), near(EDGE)];
  for (const { files } of [painted, placed]) {
    const moments = await read(files);
    const [one, two] = moments;
    if (!one || !two) throw new Error("A picture of the fire is missing.");
    expect(difference(one, two, (x, y) => !round(x, y))).toBeGreaterThan(40);
    for (const pixels of moments) {
      let wrong = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        const x = (((at / 4) % WIDTH) + 0.5) / WIDTH;
        const y = (Math.floor(at / 4 / WIDTH) + 0.5) / HEIGHT;
        const blue = (pixels[at + 2] ?? 0) > (pixels[at] ?? 0);
        if (person(x, y) ? !blue : blue && !round(x, y)) wrong += 1;
      }
      expect(wrong).toBe(0);
    }
  }
  // A mouth on the ground stays between the two marks, under the post that stands in front of it.
  const green = (r: number, g: number, b: number) => g > 200 && r < 60 && b < 60;
  const pink = (r: number, g: number, b: number) => r > 200 && g < 60 && b > 200;
  const mouths = await read(talking.files);
  const closed = await read(silent.files);
  for (const [index, pixels] of mouths.entries()) {
    const without = closed[index];
    if (!without) throw new Error("A picture is missing.");
    const marks = middleOf(without, (r, g, b) => r > 200 && g < 60 && b < 60);
    // Each row of the ground moves by its own amount, and the post hides more of the upper ones.
    expect(Math.abs(middleOf(pixels, pink) - marks)).toBeLessThan(2);
    let covered = 0;
    let over = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      const [now, was] = [pixels, without].map((of) => [of[at], of[at + 1], of[at + 2]] as Color);
      if (!was || !now || !green(...was)) continue;
      covered += 1;
      if (pink(...now)) over += 1;
    }
    expect(covered).toBeGreaterThan(1_000);
    expect(over).toBe(0);
  }
  // Tilted, and cut at the chin, the card draws it where the page does.
  const [card] = await read(onCard.files);
  const [html] = await read(onPage.files);
  if (!card || !html) throw new Error("A picture of the mouth is missing.");
  const area = countOf(html, pink);
  expect(area).toBeGreaterThan(5_000);
  let apart = 0;
  for (let at = 0; at < card.length; at += 4) {
    const [one, two] = [card, html].map((of) =>
      pink(of[at] ?? 0, of[at + 1] ?? 0, of[at + 2] ?? 0),
    );
    if (one !== two) apart += 1;
  }
  expect(apart / area).toBeLessThan(0.03);
  // Strength 0 is the painting. The card and the browser round a colour each in their own way.
  expect(difference(still, painting, everywhere)).toBeLessThanOrEqual(2);
});

test(
  "one beat goes on into the next, after a refresh too, and can be flagged (#1324, #1344)",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const CAPTION = "The signpost points three ways.";
    const picture = (id: string, durationMs: number) => ({
      id,
      track: "picture",
      ref: "painting.crossroads",
      startMs: 0,
      durationMs,
    });
    const packs = await editedPacks(({ test: story }) => {
      const pack = story as unknown as {
        assets: Record<string, unknown>;
        beats: { beat: string }[];
      };
      const mist = { track: "visual", kind: "mist" };
      Object.assign(pack.assets, {
        "tl.one": {
          type: "timeline",
          durationMs: 3_000,
          clips: [
            picture("one", 3_000),
            { ...mist, id: "m", picture: "one", place: { x: 0, y: 0.5, width: 1, height: 0.5 } },
          ],
          ending: { kind: "go-to", beat: "tl.two", in: { kind: "crossfade", durationMs: 500 } },
        },
        "tl.two": {
          type: "timeline",
          durationMs: 9_000,
          clips: [
            picture("two", 9_000),
            {
              id: "l",
              track: "dialogue",
              caption: "cap.crossroads",
              startMs: 500,
              durationMs: 8_000,
            },
          ],
          ending: { kind: "go-to", beat: "tl.three" },
        },
        "tl.three": {
          type: "timeline",
          durationMs: 1_500,
          clips: [picture("three", 1_500)],
          ending: { kind: "hold" },
        },
      });
      pack.beats = [
        ...pack.beats.filter((one) => one.beat !== "space.arrive"),
        { id: "chain", beat: "space.arrive", scope: {}, pool: { refs: ["tl.one"] } } as never,
      ];
    });
    const databasePath = join(root, "game.sqlite");
    const game = await startGame(browser, testInfo, {
      seed: "v4-road~test-event:none",
      packsDir: packs.packsDir,
      databasePath,
    });
    const { board, pad } = game;
    const band = board.locator("[data-caption-line]");
    const on = (clip: string) => board.locator(`.stage-picture[data-clip="${clip}"]`);
    try {
      // A second iPad with the badge: one that holds heroes would pause the game as it loads again.
      const watcher = await browser.newContext({ baseURL: game.session.baseURL });
      const other = await watcher.newPage();
      await other.goto(`/join?code=${game.session.host.joinCode}&screenId=1`);
      const badge = other.locator("[data-screen-badge]");
      await expect(badge.locator("[data-screen-badge-flag]")).toBeVisible({ timeout: WAIT_MS });
      await actOn(pad, deviceMain(pad).locator('button[data-action-id="walk"]').first());
      await expect(on("one").locator("canvas")).toBeVisible({ timeout: WAIT_MS });
      await expect(band).toHaveCount(0);
      // Its last moment is the second beat's first: no page load and no press between them.
      await expect(band).toHaveText(CAPTION, { timeout: WAIT_MS });
      await expect(on("one")).toHaveCount(0);

      // The page loads again inside the second beat, and does not go back to the first.
      await board.reload();
      await expect(on("two").or(on("one")).first()).toBeVisible({ timeout: WAIT_MS });
      await expect(on("one")).toHaveCount(0);
      await expect(band).toHaveText(CAPTION);
      await expect(on("three")).toBeVisible({ timeout: WAIT_MS });
      await expect(band).toHaveCount(0);

      await expect(badge.locator("[data-screen-badge-beat]")).toHaveText("space.arrive · tl.one");
      const file = join(root, "flags.jsonl");
      const flags = () =>
        existsSync(file)
          ? readFileSync(file, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line))
          : [];
      // The last one holds its picture past its end, and a flag then says that it had ended.
      const flag = badge.locator("[data-screen-badge-flag]");
      await expect(async () => {
        await flag.click();
        await expect(flag).toHaveText("Flagged");
        expect(flags().at(-1)?.beat.ended).toBe(true);
      }).toPass({ timeout: WAIT_MS });
      const kept = flags().length;
      await badge.getByLabel("A few words about it").fill("The mist is too thick.");
      await badge.getByRole("button", { name: "Save" }).click();
      await expect(badge.getByRole("button", { name: "Saved" })).toBeVisible();
      expect(flags()).toHaveLength(kept);
      expect(flags().at(-1)).toMatchObject({
        beat: { name: "space.arrive", ref: "tl.three", ended: true },
        text: "The mist is too thick.",
      });

      // Nothing can be written where a folder stands: the badge says so with the code (0003).
      rmSync(file);
      mkdirSync(file);
      await flag.click();
      await expect(flag).toHaveText("Flag failed (flag-save)");
      await watcher.close();

      const codes = await board
        .locator("[data-error-code]")
        .evaluateAll((all) => all.map((row) => row.getAttribute("data-error-code")));
      const known = ["audio-start-refused", "flag-save"];
      expect(codes.filter((code) => !known.includes(code ?? ""))).toEqual([]);
    } finally {
      await closeAll(game);
      packs.remove();
    }
  },
);
