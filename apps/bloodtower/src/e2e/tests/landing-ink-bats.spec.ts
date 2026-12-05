import { expect, type Page, test } from "@playwright/test";

// Ink bats on the title page (#877). The bats are CSS keyframes on SVG groups, started by a
// timer after 25 s. Playwright's fake clock jumps the timers; the animations themselves run
// on the browser clock, so a test pauses them at their start to read a position.

type BatPath = {
  id: string;
  durationS: number;
  bezierNormalized: number[][];
  scaleByU: [number, number][];
};
type BatsJson = { paths: BatPath[] };

const HERO = { width: 1920, height: 1080 } as const;
// The hero crop of .bt-title-backdrop: cover, left top; 72% center at 3 / 4 or narrower.
const crop = (width: number, height: number) => {
  const scale = Math.max(width / HERO.width, height / HERO.height);
  const portrait = width / height <= 3 / 4;
  return {
    scale,
    x: (width - HERO.width * scale) * (portrait ? 0.72 : 0),
    y: (height - HERO.height * scale) * (portrait ? 0.5 : 0),
  };
};

const layer = (page: Page) => page.locator("[data-ink-bats]");

/** Move the fake clock until the first bat is in the air (the scheduler starts after the paths load). */
async function untilBat(page: Page) {
  await expect(async () => {
    await page.clock.fastForward(5_000);
    await expect(layer(page)).toHaveCount(1, { timeout: 250 });
  }).toPass({ timeout: 20_000 });
}

const openTitle = async (page: Page) => {
  await page.goto("/");
  await expect(page.locator('[data-screen="title"]')).toBeVisible();
};

const batAnimations = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a instanceof CSSAnimation && a.animationName.startsWith("bt-bat-"))
      .map((a) => ({ name: (a as CSSAnimation).animationName, state: a.playState })),
  );

test.describe("title page ink bats", { tag: "@desktop-only" }, () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
  });

  test("a bat crosses the sky with CSS animations and never takes a click", async ({ page }) => {
    await openTitle(page);
    await expect(layer(page)).toHaveCount(0);
    await untilBat(page);

    const stage = layer(page);
    await expect(stage).toHaveCSS("pointer-events", "none");
    await expect(stage).toHaveAttribute("aria-hidden", "true");
    const names = (await batAnimations(page)).map((a) => a.name).sort();
    const id = (await stage.getAttribute("data-bat-path")) ?? "";
    expect(names).toEqual(
      [`bt-bat-${id}-fade`, `bt-bat-${id}-flap`, `bt-bat-${id}-move`, "bt-bat-bob"].sort(),
    );
    expect((await batAnimations(page)).every((a) => a.state === "running")).toBe(true);
    // The bats sit above the painting and under the window glow.
    await expect(page.locator(".bt-title-backdrop > .bt-title-window-glow")).toHaveCount(4);
    await expect(page.locator("[data-ink-bats-tower]")).toHaveCount(id === "turn" ? 0 : 1);

    // One bat at a time, and it lands: the layer unmounts when the flight is over.
    await expect(page.locator("[data-bat]")).toHaveCount(1);
    await expect(async () => {
      await page.clock.fastForward(5_000);
      await expect(layer(page)).toHaveCount(0, { timeout: 250 });
    }).toPass({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/$/);
  });

  test("the bat is registered with hero.webp at every crop", async ({ page }) => {
    const json = (await (await page.request.get("/landing/bats.json")).json()) as BatsJson;
    const sizes = [
      { width: 1920, height: 1080 },
      { width: 1440, height: 900 },
      { width: 1180, height: 820 },
      { width: 820, height: 1180 },
    ];
    for (const size of sizes) {
      await page.setViewportSize(size);
      await openTitle(page);
      await untilBat(page);
      // Hold every animation at its first frame: the bat sits on the path start.
      await page.evaluate(() => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 0;
        }
      });
      const id = (await layer(page).getAttribute("data-bat-path")) ?? "";
      const path = json.paths.find((p) => p.id === id);
      const start = path?.bezierNormalized[0];
      const scaleAtStart = path?.scaleByU[0]?.[1];
      expect(start && scaleAtStart, `path ${id} in bats.json`).toBeTruthy();
      if (!start || !scaleAtStart) continue;

      const { scale, x, y } = crop(size.width, size.height);
      // The stage is the painting: the size and place of a `cover` background.
      const stageBox = await page.locator(".bt-title-bats-stage").boundingBox();
      expect(stageBox?.width ?? 0).toBeCloseTo(HERO.width * scale, 0);
      expect(stageBox?.height ?? 0).toBeCloseTo(HERO.height * scale, 0);
      expect(stageBox?.x ?? 1e9).toBeCloseTo(x, 0);
      expect(stageBox?.y ?? 1e9).toBeCloseTo(y, 0);

      // The bat's anchor (its body centre) sits on the path start, drawn at half the path scale.
      // Only y moves in a flight's own jitter (10 hero px).
      const anchor = await page.locator(".bt-bat").evaluate((el) => {
        const m = (el as unknown as SVGGraphicsElement).getScreenCTM();
        return { x: m?.e ?? Number.NaN, y: m?.f ?? Number.NaN, a: m?.a ?? Number.NaN };
      });
      expect(anchor.x, `${id} x at ${size.width}`).toBeCloseTo(
        (start[0] ?? 0) * HERO.width * scale + x,
        0,
      );
      expect(
        Math.abs(anchor.y - ((start[1] ?? 0) * HERO.height * scale + y)),
        `${id} y at ${size.width}`,
      ).toBeLessThanOrEqual(10 * scale + 1);
      expect(anchor.a, `${id} size at ${size.width}`).toBeCloseTo(scaleAtStart * 0.5 * scale, 1);
    }
  });

  for (const failure of [
    { name: "paths", file: "**/landing/bats.json", code: "bats-load" },
    { name: "art", file: "**/landing/bats/tower-mask.png", code: "bats-art" },
  ]) {
    test(`bat ${failure.name} that fail to load reach the host log`, async ({ page }) => {
      await page.route(failure.file, (route) => route.fulfill({ status: 404, body: "" }));
      const logged = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/log" &&
          (response.request().postData() ?? "").includes(`"${failure.code}"`),
      );
      await openTitle(page);
      expect((await logged).status()).toBe(204);
    });
  }

  test("prefers-reduced-motion: reduce means no bat motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pathsRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/landing/bats.json")) pathsRequests.push(request.url());
    });
    await openTitle(page);
    await expect(page.locator(".bt-title-window-glow").first()).toBeAttached();
    await page.clock.fastForward(10 * 60_000);
    await expect(layer(page)).toHaveCount(0);
    await expect(page.locator("[data-ink-bats-tower]")).toHaveCount(0);
    expect(await batAnimations(page)).toEqual([]);
    // Nothing is even loaded for the bats.
    expect(pathsRequests).toEqual([]);

    // Turn motion back on: the bats start (so the check above was not vacuous).
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await untilBat(page);

    // Turn it off during a flight: the bat goes at once.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(layer(page)).toHaveCount(0);
    expect(await batAnimations(page)).toEqual([]);
  });
});
