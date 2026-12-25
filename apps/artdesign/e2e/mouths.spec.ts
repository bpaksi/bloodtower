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

const eightMouths = () =>
  Promise.all(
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
  const chinIs = dock(page).getByRole("group", { name: "Stop at the chin" });
  await chinIs.getByRole("button", { name: "Yes" }).click();
  await dock(page).getByLabel("More chin").click();
  const chin = await page.locator(".placing .chin").boundingBox();
  await dock(page).getByRole("button", { name: "Done" }).click();
  await expect(box).toHaveCount(0);
  const { talks } = pack().assets["talk.face"];
  expect(talks.warden).toMatchObject({ width: 0.07, tilt: 1, mouths: "talk.face.mouths.warden" });
  expect(talks.warden.x).toBeCloseTo(0.5, 2);
  expect(talks.warden.y).toBeCloseTo(0.622, 2);
  // It starts one mouth's width below the mouth, and one step lowers it.
  expect(talks.warden.chin).toBeCloseTo(talks.warden.y + 0.07 + 0.005, 3);
  expect(((chin?.y ?? 0) - room.y) / room.height).toBeCloseTo(talks.warden.chin, 2);

  // A chin taken away stays away, and the rest of the place stays.
  await dock(page).getByRole("button", { name: "Move it" }).click();
  await chinIs.getByRole("button", { name: "No" }).click();
  await dock(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(() => pack().assets["talk.face"].talks.warden.chin).toBeUndefined();
  expect(pack().assets["talk.face"].talks.warden).toMatchObject({ width: 0.07, tilt: 1 });

  await clip(page, "mouth").click();
  await expect(dock(page)).toContainText("has no mouth pictures here yet");
  await tab(page, "Make").click();
  await dock(page).getByRole("button", { name: "Copy the prompt" }).click();
  await expect(dock(page).getByRole("link", { name: /Save the picture to attach/ })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "50% from the left and 62% from the top",
  );
  await dock(page)
    .getByLabel("Choose the mouth pictures")
    .setInputFiles(await eightMouths());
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

test("a portrait no beat plays talks too, with its chin and its own mouth pictures", async ({
  page,
}) => {
  const head = `<rect width="900" height="1200" fill="#2b3338"/><ellipse cx="450" cy="560" rx="300" ry="400" fill="#b98a68"/>`;
  writeFileSync(join(dir, "talk/head.png"), await draw(900, 1200, head));
  const data = pack();
  data.assets["talk.head"] = {
    type: "atomic",
    kind: "portrait",
    status: "draft",
    file: "talk/head.png",
  };
  writeFileSync(file, JSON.stringify(data, null, 2));
  for (const [width, height] of [
    [1440, 900],
    [1200, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/?pack=${STORY_ID}&row=${encodeURIComponent("assets:talk.head")}`);
    await tab(page, "Edit").click();
    // Off asks for nothing.
    await expect(dock(page).getByRole("button", { name: "Mouth pictures" })).toHaveCount(0);
    if (width === 1440) await dock(page).getByLabel("Who talks here").selectOption("warden");
    else
      await dock(page)
        .getByRole("group", { name: "The Warden talks here" })
        .getByRole("button", { name: "Yes" })
        .click();
    // All of the portrait is in view, with the box on it.
    const box = page.locator(".mouth-box");
    await expect(box).toBeVisible();
    const [room, all] = await Promise.all(
      [".placing-room", ".alone-room"].map((at) => page.locator(at).boundingBox()),
    );
    if (!room || !all) throw new Error("no portrait to place on");
    expect(room.height).toBeGreaterThan(all.height * 0.8);
    expect(room.y).toBeGreaterThanOrEqual(all.y);
    expect(room.y + room.height).toBeLessThanOrEqual(all.y + all.height);
    expect(room.width / room.height).toBeCloseTo(900 / 1200, 2);
    await box.press("Shift+ArrowDown");
    await dock(page)
      .getByRole("group", { name: "Stop at the chin" })
      .getByRole("button", { name: "Yes" })
      .click();
    await dock(page).getByRole("button", { name: "Done" }).click();
    await expect(box).toHaveCount(0);
    const { warden } = pack().assets["talk.head"].talks;
    expect(warden.y).toBeCloseTo(width === 1440 ? 0.41 : 0.42, 3);
    expect(warden.chin).toBeGreaterThan(warden.y);
    expect(warden.off).toBeUndefined();
    if (width === 1200) break;
    // Turned off while its box is on the picture: the box goes, its place stays, and it asks for nothing.
    await dock(page).getByRole("button", { name: "Move it" }).click();
    await expect(box).toBeVisible();
    await dock(page)
      .getByRole("group", { name: "The Warden talks here" })
      .getByRole("button", { name: "No" })
      .click();
    await expect.poll(() => pack().assets["talk.head"].talks.warden.off).toBe(true);
    await expect(box).toHaveCount(0);
    expect(pack().assets["talk.head"].talks.warden.y).toBeCloseTo(0.41, 3);
  }

  await dock(page).getByRole("button", { name: "Mouth pictures" }).click();
  await dock(page)
    .getByLabel("Choose the mouth pictures")
    .setInputFiles(await eightMouths());
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect
    .poll(() => pack().assets["talk.head.mouths.warden"])
    .toMatchObject({ kind: "mouth_set", status: "draft", frames: 8, file: expect.any(String) });
  await dock(page).getByRole("button", { name: "Back to who talks here" }).click();
  await expect(dock(page)).toContainText("Mouth pictures ready.");
  // The portrait itself is the one that was there.
  expect(pack().assets["talk.head"].file).toBe("talk/head.png");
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
