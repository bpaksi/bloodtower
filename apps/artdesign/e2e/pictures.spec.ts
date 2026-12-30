// Issue #1301: a picture made by hand comes back through its own folder. ArtDesign writes the folder, the
// author saves in it, and it is a take of the right piece and mood with nothing pasted.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { readPack } from "./support/packs.ts";
import { dock, onStory, openPiece, picture, takes, tool } from "./support/takes.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const { storyDir, home } = workspace();
const settings = join(home, ".artdesign/pictures.json");
let mine: string;
test.beforeEach(() => {
  mine = realpathSync(mkdtempSync(join(tmpdir(), "e2e-pictures-")));
});
test.afterEach(() => {
  rmSync(mine, { recursive: true, force: true });
  rmSync(settings, { force: true });
});

test("a picture saved in a piece's folder is a take of it", async ({ page }) => {
  await onStory(async () => {
    const file = join(storyDir, "pack.json");
    const data = readPack(storyDir);
    data.assets["place.gate"] = { type: "atomic", kind: "image", prompt: "A broken gate." };
    writeFileSync(file, JSON.stringify(data));
    await openPiece(page, "assets:place.gate");
    await tool(page, "Make");
    await dock(page)
      .getByRole("radio", { name: /by hand/ })
      .click();
    await dock(page).getByText("Keep pictures in folders instead").click();
    await dock(page).getByLabel("Pictures folder").fill(storyDir);
    await dock(page).getByRole("button", { name: "Use this folder" }).click();
    await expect(dock(page).getByRole("alert")).toContainText("apart from the packs");
    await dock(page).getByLabel("Pictures folder").fill(mine);
    await dock(page).getByRole("button", { name: "Use this folder" }).click();
    await dock(page).getByRole("button", { name: "By mood" }).click();
    await dock(page)
      .getByRole("button", { name: /^1?\s*Write its folder/ })
      .click();
    await expect(dock(page).getByText("1 watching.txt")).toBeVisible();
    const piece = (await dock(page).locator(".folder-path .mono").textContent()) ?? "";
    expect(piece.startsWith(join(mine, STORY_ID))).toBe(true);
    expect(readdirSync(piece).sort()).toEqual([
      "1 watching.txt",
      "2 hungry.txt",
      "3 furious.txt",
      "attach",
      "results",
    ]);
    expect(readFileSync(join(piece, "1 watching.txt"), "utf8")).toMatch(/^A broken gate\./);

    // It may still be saving at first, and then it is a take of the mood its folder is for.
    const saved = join(piece, "results/2 hungry/Gemini 1.png");
    writeFileSync(saved, await picture("#543", 1920, 1080));
    await dock(page).getByRole("button", { name: "Refresh" }).click();
    await expect(dock(page).getByText("may still be saving")).toBeVisible();
    await page.waitForTimeout(3100);
    await dock(page).getByRole("button", { name: "Refresh" }).click();
    await expect(dock(page).getByText("1 picture came in")).toBeVisible();
    await tool(page, "Takes");
    await expect(takes(page)).toHaveText([/Take 1, Hungry/]);
    await expect(dock(page).getByText("The Hungry version")).toBeVisible();
    expect(existsSync(saved)).toBe(true);

    // One picture for every mood: it asks first, and nothing changes on a no.
    const said: string[] = [];
    page.once("dialog", (dialog) => {
      said.push(dialog.message());
      void dialog.dismiss();
    });
    await dock(page).getByRole("button", { name: "Use this take" }).click();
    await expect.poll(() => said).toEqual([expect.stringContaining("Hungry version")]);
    expect(readPack(storyDir).assets["place.gate"].file).toBeUndefined();

    // Saved while the page was closed, it is there when the piece opens.
    writeFileSync(
      join(piece, "results/1 watching/any name.png"),
      await picture("#875", 1920, 1080),
    );
    await page.waitForTimeout(3100);
    await page.reload();
    await tool(page, "Takes");
    await expect(takes(page)).toHaveText([/Take 1, Hungry/, /Take 2, Watching/]);
  });
});

test("one button writes a folder for each missing picture, after asking about folders made by hand", async ({
  page,
}) => {
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets["place.gate"] = { type: "atomic", kind: "image", prompt: "A broken gate." };
    data.assets["place.moor"] = { type: "atomic", kind: "image" };
    writeFileSync(join(storyDir, "pack.json"), JSON.stringify(data));
    await page.goto(`/?pack=${STORY_ID}`);
    const all = page.locator("details.folders");
    await all.getByText("Folders for missing pictures").click();
    await all.getByLabel("Pictures folder").fill(mine);
    await all.getByRole("button", { name: "Use this folder" }).click();
    const hand = join(mine, STORY_ID, "1 places", "1 gate");
    mkdirSync(join(hand, "results"), { recursive: true });
    await all.getByRole("button", { name: "Write them" }).click();
    await expect(all.getByText("1 places / 1 gate")).toBeVisible();
    expect(readdirSync(join(mine, STORY_ID))).toEqual(["1 places"]);
    await all.getByRole("button", { name: "Write new ones anyway" }).click();
    await expect(all.getByText(/folders? written/)).toBeVisible();
    await expect(all.getByText("Nobody has written what to make.")).toBeVisible();
    expect(readdirSync(join(mine, STORY_ID)).length).toBeGreaterThan(1);
    expect(readdirSync(hand)).toEqual(["results"]);
  });
});
