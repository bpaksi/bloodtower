// Issue #1251: one door for takes. Files come in by drop, paste or choice and change nothing else.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { DOT, easel, openPiece, picture, takes, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const pack = join(workspace().storyDir, "pack.json");
const id = "place.citadel";
const row = `assets:${id}`;

/** Hand the page files the way a drop or a paste does. */
const hand = (page: Page, type: "drop" | "paste", files: { name: string; data: string }[]) =>
  page.evaluate(
    ({ type, files }) => {
      const data = new DataTransfer();
      for (const file of files) {
        const bytes = Uint8Array.from(atob(file.data), (at) => at.charCodeAt(0));
        data.items.add(new File([bytes], file.name, { type: "image/png" }));
      }
      if (files.length === 0) data.setData("text/plain", "https://example.test/picture.png");
      const target = document.querySelector(".easel-stage") ?? document.body;
      const init = { bubbles: true, cancelable: true };
      if (type === "paste")
        target.dispatchEvent(new ClipboardEvent("paste", { ...init, clipboardData: data }));
      else {
        target.dispatchEvent(new DragEvent("dragover", { ...init, dataTransfer: data }));
        target.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: data }));
      }
    },
    { type, files },
  );

test("drop, paste and choose each add a take and change nothing else", async ({ page }) => {
  const before = readFileSync(pack);
  await openPiece(page, row);
  await view(page, "Create");
  const side = page.getByRole("complementary", { name: "Beside the piece" });
  const start = await takes(page).count();
  const red = (await picture("#a33")).toString("base64");

  await side
    .getByLabel("Choose a picture")
    .setInputFiles({ name: "chosen.png", mimeType: "image/png", buffer: DOT });
  await expect(takes(page)).toHaveCount(start + 1);
  await hand(page, "paste", [{ name: "image.png", data: red }]);
  await expect(takes(page)).toHaveCount(start + 2);
  await hand(page, "drop", [
    { name: "one.png", data: red },
    { name: "bad.png", data: btoa("not a picture") },
    { name: "two.png", data: red },
  ]);
  await expect(takes(page)).toHaveCount(start + 4);
  await expect(side.getByText("Added 2 takes.")).toBeVisible();
  await expect(side.getByRole("alert")).toContainText("bad.png: Choose a valid PNG, JPEG or WebP");
  await expect(takes(page).last()).toHaveAttribute("aria-pressed", "true");

  await hand(page, "drop", []);
  await expect(side.getByRole("alert")).toContainText("That was a link, not a file.");
  await hand(page, "paste", []);
  await expect(side.getByRole("alert")).toContainText("There is no picture to paste.");

  // A drop while looking at something else opens Create instead of leaving the app.
  await view(page, "Develop");
  await hand(page, "drop", [{ name: "late.png", data: red }]);
  await expect(side.getByRole("heading", { name: "Add a take" })).toBeVisible();
  await expect(easel(page)).toBeVisible();
  expect(readFileSync(pack)).toEqual(before);
});
