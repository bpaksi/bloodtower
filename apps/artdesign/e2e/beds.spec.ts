// Issue #1304: music and ambience come back as takes from T3 or a web page, and an effect is brought in.
// The recordings are made by the test. Nothing is asked of a provider.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { played } from "../lib/server/gamefoundry/simulated.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const file = join(workspace().storyDir, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const dock = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tab = (page: Page, name: string) => dock(page).getByRole("tab", { name, exact: true });
const field = (prompt: string, name: string) =>
  new RegExp(`^${name}: (\\S+)`, "m").exec(prompt)?.[1] ?? "";
/** The drafts this test made. */
const changed = () => {
  const was = JSON.parse(String(before)).assets;
  return Object.entries(pack().assets as Record<string, { type: string }>).flatMap(([id, now]) =>
    now.type === "atomic" && JSON.stringify(now) !== JSON.stringify(was[id]) ? [now] : [],
  );
};

let before: Buffer;
test.beforeEach(async ({ page, context }) => {
  before = readFileSync(file);
  page.on("dialog", (dialog) => dialog.accept());
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/?pack=${STORY_ID}#beat=herald-village`);
});
test.afterEach(() => writeFileSync(file, before));

test("a bed from T3 and one from a web page are takes, and the join is heard alone", async ({
  page,
}) => {
  await page.locator('[data-track="music"]').first().click();
  await tab(page, "Make").click();
  await dock(page).getByRole("textbox", { name: "What to make" }).fill("One low string, waiting");
  await dock(page)
    .getByRole("button", { name: /Copy the prompt/ })
    .click();
  await expect(dock(page).getByText(/^Copied\./)).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("One low string, waiting");
  const folder = /^Results folder: (.+)$/m.exec(prompt)?.[1] ?? "";
  writeFileSync(join(folder, "bed.wav"), played(5));
  const block = {
    artdesignTakes: 1,
    run: field(prompt, "Run"),
    pack: field(prompt, "Pack"),
    beat: field(prompt, "Beat"),
    clip: field(prompt, "Clip"),
    takes: [{ file: "bed.wav", model: "lyria-3-pro-preview", note: "Sparse and low" }],
  };
  await page.evaluate((text) => navigator.clipboard.writeText(text), JSON.stringify(block));
  await dock(page)
    .getByRole("button", { name: /Paste takes/ })
    .click();
  await expect(dock(page).getByText(/Kept\. A recording, lyria-3-pro-preview/)).toBeVisible();

  await dock(page)
    .getByRole("radio", { name: /A web page/ })
    .click();
  await expect(dock(page)).toContainText("saves an MP3");
  await dock(page)
    .getByLabel("Choose the recording")
    .setInputFiles({
      name: "from-gemini.mp3",
      mimeType: "audio/mpeg",
      buffer: Buffer.concat([Buffer.from("ID3"), Buffer.alloc(2000, 1)]),
    });
  await expect(dock(page).getByText("Kept. A recording")).toBeVisible();
  expect(readFileSync(file)).toEqual(before);

  await dock(page).getByRole("button", { name: "See the takes" }).click();
  const takes = dock(page).getByRole("list", { name: "Takes" });
  await expect(takes).toContainText("Take 2");
  await takes.getByRole("button", { name: "Take 1" }).click();
  // One second of sound in a longer clip starts again, and that is heard before it is used.
  await dock(page).getByRole("button", { name: "Hear the join" }).click();
  await expect(dock(page).getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Hear the join" })).toBeVisible();
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(takes.getByRole("button", { name: "Take 1, in use" })).toBeVisible();
  expect(changed()).toMatchObject([{ kind: "music", status: "draft" }]);
});

test("the effects track says where effects come from, and takes a file", async ({ page }) => {
  await page.getByRole("button", { name: "Add layer" }).click();
  await dock(page)
    .getByRole("button", { name: /^(More sound effects|Sound effects)/ })
    .click();
  await expect(dock(page)).toContainText("Nothing here or in T3 makes an effect");
  await expect(dock(page).getByRole("button", { name: /Research one/ })).toBeVisible();
  await dock(page)
    .getByRole("button", { name: /Bring in a file/ })
    .click();
  await dock(page).getByRole("button", { name: "Save the beat" }).click();
  await dock(page)
    .getByLabel("Choose the recording")
    .setInputFiles({ name: "crow.wav", mimeType: "audio/wav", buffer: played(9) });
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
  await expect(dock(page).getByRole("button", { name: /in use/ })).toBeVisible();
  await expect.poll(changed).toMatchObject([{ kind: "sfx", status: "draft" }]);
  // The clip takes the recording's length, one second.
  await expect(page.locator('[data-track="effects"]').last()).toHaveAttribute(
    "aria-label",
    /0\.0 to 1\.0 seconds/,
  );
});
