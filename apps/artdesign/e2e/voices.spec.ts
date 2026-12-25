// Issue #1303: dialogue is made from the desk. A line is split between its speakers, copied, and comes
// back as one recording that takes its place on the timeline. Every recording is made by the test.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { tone } from "../lib/fixtures-wav.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const file = join(workspace().storyDir, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const dock = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tab = (page: Page, name: string) => dock(page).getByRole("tab", { name, exact: true });
const LINE = "The Warden rises. “You came back.”";

let before: Buffer;
test.beforeEach(async ({ page, context }) => {
  before = readFileSync(file);
  const data = JSON.parse(String(before));
  const line = (id: string, at: number, name: string) => ({
    id,
    track: "dialogue",
    startMs: at,
    durationMs: 2000,
    voice: name,
    caption: `${name}.caption`,
  });
  const caption = (text: string) => ({ type: "atomic", kind: "caption", text, status: "final" });
  Object.assign(data.assets, {
    "say-a": { type: "atomic", kind: "voice" },
    "say-a.caption": caption(LINE),
    "say-b": { type: "atomic", kind: "voice" },
    "say-b.caption": caption("The gate is shut."),
    "tl.talk": {
      type: "timeline",
      durationMs: 12000,
      clips: [
        line("d1", 0, "say-a"),
        { id: "m1", track: "mouth", follows: "d1", character: "warden" },
        line("d2", 7000, "say-b"),
      ],
    },
  });
  data.beats.push({
    id: "talk",
    beat: "chapter.start",
    scope: {},
    pool: { refs: ["tl.talk"] },
    context: "The gate at night.",
  });
  writeFileSync(file, JSON.stringify(data, null, 2));
  page.on("dialog", (dialog) => dialog.accept());
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/?pack=${STORY_ID}#beat=talk`);
  await page.locator('[data-track="dialogue"]').first().click();
});
test.afterEach(() => writeFileSync(file, before));

const pastes = (page: Page, text: string) =>
  page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text/plain", words);
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }),
    );
  }, text);
const useLast = async (page: Page) => {
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await dock(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();
};

test("one copy and one paste make every missing line, in two voices", async ({ page }) => {
  await tab(page, "Make").click();
  await expect(dock(page).getByRole("combobox", { name: "Who says it A" })).toHaveValue("narrator");
  await expect(dock(page).getByRole("combobox", { name: "Who says it B" })).toHaveValue("warden");
  await dock(page).getByRole("textbox", { name: "Spoken as B" }).fill("Y-you came back.");
  await expect(dock(page).getByText("The TV shows: “You came back.”")).toBeVisible();
  await dock(page)
    .getByRole("button", { name: /Copy all missing lines/ })
    .click();
  await expect(dock(page).getByText(/^Copied, for 2 lines\./)).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toMatch(/A\. Loremaster, voice Charon.*: The Warden rises\./);
  expect(prompt).toMatch(/B\. The Warden, voice .*: Y-you came back\./);
  expect(prompt).toMatch(/A\. Loremaster, voice Charon.*: The gate is shut\./);
  const value = (name: string) => new RegExp(`^${name}: (\\S+)`, "m").exec(prompt)?.[1] ?? "";
  const folder = /^Results folder: (.+)$/m.exec(prompt)?.[1] ?? "";
  writeFileSync(join(folder, "1.wav"), tone({ ms: 1300 }));
  writeFileSync(join(folder, "2.wav"), tone({ ms: 1700 }));
  const by = { model: "gemini-3.8-flash-tts", note: "First try" };
  await pastes(
    page,
    JSON.stringify({
      artdesignTakes: 1,
      run: value("Run"),
      pack: value("Pack"),
      beat: value("Beat"),
      takes: [
        {
          clip: "d1",
          parts: [
            { part: "A", file: "1.wav" },
            { part: "B", file: "2.wav" },
          ],
          ...by,
        },
        { clip: "d2", parts: [{ part: "A", file: "2.wav" }], ...by },
      ],
    }),
  );
  await expect(dock(page).getByText(/Kept\. A recording/)).toHaveCount(2);
  await useLast(page);
  await expect(dock(page).getByRole("list", { name: "Who says what" })).toContainText(
    "The Warden: “You came back.”1.3 to 3.0 s, spoken as “Y-you came back.”",
  );
  // The line is now as long as its recording.
  await tab(page, "Edit").click();
  await expect(dock(page).getByText("3.0 s long, from the recording.")).toBeVisible();
  expect(pack().assets["say-a.caption"].text).toBe(LINE);
});

test("one recording of two voices is used once its parts are marked", async ({ page }) => {
  await tab(page, "Make").click();
  await dock(page)
    .getByRole("radio", { name: /by hand/ })
    .click();
  await dock(page)
    .getByLabel("Choose the recording", { exact: true })
    .setInputFiles({
      name: "studio.wav",
      mimeType: "audio/wav",
      buffer: Buffer.from(tone({ ms: 3000 })),
    });
  await expect(dock(page).getByText(/Kept\. A recording/)).toBeVisible();
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await expect(dock(page).getByText(/Say where each part ends/)).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Use as draft" })).toHaveCount(0);
  await dock(page).getByRole("slider", { name: "Moment in the recording" }).fill("1200");
  await dock(page)
    .getByRole("button", { name: /Loremaster ends here/ })
    .click();
  await dock(page).getByRole("button", { name: "Keep these" }).click();
  await expect(dock(page).getByText("1.2 to 3.0 s")).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Use as draft" })).toBeEnabled();
});

test("a voice is heard, tried on the line, and given to its character", async ({ page }) => {
  await tab(page, "Research").click();
  const warden = dock(page).getByRole("region", { name: "A voice for The Warden" });
  const was = pack().characters.warden.voice.voice;
  await expect(warden.getByText(`The Warden speaks with ${was} in every beat.`)).toBeVisible();
  await warden.getByRole("button", { name: "Look for another voice" }).click();
  await expect(warden.getByRole("listitem")).toHaveCount(30);
  await warden.getByRole("button", { name: "Try Gacrux on this line" }).click();
  await warden.getByRole("button", { name: "Make it" }).click();
  await expect(dock(page).getByText("Trying Gacrux")).toBeVisible();
  expect(pack().characters.warden.voice.voice).toBe(was);

  await tab(page, "Research").click();
  await warden.getByRole("button", { name: "Look for another voice" }).click();
  await warden.getByRole("button", { name: "Give The Warden the voice Gacrux" }).click();
  await expect(warden.getByText("The Warden speaks with Gacrux in every beat.")).toBeVisible();
  expect(pack().characters.warden.voice).toMatchObject({ voice: "Gacrux" });
});
