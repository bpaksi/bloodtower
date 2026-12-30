// Issue #997: redo, a take from a file and drop-in from the Row studio and the drawer. None of them
// writes a `status` (decision 0008).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openList, openRow, openTab } from "./support/app.ts";
import { png, readManifest, readPack } from "./support/packs.ts";
import { picture } from "./support/takes.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const id = "portrait.hero-c";
const rowKey = `assets:${id}`;
const asset = (assetId: string) => readPack(ws.baseDir).assets[assetId];

/** Open the Studio drawer from the top bar. */
async function openStudio(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Missing \(\d+\)$/ }).click();
  await expect(page.getByRole("dialog", { name: "Studio" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

// Issue #1013: the Row studio sits under the focus editor. Every control in it is driven with the
// mouse here, at the 1440x900 viewport, with the editor open; the editor stays on screen and usable.

test("the focus editor stays on screen and usable over the Row studio", async ({ page }) => {
  const before = asset(id);
  const editor = await openRow(page, BASE_ID, rowKey, id);
  await expect(editor).toBeInViewport();
  await openTab(editor, "Media & Takes");
  const take = editor.getByLabel("New take file");
  await take.click();
  await expect(take).toBeFocused();
  await page.keyboard.type("x.webp");
  await expect(take).toHaveValue("x.webp");
  await expect(editor.getByRole("button", { name: "Add take" })).toBeEnabled();
  // Nothing is saved: the typed take is left unsubmitted.
  expect(asset(id)).toEqual(before);
});

test("redo leaves the asset with no file and keeps the take", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, rowKey, id);
  const studio = page.getByRole("region", { name: "Row studio" });
  await openTab(editor, "Media & Takes");
  const note = studio.getByLabel("Redo note");
  await note.click();
  await expect(note).toBeFocused();
  await page.keyboard.type("Too dark; light the face.");
  await expect(note).toHaveValue("Too dark; light the face.");
  await studio.getByRole("button", { name: "Redo" }).click();
  // The editor can still be scrolled back into view and used after the studio was.
  await editor.getByLabel("New take file").click();
  await expect(editor.getByLabel("New take file")).toBeFocused();
  await expect
    .poll(() => asset(id))
    .toEqual({
      type: "atomic",
      kind: "portrait",
      rejects: [`assets/${id}.webp`],
      redo: "Too dark; light the face.",
    });
  await idle(page);
});

test("a file named after the missing picture becomes its take", async ({ page }) => {
  await openList(page, BASE_ID);
  await openStudio(page);
  const panel = page.getByRole("region", { name: "Asset studio" });
  await panel.getByLabel("Add files").setInputFiles({
    name: `${id}.png`,
    mimeType: "image/png",
    buffer: await picture("#334455", 256, 256),
  });
  await expect(page.getByRole("region", { name: "Added files" })).toContainText(
    "1 added, 0 failed",
  );
  await expect
    .poll(() => asset(id))
    .toEqual({
      type: "atomic",
      kind: "portrait",
      // The second take of the asset: the first is in `rejects`.
      file: `portraits/${id}.2.png`,
      rejects: [`assets/${id}.webp`],
    });
  expect(existsSync(join(ws.baseDir, "portraits", `${id}.2.png`))).toBe(true);
  // Compile on save put the new take in the runtime pack.
  await expect.poll(() => readManifest(ws.packsDir, BASE_ID)?.assets?.[id]?.file).toMatch(/\.png$/);
  await idle(page);
});

test("a dropped file is added to the pack", async ({ page }) => {
  await openList(page, BASE_ID);
  await openStudio(page);
  const drop = page.getByRole("region", { name: "Drop files" });
  await drop.locator('input[type="file"]').setInputFiles({
    name: "e2e-drop.png",
    mimeType: "image/png",
    buffer: png(),
  });
  const item = drop.getByRole("group", { name: "e2e-drop.png" });
  await expect(item.getByLabel("Id")).toHaveValue("e2e-drop");
  await item.getByRole("button", { name: "Add to pack" }).click();
  await expect
    .poll(() => asset("e2e-drop"))
    .toEqual({ type: "atomic", kind: "image", file: "images/e2e-drop.png" });
  expect(existsSync(join(ws.baseDir, "images", "e2e-drop.png"))).toBe(true);
  await idle(page);
});
