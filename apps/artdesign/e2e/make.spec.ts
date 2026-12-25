// Issue #1301: a prompt is copied from the desk, and what was made comes back as takes. Every block and
// file here is written by the test, as a session or a web page would leave them. Nothing is asked of a
// provider.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { picture } from "./support/takes.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const file = join(workspace().storyDir, "pack.json");
const HERALD = `/?pack=${STORY_ID}#beat=herald-village`;
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const dock = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tab = (page: Page, name: string) => dock(page).getByRole("tab", { name, exact: true });

let before: Buffer;
test.beforeEach(async ({ page, context }) => {
  before = readFileSync(file);
  page.on("dialog", (dialog) => dialog.accept());
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});
test.afterEach(() => writeFileSync(file, before));

const openPicture = async (page: Page) => {
  await page.goto(HERALD);
  await page.locator('[data-track="picture"]').first().click();
  await tab(page, "Make").click();
};
const copied = async (page: Page) => {
  await dock(page)
    .getByRole("button", { name: /Copy the prompt/ })
    .click();
  await expect(dock(page).getByText(/^Copied\./)).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
};
const pastes = (page: Page, text: string) =>
  page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text/plain", words);
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }),
    );
  }, text);
/** One image of a stack: a dark shape with nothing round it. */
const cutOut = () =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width: 1920, height: 1080, channels: 4, background: "#00000000" } })
    .composite([
      { input: { create: { width: 300, height: 900, channels: 4, background: "#131" } } },
    ])
    .png()
    .toBuffer();
const field = (prompt: string, name: string) =>
  new RegExp(`^${name}: (\\S+)`, "m").exec(prompt)?.[1] ?? "";

test("a picture saved from a web page becomes a draft only when it is used", async ({ page }) => {
  await openPicture(page);
  const words = dock(page).getByRole("textbox", { name: "What to make" });
  await words.fill("The herald, close, at dusk");
  const prompt = await copied(page);
  expect(prompt).toMatch(/^The herald, close, at dusk\n/);
  await dock(page)
    .getByLabel("Choose the picture")
    .setInputFiles({ name: "saved.png", mimeType: "image/png", buffer: await picture("#a33") });
  await expect(dock(page).getByText(/Kept\. 1600 × 900/)).toBeVisible();
  expect(readFileSync(file)).toEqual(before);

  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await dock(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await expect(dock(page).getByText("smaller than the TV's 1920 × 1080")).toBeVisible();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();
  const changed = Object.entries(pack().assets).filter(
    ([id, value]) =>
      JSON.stringify(value) !== JSON.stringify(JSON.parse(String(before)).assets[id]),
  );
  expect(changed).toHaveLength(1);
  expect(changed[0]?.[1]).toMatchObject({ status: "draft" });
  // The typed words were never saved, so they are still here.
  await tab(page, "Make").click();
  await expect(words).toHaveValue("The herald, close, at dusk");
});

test("a stack of 4 comes back with one paste, as one draft take", async ({ page }) => {
  await openPicture(page);
  const painting = await picture("#345", 1920, 1080);
  await dock(page)
    .getByLabel("Choose the picture")
    .setInputFiles({ name: "painting.png", mimeType: "image/png", buffer: painting });
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await dock(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();
  await tab(page, "Make").click();
  await dock(page).getByRole("textbox", { name: "What to make" }).fill("The well at dusk");
  await dock(page).getByRole("button", { name: "Stack of 4" }).click();
  await dock(page).getByRole("checkbox").check();
  const prompt = await copied(page);
  const names = [...prompt.matchAll(/^\d\. (.+?)(?: \(.*\))?$/gm)].map(([, name]) => name);
  expect(names).toHaveLength(4);
  const folder = /^Results folder: (.+)$/m.exec(prompt)?.[1] ?? "";
  const cut = await cutOut();
  for (const at of names.keys())
    writeFileSync(join(folder, `${at + 1}.png`), at === 0 ? painting : cut);
  const answer = {
    artdesignTakes: 1,
    run: field(prompt, "Run"),
    pack: field(prompt, "Pack"),
    beat: field(prompt, "Beat"),
    clip: field(prompt, "Clip"),
    takes: [
      {
        files: names.map((name, at) => ({ name, file: `${at + 1}.png`, travel: at / 10 })),
        model: "claude-opus-5-6",
        note: "Four distances",
      },
    ],
  };
  const list = dock(page).getByRole("list", { name: "Takes" }).getByRole("button");
  await tab(page, "Takes").click();
  await expect(list.first()).toBeVisible();
  // The pack's own are listed before the ones on this computer are read.
  await expect(dock(page).getByText("Looking for takes…")).toHaveCount(0);
  const had = await list.count();
  await tab(page, "Make").click();
  await pastes(page, JSON.stringify(answer));
  await expect(dock(page).getByText(/Kept\. A stack of 4 images/)).toBeVisible();
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await expect(list).toHaveCount(had + 1);
  await list.last().click();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByText(`A stack of 4: ${names.join(", ")}`)).toBeVisible();
  await expect
    .poll(() =>
      Object.values(pack().assets).filter(
        (asset) => (asset as { stack?: unknown[] }).stack?.length === 4,
      ),
    )
    .toEqual([expect.objectContaining({ status: "draft" })]);
});

test("a painting is taken apart, and its stack is used and taken off again", async ({ page }) => {
  await openPicture(page);
  // The fixture's own picture is a flat stand-in, so the piece gets a painting first.
  await dock(page)
    .getByLabel("Choose the picture")
    .setInputFiles({
      name: "painting.png",
      mimeType: "image/png",
      buffer: await picture("#345", 1920, 1080),
    });
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await dock(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();

  await tab(page, "Make").click();
  await dock(page).getByRole("textbox", { name: "What to make" }).fill("The well at dusk");
  await dock(page).getByRole("button", { name: "Stack of 3" }).click();
  await dock(page).getByRole("textbox", { name: "Back" }).fill("Sky");
  await expect(dock(page).getByText("A stack is cut from the picture, so tick it.")).toBeVisible();
  await dock(page).getByRole("checkbox").check();
  const prompt = await copied(page);
  expect(prompt).toMatch(/^\/beat-make\n/);
  expect(prompt).toContain("1. Sky (the back)");
  const folder = /^Results folder: (.+)$/m.exec(prompt)?.[1] ?? "";
  writeFileSync(join(folder, "1.png"), await picture("#345", 1920, 1080));
  const cut = await cutOut();
  for (const name of ["2.png", "3.png"]) writeFileSync(join(folder, name), cut);
  const answer = {
    artdesignTakes: 1,
    run: field(prompt, "Run"),
    pack: field(prompt, "Pack"),
    beat: field(prompt, "Beat"),
    clip: field(prompt, "Clip"),
    takes: [
      {
        files: ["Sky", "Middle", "Front"].map((name, at) => ({
          name,
          file: `${at + 1}.png`,
          travel: at / 10,
        })),
        model: "claude-opus-5-6",
        note: "Three distances",
      },
      { file: "../../../secret.png", model: "m", note: "Not from here" },
    ],
  };
  await pastes(page, `Here it is.\n\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\``);
  await expect(dock(page).getByText(/Kept\. A stack of 3 images/)).toBeVisible();
  await expect(dock(page).getByText(/outside the results folder/)).toBeVisible();

  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await dock(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByText("A stack of 3: Sky, Middle, Front")).toBeVisible();
  // Approving waits until the painting and all three images have been shown.
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();
  await expect(page.locator(".stack-mark").first()).toBeVisible();

  // Its images are listed from front to back, and one can be hidden, replaced or made again alone.
  await tab(page, "Edit").click();
  const images = dock(page).getByRole("list", { name: "Images, front to back" });
  await expect(images.getByRole("listitem")).toContainText(["Front", "Middle", "Sky"]);
  const shown = page.getByRole("region", { name: "The TV" }).locator('img[src^="data:image/gif"]');
  await images.getByRole("button", { name: "Hide Front" }).click();
  await expect(shown).toHaveCount(1);
  await images.getByRole("button", { name: "Show Front" }).click();
  await expect(shown).toHaveCount(0);
  await images.getByRole("button", { name: "Make Middle again" }).click();
  await expect(dock(page).getByText("Only “Middle”")).toBeVisible();
  await expect(dock(page).getByRole("checkbox")).toHaveCount(4);
  await tab(page, "Edit").click();
  await images
    .getByLabel("Replace Middle")
    .setInputFiles({ name: "new.png", mimeType: "image/png", buffer: cut });
  await expect(dock(page).getByRole("list", { name: "Takes" })).toBeVisible();
  await dock(page).getByRole("button", { name: "Back to one flat image" }).click();
  await expect(page.locator(".stack-mark")).toHaveCount(0);
});

test("a block for another beat, and one that is cut short, say so", async ({ page }) => {
  await openPicture(page);
  await dock(page).getByRole("textbox", { name: "What to make" }).fill("Anything");
  await copied(page);
  await pastes(page, '{"artdesignTakes": 1, "run": "');
  await expect(dock(page).getByRole("alert")).toContainText("cut short");
  await pastes(page, "just some words");
  await expect(dock(page).getByRole("alert")).toContainText("no block of takes");
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
});

for (const [width, height] of [
  [1440, 900],
  [1200, 800],
] as const)
  test(`Make and Takes fit beside the timeline at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openPicture(page);
    for (const name of ["Make", "Takes"]) {
      await tab(page, name).click();
      const wide = await dock(page).evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(wide).toBeLessThanOrEqual(0);
      await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
      await expect(page.getByRole("region", { name: "The TV" })).toBeVisible();
    }
  });

test("a piece dragged on the desk never starts the browser's own drag", async ({ page }) => {
  await page.goto(HERALD);
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  const stopped = await page.evaluate(() => {
    const event = new DragEvent("dragstart", { bubbles: true, cancelable: true });
    document.querySelector(".desk .grip")?.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(stopped).toBe(true);
  const grip = page.getByRole("separator", { name: "Resize the tool panel" });
  const start = (await dock(page).boundingBox())?.width ?? 0;
  const box = await grip.boundingBox();
  if (!box) throw new Error("no divider");
  await page.mouse.move(box.x + 4, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x - 56, box.y + 210, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => ((await dock(page).boundingBox())?.width ?? 0) - start)
    .toBeGreaterThan(40);
});
