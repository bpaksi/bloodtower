// Issue #1339: the Tower connects from the header, and only when asked. The practice Tower only.
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { BASE_ID, REPO_ROOT, workspace } from "./support/workspace.ts";

/** The campfire: wolves and flickering doorways from 3 s, and the doorways end with it at 16 s. */
const CAMPFIRE = "/?pack=workshop#beat=campfire";
const workshop = join(workspace().packsRoot, "bloodtower-pack-workshop");
test.beforeAll(() => cpSync(join(REPO_ROOT, "packs/workshop"), workshop, { recursive: true }));
test.afterAll(() => rmSync(workshop, { recursive: true }));

// One Tower for the whole server: a test that fails must not leave it to the next one.
test.afterEach(async ({ request, baseURL }) => {
  // One test takes the fire sound away.
  cpSync(join(REPO_ROOT, "packs/workshop/ambient"), join(workshop, "ambient"), { recursive: true });
  const left = await request.post("/api/tower", {
    data: { action: "disconnect" },
    headers: { origin: String(baseURL) },
  });
  // 409: it was let go already.
  expect([200, 409]).toContain(left.status());
});

// The timeline has a row called Tower too.
const tower = (page: Page) => page.getByRole("button", { name: /^Tower \S/ }).first();
const panel = (page: Page) => page.getByRole("dialog", { name: "Tower" });
const connect = async (page: Page) => {
  await tower(page).click();
  await panel(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(tower(page)).toContainText("Practice Tower");
  await page.keyboard.press("Escape");
};
const disconnect = async (page: Page) => {
  await tower(page).click();
  await panel(page).getByRole("button", { name: "Disconnect" }).click();
  await expect(tower(page)).toContainText("Not connected");
};
type Asked = { at: number; action: string; clip?: string };
/** What a window asks of the Tower, with the seconds since its Play. */
const listen = (page: Page): Asked[] => {
  const asked: Asked[] = [];
  let play = 0;
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/api/tower")) return;
    const { action, clip } = request.postDataJSON() as { action: string; clip?: string };
    // Neither is a word to the Tower.
    if (action === "alive" || action === "stage") return;
    if (action === "play") play = Date.now();
    asked.push({ at: (Date.now() - play) / 1000, action, ...(clip ? { clip } : {}) });
  });
  return asked;
};
const words = (asked: Asked[]) => asked.map(({ action, clip }) => [action, clip].join(" ").trim());

test("connect, set the delay and the volume, and let go", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const tower = page.getByRole("button", { name: /^Tower/ });
  const asked = listen(page);
  await expect(tower).toContainText("Not connected");
  await tower.click();
  expect(asked).toEqual([]);
  const panel = page.getByRole("dialog", { name: "Tower" });
  await panel.getByRole("button", { name: "Connect" }).click();
  await expect(tower).toContainText("Calibrating");
  await expect(tower).toContainText("Practice Tower");

  // Another window knows at once, and it does not start over.
  const other = await page.context().newPage();
  await other.goto(`/?pack=${BASE_ID}`);
  await expect(other.getByRole("button", { name: /^Tower/ })).toContainText("Practice Tower");

  await panel.getByRole("slider", { name: /TV delay/ }).press("ArrowRight");
  await expect(panel.getByText("10 ms")).toBeVisible();
  await panel.getByLabel("Tower volume").selectOption("Medium");
  const file = join(workspace().home, ".artdesign", "tower.json");
  await expect
    .poll(() => JSON.parse(readFileSync(file, "utf8")))
    .toEqual({ delayMs: 10, volume: 1 });
  await page.screenshot({ path: test.info().outputPath("tower.png") });

  await panel.getByRole("button", { name: "Disconnect" }).click();
  await expect(tower).toContainText("Not connected");
  await expect(other.getByRole("button", { name: /^Tower/ })).toContainText("Not connected");
});

test("the header holds at the narrowest desk", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(`/?pack=${BASE_ID}`);
  await expect(page.getByRole("button", { name: /^Tower/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1200);
  await page.screenshot({ path: test.info().outputPath("tower-1200.png") });
});

test("the campfire plays on the Tower from the desk, to its end and the delay after it", async ({
  page,
}) => {
  // The beat is 16 s long and plays in full.
  test.setTimeout(60_000);
  await page.goto(CAMPFIRE);
  const timeline = page.getByRole("region", { name: "Timeline" });
  const asked = listen(page);
  // Where the picture is when each clip is due. The playhead was written some time ago, so that time is
  // added, and a clip says itself when it was due. What is left is the work of one frame, so the longest
  // frame is measured too.
  await page.evaluate(() => {
    const seen: Record<string, number> = { frame: 0 };
    Object.assign(window, { seen });
    let last = performance.now();
    const frame = (now: number) => {
      seen.frame = Math.max(seen.frame ?? 0, (now - last) / 1000);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    let written = 0;
    new MutationObserver(() => {
      written = performance.now();
    }).observe(document.body, { subtree: true, attributeFilter: ["aria-valuenow"] });
    const { fetch } = window;
    window.fetch = (url, init) => {
      const { action, clip, dueAt } = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      const at = document.querySelector('[aria-label="Playhead"]')?.getAttribute("aria-valuenow");
      if (clip) {
        const late = Date.now() - dueAt;
        seen[`${clip} late`] = late / 1000;
        seen[clip] = (Number(at) + performance.now() - written - late) / 1000;
      }
      // By the page's own clock: the test hears of a request later.
      if (clip || action === "restore") seen[`${clip ?? action} at`] = performance.now() / 1000;
      return fetch(url, init);
    };
  });
  await expect(timeline.getByText("Skipped: no Tower connected")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("no-tower.png") });
  await connect(page);
  await expect(timeline.getByText("Skipped: no Tower connected")).toHaveCount(0);
  asked.length = 0;

  // Looking, choosing and dragging send nothing.
  await timeline.locator('[data-clip="wolves"]').press("Enter");
  await page.getByRole("slider", { name: "Playhead" }).press("End");
  await page.getByRole("slider", { name: "Playhead" }).press("Home");
  expect(asked).toEqual([]);

  // Stopped before the clips: only its rest goes out.
  await timeline.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => words(asked)).toEqual(["play"]);
  await timeline.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => words(asked)).toEqual(["play", "rest"]);
  asked.length = 0;

  await page.request.post("/api/tower", {
    data: { action: "set", delayMs: 500 },
    headers: { origin: new URL(page.url()).origin },
  });
  await page.getByRole("slider", { name: "Playhead" }).press("Home");
  // From here on: loading the page is no part of this.
  await page.evaluate(() => {
    (window as unknown as { seen: Record<string, number> }).seen.frame = 0;
  });
  await timeline.getByRole("button", { name: "Play" }).click();
  await expect
    .poll(() => words(asked), { timeout: 30_000 })
    .toEqual(["play", "send wolves", "send doorways", "restore", "finish"]);
  // Both start at 3 s, and the Tower waits 0.5 s for the TV.
  const seen = await page.evaluate(
    () => (window as unknown as { seen: Record<string, number> }).seen,
  );
  const near = 0.3 + (seen.frame ?? 0);
  for (const clip of ["wolves", "doorways"]) {
    expect(Math.abs((seen[clip] ?? 0) - 3.5)).toBeLessThan(near);
    expect(seen[`${clip} late`]).toBeLessThanOrEqual(1);
  }
  // The doorways last 13 s. One that goes out late is put back on time, and lasts that much less. On a
  // slow computer the picture, and so this, can also take longer.
  const late = Math.max(0, seen["doorways late"] ?? 0);
  const lasted = (seen["restore at"] ?? 0) - (seen["doorways at"] ?? 0);
  expect(lasted).toBeGreaterThan(13 - late - near);
  expect(lasted).toBeLessThan(16);
  await tower(page).click();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Opening the page again sends nothing.
  asked.length = 0;
  await page.reload();
  await expect(tower(page)).toContainText("Practice Tower");
  expect(asked).toEqual([]);
  await disconnect(page);
});

test("a computer that stalls right at Pause still plays the rest on the Tower", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto(CAMPFIRE);
  await connect(page);
  const timeline = page.getByRole("region", { name: "Timeline" });
  const asked = listen(page);
  await timeline.getByRole("button", { name: "Play" }).click();
  const told = async () =>
    Number(await page.getByRole("slider", { name: "Playhead" }).getAttribute("aria-valuenow"));
  await expect.poll(told, { timeout: 15_000 }).toBeGreaterThan(300);
  // The picture goes on by 0.8 s that the desk never hears of.
  await timeline.getByRole("button", { name: "Stop" }).evaluate((button: HTMLButtonElement) => {
    const from = performance.now();
    while (performance.now() - from < 800);
    button.click();
  });
  await expect.poll(() => words(asked)).toEqual(["play", "rest"]);
  asked.length = 0;
  await timeline.getByRole("button", { name: "Play" }).click();
  await expect
    .poll(() => words(asked), { timeout: 15_000 })
    .toEqual(["play", "send wolves", "send doorways"]);
  await timeline.getByRole("button", { name: "Stop" }).click();
  await disconnect(page);
});

test("full-screen Play shows the desk's unsaved beat alone, and takes the Tower", async ({
  page,
}) => {
  // Two windows, and one plays full screen: a computer without a graphics card draws a frame a second.
  test.setTimeout(90_000);
  // Something for the TV to report.
  rmSync(join(workshop, "ambient/amb.campfire.m4a"));
  await page.goto(CAMPFIRE);
  await connect(page);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.locator('[data-clip="wolves"]').press("Enter");
  await page.keyboard.press("Delete");
  await expect(page.getByRole("button", { name: "Save the beat" })).toBeVisible();

  const coming = page.waitForEvent("popup");
  await timeline.getByRole("button", { name: "Full screen" }).click();
  const tv = await coming;
  const asked = listen(tv);
  await tv.setViewportSize({ width: 1280, height: 720 });
  const start = tv.getByRole("button", { name: "Play", exact: true });
  await expect(start).toBeEnabled();
  await tv.screenshot({ path: test.info().outputPath("before-play.png") });
  expect(asked).toEqual([]);
  await start.click();
  await expect(tv.getByRole("button")).toHaveCount(0);
  await expect(timeline.getByText("Playing in another window")).toBeVisible();
  // Due 3 s in. A computer that draws a frame a second can be too late for it, and then it is left out.
  await expect
    .poll(() => words(asked).slice(0, 2).join(", "), { timeout: 15_000 })
    .toMatch(/^play, (send|missed) doorways$/);
  // Paused at once: a picture of it playing can take a slow computer longer than the beat has left.
  await tv.keyboard.press("Space");
  await expect.poll(() => words(asked).at(-1), { timeout: 15_000 }).toBe("rest");
  // The author's copy is only read.
  await expect(page.getByRole("button", { name: "Save the beat" })).toBeVisible();
  // The fire sound was taken away above. The TV says so once it stands still, and the desk hears it.
  await expect(tv.getByRole("alert").first()).toContainText("amb.campfire");
  await tv.screenshot({ path: test.info().outputPath("paused.png") });
  await expect(page.getByText(/Full-screen Play: STAGE_/)).toBeVisible();
  await expect(timeline.getByText("Playing in another window")).toHaveCount(0);
  await tv.close();

  // A copy that is gone says so.
  const old = await page.context().newPage();
  await old.goto("/play?pack=workshop&beat=campfire&copy=artdesign.unsaved%20gone");
  await expect(old.getByRole("alert").first()).toContainText("unsaved copy is gone");
  await old.close();
  await disconnect(page);
});

test("the delay test flashes the window and the Tower, and stops", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await tower(page).click();
  await expect(panel(page).getByRole("button", { name: "Test the delay" })).toBeDisabled();
  await panel(page).getByRole("button", { name: "Connect" }).click();
  await expect(tower(page)).toContainText("Practice Tower");
  const coming = page.waitForEvent("popup");
  await panel(page).getByRole("button", { name: "Test the delay" }).click();
  const tv = await coming;
  const asked = listen(tv);
  await tv.getByRole("button", { name: "Start" }).click();
  // Looked for at every frame: it is white for a moment only.
  await tv.waitForFunction(() => document.querySelector(".delay-flash") !== null);
  await expect
    .poll(() => words(asked).slice(0, 3), { timeout: 10_000 })
    .toEqual(["play", "flash", "flash"]);
  await tv.screenshot({ path: test.info().outputPath("delay.png") });
  await tv.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => words(asked).at(-1)).toBe("rest");
  await tv.close();
  await panel(page).getByRole("button", { name: "Disconnect" }).click();
  await expect(tower(page)).toContainText("Not connected");
});
