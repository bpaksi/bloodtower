// Issue #1279: a character talks in a picture. The author places the mouth, brings its pictures, and has
// the recording followed. GameFoundry is simulated, and the painting and mouths are drawn by the test.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { tone } from "../lib/fixtures-wav.ts";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const dir = workspace().storyDir;
const file = join(dir, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const dock = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tab = (page: Page, name: string) => dock(page).getByRole("tab", { name, exact: true });
const clip = (page: Page, track: string) => page.locator(`.clip[data-track="${track}"]`).first();
const draw = (width: number, height: number, body: string) =>
  getSharp(
    undefined,
    undefined,
  )(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`,
    ),
  )
    .png()
    .toBuffer();

let before: Buffer;
let sim: ReturnType<typeof newGamefoundry>;
let stop: () => Promise<void>;
test.beforeEach(async ({ page, context }) => {
  before = readFileSync(file);
  sim = newGamefoundry();
  stop = await startGamefoundry(sim);
  mkdirSync(join(dir, "talk"), { recursive: true });
  const face = `<rect width="1920" height="1080" fill="#2b3338"/><ellipse cx="960" cy="480" rx="260" ry="340" fill="#b98a68"/><circle cx="860" cy="400" r="22"/><circle cx="1060" cy="400" r="22"/>`;
  writeFileSync(join(dir, "talk/face.png"), await draw(1920, 1080, face));
  writeFileSync(join(dir, "talk/line.wav"), tone({ ms: 4000 }));
  const data = JSON.parse(String(before));
  Object.assign(data.assets, {
    "talk.face": { type: "atomic", kind: "image", status: "draft", file: "talk/face.png" },
    "talk.line": { type: "atomic", kind: "voice", status: "draft", file: "talk/line.wav" },
    "talk.line.caption": {
      type: "atomic",
      kind: "caption",
      text: "“Winter is here,” the Warden says.",
      status: "final",
    },
    "tl.mouth": {
      type: "timeline",
      durationMs: 8000,
      clips: [
        { id: "p", track: "picture", ref: "talk.face", startMs: 0, durationMs: 8000 },
        {
          id: "d",
          track: "dialogue",
          voice: "talk.line",
          caption: "talk.line.caption",
          startMs: 1000,
          durationMs: 4000,
        },
      ],
    },
  });
  data.beats.push({ id: "mouth", beat: "chapter.start", scope: {}, pool: { refs: ["tl.mouth"] } });
  writeFileSync(file, JSON.stringify(data, null, 2));
  page.on("dialog", (dialog) => dialog.accept());
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/?pack=${STORY_ID}#beat=mouth`);
});
test.afterEach(async () => {
  writeFileSync(file, before);
  await stop();
});

test("somebody in the picture talks, from no mouth at all to one that follows the recording", async ({
  page,
}) => {
  const save = page.getByRole("button", { name: "Save the beat" });
  await clip(page, "dialogue").click();
  await expect(dock(page)).toContainText("Nobody who talks in the picture says this.");
  // Opening a beat adds nothing.
  await expect(page.locator('[data-track="mouth"]')).toHaveCount(0);
  await expect(save).toHaveCount(0);

  await clip(page, "picture").click();
  await dock(page).getByLabel("Who talks here").selectOption("warden");
  const box = page.locator(".mouth-box");
  await expect(box).toBeVisible();
  // The mouth's row comes by itself, and its recording is followed.
  await expect(clip(page, "mouth")).toBeVisible();
  await expect.poll(() => pack().assets["talk.line"].mouth_map).toBeTruthy();
  expect(sim.spoken).toEqual(["“Winter is here,” the Warden says."]);
  const room = await page.locator(".placing-room").boundingBox();
  if (!room) throw new Error("no picture to place on");
  await box.hover();
  await page.mouse.down();
  await page.mouse.move(room.x + room.width / 2, room.y + room.height * 0.62, { steps: 5 });
  await page.mouse.up();
  await box.press("ArrowDown");
  for (let n = 0; n < 6; n++) await dock(page).getByLabel("More size").click();
  await dock(page).getByLabel("More tilt").click();
  await dock(page).getByRole("button", { name: "Done" }).click();
  await expect(box).toHaveCount(0);
  const { talks } = pack().assets["talk.face"];
  expect(talks.warden).toMatchObject({ width: 0.07, tilt: 1, mouths: "talk.face.mouths.warden" });
  expect(talks.warden.x).toBeCloseTo(0.5, 2);
  expect(talks.warden.y).toBeCloseTo(0.622, 2);

  await clip(page, "mouth").click();
  await expect(dock(page)).toContainText("has no mouth pictures here yet");
  await tab(page, "Make").click();
  await dock(page).getByRole("button", { name: "Copy the prompt" }).click();
  await expect(dock(page).getByRole("link", { name: /Save the picture to attach/ })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "50% from the left and 62% from the top",
  );
  const mouths = await Promise.all(
    [2, 8, 24, 46, 34, 22, 10, 28].map(async (open, n) => ({
      name: `mouth-${n + 1}.png`,
      mimeType: "image/png",
      buffer: await draw(
        240,
        120,
        `<ellipse cx="120" cy="60" rx="${90 - open / 2}" ry="${open}" fill="#2a0d0a" stroke="#8a4a3c" stroke-width="8"/>`,
      ),
    })),
  );
  await dock(page).getByLabel("Choose the mouth pictures").setInputFiles(mouths);
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect.poll(() => pack().assets["talk.face.mouths.warden"].file).toBeTruthy();
  await dock(page).getByRole("button", { name: "Approve as final" }).click();
  await expect.poll(() => pack().assets["talk.face.mouths.warden"].status).toBe("final");

  await tab(page, "Edit").click();
  await expect(dock(page)).toContainText("is in the picture, close enough to see");
  await expect(page.locator(".stage-talk")).toBeAttached();
  await dock(page).getByRole("button", { name: "here,”" }).click();
  await dock(page).getByLabel("How it sounds").fill("heeere");
  await dock(page).getByRole("button", { name: "Make the map again" }).click();
  await expect.poll(() => sim.spoken.at(-1)).toBe("“Winter is heeere the Warden says.");
  await expect
    .poll(() => pack().assets["talk.line"].parts?.[0])
    .toMatchObject({
      who: "warden",
      words: "“Winter is here,” the Warden says.",
      spoken: "“Winter is heeere the Warden says.",
    });

  // It opens on the picture itself, by the map, and no portrait comes over it.
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await expect
    .poll(() => page.locator(".stage-talk").evaluate((el) => (el as HTMLElement).style.opacity))
    .toBe("1");
  await expect(page.locator(".stage-speaker")).toHaveCount(0);

  await save.click();
  await expect
    .poll(() => pack().assets["tl.mouth"].clips)
    .toContainEqual(expect.objectContaining({ track: "mouth", follows: "d", character: "warden" }));
  await expect(save).toHaveCount(0);
});

test("a line turned off stays off, and a replaced picture closes the mouth until it is looked at", async ({
  page,
}) => {
  const data = pack();
  data.assets.mouths = { type: "atomic", kind: "mouth_set", status: "draft", frames: 8 };
  data.assets["talk.face"].talks = {
    warden: { x: 0.5, y: 0.6, width: 0.07, mouths: "mouths", check: true },
  };
  data.assets["tl.mouth"].clips.push({
    id: "m",
    track: "mouth",
    follows: "d",
    character: "warden",
  });
  writeFileSync(file, JSON.stringify(data, null, 2));
  await page.reload();
  await clip(page, "dialogue").click();
  await expect(dock(page)).toContainText("The picture changed.");
  await dock(page).getByRole("button", { name: "Open the picture" }).click();
  await dock(page).getByRole("button", { name: "Look at it" }).click();
  await dock(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(() => pack().assets["talk.face"].talks.warden.check).toBeUndefined();

  await clip(page, "dialogue").click();
  const mouth = dock(page).getByRole("group", { name: "Mouth" });
  await mouth.getByRole("button", { name: "Still" }).click();
  await expect(dock(page)).toContainText("You turned it off for this line.");
  await expect(page.locator('[data-track="mouth"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Save the beat" }).click();
  await expect.poll(() => pack().assets["tl.mouth"].clips[1].still).toBe(true);
});

test("a recording waits for its map while GameFoundry is stopped, and says so", async ({
  page,
}) => {
  await stop();
  stop = async () => {};
  await clip(page, "picture").click();
  await dock(page).getByLabel("Who talks here").selectOption("warden");
  await dock(page).getByRole("button", { name: "Done" }).click();
  await clip(page, "mouth").click();
  await expect(dock(page).getByRole("alert")).toContainText("It waits until GameFoundry answers.");
  stop = await startGamefoundry(sim);
  await dock(page).getByRole("button", { name: "Make it" }).click();
  await expect.poll(() => pack().assets["talk.line"].mouth_map).toBeTruthy();
});
