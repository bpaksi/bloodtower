// Driving the Gamefoundry page: open a pack (and a row's focus editor), and wait for a write to end.
import { expect, type Locator, type Page } from "@playwright/test";

/** Open `pack` with `row`'s focus editor, and wait for that editor. */
export async function openRow(
  page: Page,
  pack: string,
  rowKey: string,
  id: string,
): Promise<Locator> {
  await page.goto(`/?pack=${encodeURIComponent(pack)}&row=${encodeURIComponent(rowKey)}`);
  const editor = page.getByRole("complementary", { name: `Editor: ${id}` });
  await expect(editor).toBeVisible();
  return editor;
}

/** Wait until no write is running: the Compile button reads "Compile" again and is enabled. */
export async function idle(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Compile", exact: true })).toBeEnabled();
}
