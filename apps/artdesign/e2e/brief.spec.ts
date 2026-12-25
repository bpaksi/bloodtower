// Issue #1247: the words for a piece. The author's are saved on their own, T3's are taken change by
// change, and a newer version is never written over in silence.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readPack, readSidecar } from "./support/packs.ts";
import { addTake, DOT, dock, onStory, openPiece, takes, tool } from "./support/takes.ts";
import { BASE_ID, REPO_ROOT, STORY_ID, workspace } from "./support/workspace.ts";

const { home, storyDir, packsRoot } = workspace();
const file = join(storyDir, "pack.json");
const id = "bd.egans-end";
const PROMPT =
  "Oil painting on canvas, soot-brown palette.  16:9, 1920x1080. A road into the village at dusk. A stone well. No people.";

/** Give the story's piece its words on disk, before the page opens. */
function writePrompt(prompt: string): void {
  const pack = readPack(storyDir);
  pack.assets[id].prompt = prompt;
  writeFileSync(file, JSON.stringify(pack));
}
/** The commands a T3 thread runs. */
const t3 =
  (thread: string) =>
  (name: string, args: string[] = [], input = "") =>
    execFileSync(
      process.execPath,
      [join(REPO_ROOT, `scripts/artdesign/${name}.mts`), thread, ...args],
      {
        env: {
          ...process.env,
          BLOODTOWER_HOME: home,
          ARTDESIGN_PACKS_ROOT: packsRoot,
          ARTDESIGN_BASE_DIR: "",
        },
        input,
        encoding: "utf8",
      },
    ).trim();
const words = (page: Page) => dock(page).getByRole("textbox", { name: "What to make" });

test("the words are saved exactly, and kept while they are not", async ({ page }) => {
  await onStory(async () => {
    writePrompt(PROMPT);
    await openPiece(page, `assets:${id}`);
    await tool(page, "Make");
    await expect(words(page)).toHaveValue(PROMPT);
    const save = dock(page).getByRole("button", { name: "Save these words" });
    await expect(save).toHaveCount(0);

    const next = PROMPT.replace("at dusk", "at first light");
    await words(page).fill(next);
    // Looking elsewhere keeps the words, and so does a reload.
    await tool(page, "Takes");
    await tool(page, "Make");
    await expect(words(page)).toHaveValue(next);
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    await page.getByRole("button", { name: "Restore" }).click();
    await tool(page, "Make");
    await expect(words(page)).toHaveValue(next);
    await save.click();
    await expect.poll(() => readPack(storyDir).assets[id].prompt).toBe(next);
    await expect(save).toHaveCount(0);
    expect(readSidecar(storyDir).history[id].at(-1).prompt).toBe(next);

    // A newer version on disk is never erased.
    writePrompt("Changed elsewhere.");
    await words(page).fill("Lettering.");
    await save.click();
    await expect(page.getByRole("alert").getByText("GF_EDIT_CONFLICT")).toBeVisible();
    expect(readPack(storyDir).assets[id].prompt).toBe("Changed elsewhere.");
    await expect(words(page)).toHaveValue("Lettering.");
    await page.getByRole("button", { name: /^Discard my changes/ }).click();
    await expect(words(page)).toHaveValue("Changed elsewhere.");
  });
});

test("part of a T3 suggestion is taken, and the rest stays as it was", async ({
  page,
  baseURL,
}) => {
  const suggestion = PROMPT.replace("at dusk", "at dawn").replace("No people.", "One rider.");
  const run = t3("words");
  const providers: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(ai|gameart)/.test(r.url())) providers.push(r.url());
  });
  await onStory(async () => {
    writePrompt(PROMPT);
    await page.goto(run("link", [STORY_ID, `assets:${id}`, String(baseURL)]));
    await page.getByRole("button", { name: "Work with T3" }).click();
    await tool(page, "Make");
    const look = page.getByRole("button", { name: "See T3’s suggestion" });
    await look.click();
    await expect(page.getByText("Nothing yet. Look again after T3 sends one.")).toBeVisible();
    const send = () => {
      const context = JSON.parse(run("context"));
      run("propose", [context.pinId, context.briefRevision], suggestion);
    };
    send();
    await look.click();
    const suggested = page.getByRole("region", { name: "Suggestion from T3" });
    await suggested.getByRole("button", { name: "Discard the suggestion" }).click();
    await expect(suggested).toHaveCount(0);
    expect(readPack(storyDir).assets[id].prompt).toBe(PROMPT);

    send();
    await look.click();
    await expect(suggested.locator("ins")).toHaveText(["dawn.", "One rider."]);
    await suggested.getByRole("button", { name: /^Change 2: taken/ }).click();
    // The words change on disk before the answer: it is asked again, against what is there now.
    const newer = PROMPT.replace("A stone well.", "A dry well.");
    writePrompt(newer);
    await suggested.getByRole("button", { name: "Use these words (1 of 2)" }).click();
    await expect(suggested.getByText(/changed after T3 wrote this/)).toBeVisible();
    expect(readPack(storyDir).assets[id].prompt).toBe(newer);
    await suggested.getByRole("button", { name: /^Change 3: taken/ }).click();
    await suggested.getByRole("button", { name: "Use these words (2 of 3)" }).click();
    const taken = PROMPT.replace("at dusk", "at dawn");
    await expect.poll(() => readPack(storyDir).assets[id].prompt).toBe(taken);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.getByText(/^Earlier versions/).click();
    await expect(dock(page).locator(".earlier .said").first()).toHaveText(newer);
    expect(providers).toEqual([]);
  });
});

test("a T3 thread stays on its piece until it is switched, and lets go when told", async ({
  page,
  baseURL,
}) => {
  const run = t3("thread-pin");
  const link = run("link", [BASE_ID, "assets:bd.dawn", String(baseURL)]);
  expect(link).not.toContain("thread-pin");
  await page.goto(link);
  await page.getByRole("button", { name: "Work with T3" }).click();
  await expect(page.getByText("Pinned · base / bd.dawn")).toBeVisible();
  expect(page.url()).not.toContain("#pair");
  await page.goto("/?pack=base&row=assets:portrait.hero-a");
  await page.reload();
  await expect(page.getByText("Pinned · base / bd.dawn")).toBeVisible();
  expect(JSON.parse(run("context")).row).toBe("assets:bd.dawn");
  await page.getByRole("button", { name: "Switch T3 to portrait.hero-a" }).click();
  await expect(page.getByText("Pinned · base / portrait.hero-a")).toBeVisible();
  expect(JSON.parse(run("context")).row).toBe("assets:portrait.hero-a");

  // Its takes stay after it has gone.
  await addTake(page, "assets:portrait.hero-a", "study.png", DOT, BASE_ID);
  const disconnect = page.getByRole("button", { name: /thread-p.*Disconnect/ });
  await disconnect.click();
  await expect(disconnect).toHaveCount(0);
  await page.reload();
  await tool(page, "Takes");
  await expect(takes(page)).toHaveCount(1);
  await expect(disconnect).toHaveCount(0);
});
