// Issue #1137: the two shadows of a painting, edited, saved and opened again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openRow, stage } from "./support/app.ts";
import { readSidecar } from "./support/packs.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();

const open = async (page: Page) => {
  await openRow(page, BASE_ID, "assets:bd.village", "bd.village");
  await stage(page).getByRole("button", { name: "Shadow studies" }).click();
};
const press = (page: Page, name: string | RegExp) =>
  stage(page).getByRole("button", { name }).click();
const opacity = (page: Page) => stage(page).getByRole("slider", { name: /Opacity/ });

test("Hungry and Furious are edited and saved apart, and reopen as they were", async ({ page }) => {
  const painting = () => readFileSync(join(ws.baseDir, "assets/bd.village.webp"));
  const before = painting();
  await open(page);

  // Furious stays unsaved while Hungry is saved.
  await press(page, "Furious");
  await opacity(page).fill("0.9");
  await press(page, /^Hungry/);
  await stage(page).getByRole("button", { name: "Point 2" }).press("Shift+ArrowRight");
  await opacity(page).fill("0.3");
  await press(page, "Save Hungry");
  await idle(page);
  await expect
    .poll(() => readSidecar(ws.baseDir).shadows?.["bd.village/hungry"]?.opacity)
    .toBe(0.3);
  expect(readSidecar(ws.baseDir).shadows?.["bd.village/furious"]).toBeUndefined();

  await press(page, /^Furious/);
  await expect(opacity(page)).toHaveValue("0.9");
  await press(page, "Save Furious");
  await idle(page);
  await expect
    .poll(() => readSidecar(ws.baseDir).shadows?.["bd.village/furious"]?.opacity)
    .toBe(0.9);

  await page.reload();
  await press(page, "Shadow studies");
  await stage(page).getByRole("button", { name: "Hungry", exact: true }).click();
  await expect(opacity(page)).toHaveValue("0.3");
  await expect(stage(page).getByTestId("shadow-shape")).toBeVisible();
  await press(page, "Furious");
  await expect(opacity(page)).toHaveValue("0.9");
  await page.screenshot({ path: test.info().outputPath("furious.png") });
  await press(page, "Watching");
  await expect(stage(page).getByTestId("shadow-shape")).toHaveCount(0);
  expect(painting()).toEqual(before);
});

// Issue #1138: the three exported as backdrops, compared, and shown on the TV.
test("exports three backdrops to compare, and leaves the pack as it was", async ({ page }) => {
  const files = [
    join(ws.baseDir, "pack.json"),
    join(ws.baseDir, "assets/bd.village.webp"),
    join(ws.baseDir, "gamefoundry.json"),
  ];
  await open(page);
  const exports = stage(page).getByRole("region", { name: "Exported backdrops" });
  const make = exports.getByRole("button", { name: "Export all three" });
  // The test above saved both shadows. An unsaved change holds the export back.
  await stage(page).getByRole("button", { name: "Hungry", exact: true }).click();
  await opacity(page).fill("0.8");
  await expect(make).toBeDisabled();
  await press(page, "Reset");
  const before = files.map((file) => readFileSync(file));
  await make.click();
  const large = exports.getByRole("img", { name: /^Exported/ });
  await expect(large).toHaveJSProperty("naturalWidth", 32);
  await expect(exports.getByRole("list").locator("img")).toHaveCount(3);
  const seen = [await large.getAttribute("src")];
  for (const step of ["Darker", "Darker", "Calmer", "Calmer"]) {
    await exports.getByRole("button", { name: step }).click();
    seen.push(await large.getAttribute("src"));
  }
  // There and back: each view is the very same picture, not one shadowed again.
  expect(seen[3]).toBe(seen[1]);
  expect(seen[4]).toBe(seen[0]);
  expect(new Set(seen).size).toBe(3);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    exports.getByRole("link", { name: "Download Watching" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("bd.village-watching.png");
  await make.click();
  await expect(make).toBeEnabled();
  await expect(large).toHaveAttribute("src", seen[0] as string);
  await page.screenshot({ path: test.info().outputPath("exports.png"), fullPage: true });
  expect(files.map((file) => readFileSync(file))).toEqual(before);
});

test("an exported backdrop goes to the TV preview", async ({ page }) => {
  await page.route("http://127.0.0.1:4787/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<script>
 window.addEventListener("message",e=>{
  if(e.data.type==="bt-arrival")document.body.textContent=e.data.image.type+" "+e.data.image.size;
 });
 parent.postMessage({type:"bt-arrival-ready",shows:"story-painting"},new URL(document.referrer).origin);
 </script><body></body>`,
    }),
  );
  await openRow(page, STORY_ID, "assets:bd.egans-end", "bd.egans-end");
  await stage(page).getByRole("button", { name: "Shadow studies" }).click();
  for (const mood of ["Hungry", "Furious"]) {
    await stage(page)
      .getByRole("button", { name: new RegExp(`^${mood}`) })
      .click();
    await press(page, `Save ${mood}`);
    await idle(page);
  }
  const exports = stage(page).getByRole("region", { name: "Exported backdrops" });
  await exports.getByRole("button", { name: "Export all three" }).click();
  await exports.getByRole("button", { name: "Darker" }).click();
  await exports.getByRole("button", { name: "Preview Hungry on the TV" }).click();
  await expect(page.frameLocator("iframe.arrival-tv").locator("body")).toContainText(
    /image\/png \d+/,
  );
});
