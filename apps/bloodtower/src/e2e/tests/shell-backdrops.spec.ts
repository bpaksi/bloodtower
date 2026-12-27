import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  finishTowerList,
  installSessionSocketHook,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act } from "./support/device.ts";
import { type Pixels, pixelsOf } from "./support/pixels.ts";

/**
 * The backgrounds of the landing page and of the TV's startup screens are beats of the base pack
 * (#1330, #1331). The fixture's painting is flat colours, so what an effect does is seen in the
 * drawn pixels. The page's clock is the test's, so 80 s take no 80 s.
 */
test.describe.configure({ mode: "parallel" });

const PAINTING = { width: 1920, height: 1080 };
/** Of the fixture's painting, in its own pixels. */
const WINDOW = { x: 1320, y: 284, width: 40, height: 76 };
const LETTERING = { x: 410, y: 850, width: 1100, height: 100 };
const LANDING_FAULT = "The landing picture could not be read (BT-LANDING-LOAD).";

type Box = { x: number; y: number; width: number; height: number };
type Clip = { id: string; track: string; strength?: number };
type Manifest = {
  assets: Record<string, { clips?: Clip[]; file?: string }>;
  beats: { base: { beat: string }[] };
};
const MANIFEST = "**/packs/base/manifest.json";

/** The page gets the base pack with a change. */
const withPack = (page: Page, edit: (pack: Manifest) => void) =>
  page.route(MANIFEST, async (route) => {
    const response = await route.fetch();
    const pack = (await response.json()) as Manifest;
    edit(pack);
    await route.fulfill({ response, json: pack });
  });

/**
 * Of the landing's effects only these show. One light always stays, of no strength when it is not
 * asked for, so each picture is drawn the same way.
 */
const only =
  (...ids: string[]) =>
  (pack: Manifest) => {
    const beat = pack.assets["beat.landing"];
    if (!beat?.clips) throw new Error("The fixture has no beat.landing.");
    beat.clips = beat.clips
      .filter((clip) => clip.track === "picture" || clip.id === "window" || ids.includes(clip.id))
      .map((clip) =>
        clip.id === "window" && !ids.includes("window") ? { ...clip, strength: 0 } : clip,
      );
  };

/** The player has all its files and drew. A beat that takes over another lies over it for a moment. */
const drawn = (page: Page) =>
  expect(page.locator(".bt-shell-backdrop .stage-living[data-drawn]").last()).toBeVisible({
    timeout: 20_000,
  });

/** Shows the background alone, as it is without the words and the shade that lie over it. */
const bare = (page: Page) =>
  page.addStyleTag({
    content:
      ".bt-title-shell { visibility: hidden !important } .bt-title-backdrop::after { display: none !important }",
  });

/** This browser has no graphics card, and the background is to move all the same. */
const drawAnyway = (page: Page) =>
  page.addInitScript(() => Object.assign(window, { __btDrawWithoutCard: true }));

/** The page's time stops right after it opens, so a slow test browser changes nothing. */
const openLanding = async (page: Page) => {
  await drawAnyway(page);
  await page.clock.install();
  await page.goto("/");
  await standStill(page);
  await expect(page.locator('[data-screen="title"]')).toBeVisible();
};

/** The page's time stops, 3 s on from now: less than a page waits for its base pack (BASE_PACK_WAIT_MS). */
const standStill = async (page: Page) =>
  page.clock.pauseAt(await page.evaluate(() => Date.now() + 3_000));

/** Draws frame by frame until the player shows its first picture. */
const untilDrawn = async (page: Page) => {
  await expect(async () => {
    await page.clock.runFor(50);
    await expect(page.locator(".bt-shell-backdrop .stage-living[data-drawn]")).not.toHaveCount(0, {
      timeout: 100,
    });
  }).toPass({ timeout: 20_000 });
};

/** Then it goes on by this much. The jump draws an old frame; the few after it draw the new one. */
const goOn = async (page: Page, ms: number) => {
  await page.clock.fastForward(ms);
  await page.clock.runFor(60);
};

const shot = async (page: Page): Promise<Pixels> => pixelsOf(page, await page.screenshot());

/** The stone right of the window, which its light falls on. */
const STONE = { ...WINDOW, x: WINDOW.x + 50 };

/** Where a box of the painting is on the page. */
const onPage = async (page: Page, box: Box): Promise<Box> => {
  const stage = await page.locator(".bt-shell-stage").boundingBox();
  if (!stage) throw new Error("The background has no box.");
  const scale = stage.width / PAINTING.width;
  return {
    x: stage.x + box.x * scale,
    y: stage.y + box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  };
};

const grown = (box: Box, by: number): Box => ({
  x: box.x - by,
  y: box.y - by,
  width: box.width + by * 2,
  height: box.height + by * 2,
});

/** The greatest change inside a box of the page and the greatest outside it, of 255. */
const changes = (one: Pixels, two: Pixels, width: number, box: Box) => {
  const most = { inside: 0, outside: 0 };
  for (let at = 0; at < one.length; at += 4) {
    const x = (at / 4) % width;
    const y = Math.floor(at / 4 / width);
    const inside =
      x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height
        ? "inside"
        : "outside";
    for (let part = 0; part < 3; part += 1) {
      most[inside] = Math.max(
        most[inside],
        Math.abs((one[at + part] ?? 0) - (two[at + part] ?? 0)),
      );
    }
  }
  return most;
};

/** The middle of what changed, a greater change weighing more. */
const middleOfChange = (one: Pixels, two: Pixels, width: number) => {
  const sum = { x: 0, y: 0, weight: 0 };
  for (let at = 0; at < one.length; at += 4) {
    const change = Math.abs((one[at] ?? 0) - (two[at] ?? 0));
    if (change < 3) continue;
    sum.x += ((at / 4) % width) * change;
    sum.y += Math.floor(at / 4 / width) * change;
    sum.weight += change;
  }
  return { x: sum.x / sum.weight, y: sum.y / sum.weight };
};

/** The mean of red, green and blue over a box of the page. */
const brightness = (pixels: Pixels, width: number, box: Box): number => {
  let sum = 0;
  let count = 0;
  for (let y = Math.ceil(box.y); y < Math.floor(box.y + box.height); y += 1) {
    for (let x = Math.ceil(box.x); x < Math.floor(box.x + box.width); x += 1) {
      const at = (y * width + x) * 4;
      sum += (pixels[at] ?? 0) + (pixels[at + 1] ?? 0) + (pixels[at + 2] ?? 0);
      count += 3;
    }
  }
  expect(count).toBeGreaterThan(0);
  return sum / count;
};

const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
];

for (const size of SIZES) {
  test(`the landing's effects lie on the paint at ${size.width}x${size.height}`, {
    tag: "@desktop-only",
  }, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ baseURL, viewport: size });
    try {
      const draw = async (...ids: string[]) => {
        const page = await context.newPage();
        await withPack(page, only(...ids));
        await openLanding(page);
        await bare(page);
        await untilDrawn(page);
        await goOn(page, 3_000);
        const pixels = await shot(page);
        const place = {
          window: await onPage(page, WINDOW),
          lettering: await onPage(page, LETTERING),
          stage: await onPage(page, { x: 0, y: 0, ...PAINTING }),
        };
        await page.close();
        return { pixels, place };
      };

      const still = await draw();
      const light = await draw("window");
      const mist = await draw("far-mist", "near-mist");
      const { window, lettering, stage } = still.place;
      const scale = stage.width / PAINTING.width;

      const lit = changes(light.pixels, still.pixels, size.width, grown(window, 130 * scale));
      expect(lit.inside).toBeGreaterThan(4);
      expect(lit.outside).toBeLessThanOrEqual(2);
      // The middle of all it changes is the middle of the window, so it has not slid off it.
      const middle = middleOfChange(light.pixels, still.pixels, size.width);
      expect(Math.abs(middle.x - window.x - window.width / 2)).toBeLessThan(12 * scale);
      expect(Math.abs(middle.y - window.y - window.height / 2)).toBeLessThan(12 * scale);

      const valley = { ...stage, y: stage.y + stage.height * 0.47, height: stage.height };
      const fog = changes(mist.pixels, still.pixels, size.width, valley);
      expect(fog.inside).toBeGreaterThan(4);
      expect(fog.outside).toBeLessThanOrEqual(2);
      if (size.width > size.height) {
        // The lettering stands in front of the mist.
        const word = grown(lettering, -6 * scale);
        expect(
          Math.abs(
            brightness(mist.pixels, size.width, word) - brightness(still.pixels, size.width, word),
          ),
        ).toBeLessThan(1.5);
      }
    } finally {
      await context.close();
    }
  });
}

test("the crown and the lettering are whole on a 4:3 iPad, and are the pack's on an upright one", {
  tag: "@desktop-only",
}, async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const strip = (page: Page) =>
    page
      .locator(".bt-title-page")
      .evaluate((element) => getComputedStyle(element, "::after").backgroundImage);
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 768 } });
  try {
    const wide = await context.newPage();
    await openLanding(wide);
    await untilDrawn(wide);
    await bare(wide);
    const word = await onPage(wide, LETTERING);
    expect(word.x).toBeGreaterThan(0);
    expect(word.x + word.width).toBeLessThan(1024);
    const pixels = await shot(wide);
    const inch = { ...word, y: word.y + 10, height: word.height - 20, width: 12 };
    for (const x of [word.x + 4, word.x + word.width - 16]) {
      expect(brightness(pixels, 1024, { ...inch, x })).toBeGreaterThan(150);
    }

    await wide.close();
    const upright = await context.newPage();
    await upright.setViewportSize({ width: 820, height: 1180 });
    await openLanding(upright);
    await untilDrawn(upright);
    const painting = await upright.locator(".bt-shell-stage > img").getAttribute("src");
    expect(painting).toContain("/packs/base/");
    expect(await strip(upright)).toContain(painting ?? "none");
    // The fixture's lettering is a plain pale bar. The shipped painting has none so low.
    const picture = await shot(upright);
    const bar = { x: 300, y: 1180 - 820 * 0.36 + 150, width: 200, height: 60 };
    let pale = 0;
    for (let y = Math.round(bar.y - 60); y < 1180; y += 1) {
      const at = (y * 820 + 400) * 4;
      if ((picture[at] ?? 0) > 200 && (picture[at + 2] ?? 0) > 160) pale += 1;
    }
    expect(pale).toBeGreaterThan(30);

    await upright.close();
    const missing = await context.newPage();
    await missing.setViewportSize({ width: 820, height: 1180 });
    await withPack(missing, (pack) => {
      pack.beats.base = pack.beats.base.filter((one) => one.beat !== "shell.landing");
    });
    await openLanding(missing);
    await expect(missing.locator('.bt-shell-backdrop[data-shell="missing"]')).toHaveCount(1);
    expect(await strip(missing)).toBe("none");
    await expect(missing.locator(".bt-shell-missing")).toBeVisible();
  } finally {
    await context.close();
  }
});

const FAULTS: {
  name: string;
  spoil: (page: Page) => Promise<unknown>;
  code: string;
  faultText: string;
  boardCode: string;
}[] = [
  {
    name: "no base pack",
    spoil: (page) => page.route(MANIFEST, (route) => route.fulfill({ status: 404, body: "" })),
    code: "shell-backdrop-load",
    faultText: LANDING_FAULT,
    boardCode: "BT-SHELL-LOAD",
  },
  {
    name: "a broken base pack",
    spoil: (page) => page.route(MANIFEST, (route) => route.fulfill({ body: "{ not json" })),
    code: "shell-backdrop-load",
    faultText: LANDING_FAULT,
    boardCode: "BT-SHELL-LOAD",
  },
  {
    name: "a base pack that never answers",
    spoil: (page) => page.route(MANIFEST, () => {}),
    code: "shell-backdrop-load",
    faultText: LANDING_FAULT,
    boardCode: "BT-SHELL-LOAD",
  },
  {
    name: "a painting that does not load",
    spoil: (page) => page.route("**/packs/base/**/painting.shell.webp", (route) => route.abort()),
    code: "shell-backdrop-load",
    faultText: LANDING_FAULT,
    boardCode: "BT-SHELL-LOAD",
  },
  {
    name: "a base pack from before these beats",
    spoil: (page) =>
      withPack(page, (pack) => {
        pack.beats.base = pack.beats.base.filter((one) => !one.beat.startsWith("shell."));
      }),
    code: "shell-backdrop-none",
    faultText: "Base pack has no landing beat (BT-LANDING-NONE).",
    boardCode: "BT-SHELL-NONE",
  },
];

for (const { name, spoil, code, faultText, boardCode } of FAULTS) {
  test(`${name}: the landing shows its warning replacement and opens the game`, {
    tag: "@desktop-only",
  }, async ({ page }) => {
    const logged: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") logged.push(request.postData() ?? "");
    });
    await spoil(page);
    await page.goto("/");
    // The page never waits for its background.
    await page.locator('[data-action="sound"]').click();
    await page.locator("[data-sound-dialog]").getByRole("button", { name: "Continue" }).click();

    const backdrop = page.locator(".bt-shell-backdrop");
    await expect(backdrop).toHaveAttribute("data-shell", "missing", { timeout: 15_000 });
    await expect(page.locator(".bt-shell-missing")).toBeVisible();
    await expect(page.locator(".bt-title-fault")).toHaveText([faultText]);
    // It covers no words and no button, whatever the page's shape.
    for (const [width, height] of [
      [1440, 900],
      [820, 1180],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      const fault = await page.locator(".bt-title-fault").boundingBox();
      if (!fault) throw new Error("The error has no box.");
      for (const words of await page.locator(".bt-title-shell > *").all()) {
        const box = await words.boundingBox();
        if (!box) continue;
        const apart =
          fault.x >= box.x + box.width ||
          box.x >= fault.x + fault.width ||
          fault.y >= box.y + box.height ||
          box.y >= fault.y + fault.height;
        expect(apart, `${width}x${height}`).toBe(true);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => logged.filter((body) => body.includes(code)).length).toBe(1);
    await page.getByRole("link", { name: /Story board/i }).click();
    await expect(page).toHaveURL(/\/board$/);
    await expect(page.locator(".bt-board-backdrop .bt-shell-missing")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator(".bt-board-backdrop .bt-shell-missing-message")).toContainText(
      boardCode,
    );
  });
}

test("the figure passes at 8 s and again 80 s later, whatever the page is resized to", {
  tag: "@desktop-only",
}, async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } });
  try {
    const page = await context.newPage();
    await withPack(page, only("figure"));
    await openLanding(page);
    await untilDrawn(page);
    await bare(page);

    const glass = async () =>
      brightness(await shot(page), page.viewportSize()?.width ?? 0, await onPage(page, WINDOW));
    let at = 0;
    const seenAt = async (seconds: number) => {
      await goOn(page, (seconds - at) * 1000);
      at = seconds;
      return glass();
    };
    const empty = await seenAt(1);

    expect(empty - (await seenAt(13))).toBeGreaterThan(15);
    // Between two passes there is nobody, so it does not come sooner either.
    for (const seconds of [23, 33, 40]) {
      expect(Math.abs(empty - (await seenAt(seconds)))).toBeLessThan(2);
    }
    await page.setViewportSize({ width: 1180, height: 820 });
    for (const seconds of [53, 63, 73, 83]) {
      expect(Math.abs(empty - (await seenAt(seconds)))).toBeLessThan(6);
    }
    expect(empty - (await seenAt(93))).toBeGreaterThan(15);
  } finally {
    await context.close();
  }
});

test("without a graphics card the landing is its painting, and draws nothing", {
  tag: "@desktop-only",
}, async ({ page }) => {
  const logged: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") logged.push(request.postData() ?? "");
  });
  // The computer that runs this may have one.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/");
  const painting = page.locator(".bt-shell-stage > img");
  await expect(painting).toBeVisible();
  await expect
    .poll(() => painting.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await expect
    .poll(() => logged.filter((body) => body.includes("shell-backdrop-still")).length)
    .toBe(1);
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.locator(".bt-title-fault")).toHaveCount(0);
});

test("under reduced motion the landing stands still, with its lights on", {
  tag: "@desktop-only",
}, async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await openLanding(page);
    await untilDrawn(page);
    await bare(page);
    const one = await shot(page);
    await goOn(page, 13_000);
    const two = await shot(page);
    expect(changes(one, two, 1280, { x: 0, y: 0, width: 1280, height: 720 }).inside).toBe(0);
  } finally {
    await context.close();
  }
});

test(
  "the TV's background is dim, flares once as the Tower connects, and never goes blank",
  {
    tag: "@desktop-only",
  },
  async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const session = await startAcceptanceHost(testInfo, { seed: "shell-backdrops-1331" });
    const contexts: BrowserContext[] = [];
    const open = async (width: number, height: number, hasTouch = false) => {
      const context = await browser.newContext({
        baseURL: session.baseURL,
        viewport: { width, height },
        hasTouch,
      });
      contexts.push(context);
      return context.newPage();
    };
    try {
      const board = await open(1920, 1080);
      await drawAnyway(board);
      // After every change of the page: is a startup screen without its painting, and how many
      // canvases are there.
      await board.addInitScript(() => {
        const seen = { blank: 0, canvases: 0 };
        Object.assign(window, { btSeen: seen });
        let shown = false;
        new MutationObserver(() => {
          const backdrop = document.querySelector(".bt-board-backdrop .bt-shell-backdrop");
          const image = backdrop?.querySelector("img");
          const painted = Boolean(image?.complete && image.naturalWidth > 0);
          if (backdrop && shown && !painted) seen.blank += 1;
          shown ||= painted;
          seen.canvases = Math.max(seen.canvases, document.querySelectorAll("canvas").length);
        }).observe(document, { subtree: true, childList: true, attributes: true });
      });
      await board.clock.install();
      await board.goto("/board");
      const backdrop = board.locator(".bt-board-backdrop");
      await expect(backdrop).toHaveAttribute("data-tower-glow", "dim");
      await standStill(board);
      await untilDrawn(board);
      // The Tower's dialog lies over the lit window, so what stands on the page is left out.
      const words = await board.addStyleTag({
        content: ".bt-startup-stage { visibility: hidden !important }",
      });
      const lightNow = async () =>
        brightness(await shot(board), board.viewportSize()?.width ?? 0, await onPage(board, STONE));
      const dim = await lightNow();

      // The lettering of the painting stays under the dark foot of the page, not behind the dialogs.
      const page = await shot(board);
      const foot = { x: 1100, y: 900, width: 380, height: 40 };
      expect(brightness(page, 1920, foot)).toBeLessThan(20);

      const pad = await open(768, 1024, true);
      await installSessionSocketHook(pad);
      await pad.goto(`/join?code=${session.host.joinCode}`);
      await expect(pad).toHaveURL(/\/device/);
      const main = pad.locator("main.bt-device");
      await expect(main).toHaveAttribute("data-screen", "base-board", { timeout: 20_000 });
      await act(pad, "base-board-done", "board-set-up");
      await expect(main).toHaveAttribute("data-screen", "tower-choice", { timeout: 20_000 });
      await act(pad, "tower-connect", "confirm");
      await act(pad, "tower-connect", "tower-connect");
      await expect(backdrop).toHaveAttribute("data-tower-glow", "flare");
      await untilDrawn(board);
      const sent = session.tower.sent().length;
      // The flare, 0.3 to 1.8 s into its beat, and then the idle beat, all by itself.
      await goOn(board, 800);
      const flare = await lightNow();
      expect(flare).toBeGreaterThan(dim + 5);
      // Its end is seen by a drawn frame, and the idle beat fades in from there.
      for (const ms of [2_000, 1_000]) await goOn(board, ms);
      const idle = await lightNow();
      expect(idle).toBeGreaterThan(dim + 1);
      expect(idle).toBeLessThan(flare - 2);

      // Another size is no second flare.
      await board.setViewportSize({ width: 1600, height: 900 });
      for (const ms of [300, 500, 500]) {
        await goOn(board, ms);
        expect(await lightNow()).toBeLessThan(flare - 2);
      }
      // The background only shows. It sends the Tower nothing.
      expect(session.tower.sent()).toHaveLength(sent);
      await words.evaluate((style) => (style as HTMLStyleElement).remove());
      await board.clock.resume();
      await finishTowerList(pad);

      // The iPad goes on, and the TV with it.
      await setSoundAndKeep(pad);
      await expect(board.locator("main.bt-board")).toHaveAttribute("data-screen", /.+/);
      await drawn(board);
      const seen = await board.evaluate(
        () => (window as unknown as { btSeen: { blank: number; canvases: number } }).btSeen,
      );
      expect(seen.blank).toBe(0);
      // One beat fades out under the next, and nothing is left behind.
      expect(seen.canvases).toBeLessThanOrEqual(3);
      await expect(board.locator("canvas")).toHaveCount(1);

      // A page that loads again finds the Tower there, and does not flare.
      await board.reload();
      await expect(backdrop).toHaveAttribute("data-tower-glow", "ready");
      await drawn(board);
      await expect(board.locator(".bt-shell-backdrop")).toHaveAttribute("data-beat", "shell.idle");

      // The Tower is lost: first the game's own "Tower lost", then the table without it.
      session.tower.loseConnection();
      await expect(main).toHaveAttribute("data-screen", "pause", { timeout: 20_000 });
      await pad.locator('button[data-pause-ask="go-on-without"]').click();
      await pad.getByRole("button", { name: "Go on without" }).click();
      await expect(backdrop).toHaveAttribute("data-tower-glow", "dim");
      await expect(board.locator(".bt-shell-backdrop")).toHaveAttribute(
        "data-beat",
        "shell.waiting",
      );
    } finally {
      for (const context of contexts) await context.close();
      await session.host.close();
    }
  },
);
