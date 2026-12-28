import { expect, type Page, test } from "@playwright/test";
import { TEST_SEAT_TOGETHER, TEST_TOWER_WARDEN } from "../../engine/loops/chapter/playState.ts";
import { dealTower } from "../../engine/loops/tower/deal.ts";
import { TOWER_TUNING } from "../../engine/loops/tower/fixtures.ts";
import {
  attackAll,
  chooseButton,
  closeAll,
  type Game,
  shoot,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain, holdsFor } from "./support/device.ts";
import {
  beds,
  canvases,
  drawWithoutCard,
  livePacks,
  victoryOfStepsPacks,
} from "./support/livePacks.ts";

/**
 * The Tower's living rooms (#1411, #1412) through the real host, in Chromium and WebKit: a level's
 * own beat behind its floor plan, a foe standing in it, and the Warden over the whole TV. The Tomb's
 * are in `c4-tomb.spec.ts`.
 */

const AT_THE_TOWER = "~test-event:none~test-at:N-tower-scar-desert";

let packs: Awaited<ReturnType<typeof livePacks>>;
test.beforeAll(async () => {
  packs = await livePacks();
});
test.afterAll(() => packs?.remove());

const press = (pad: Page, verb: string) =>
  deviceMain(pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);
const live = (board: Page, beat: string) =>
  board.locator(`[data-live-picture="${beat}"][data-live="playing"] [data-timeline]`);

const guardFirst = (): string => {
  for (let i = 0; i < 20_000; i += 1) {
    const seed = `live-guard${i}${AT_THE_TOWER}`;
    if (dealTower(`${seed}${TEST_SEAT_TOGETHER}:tower`, TOWER_TUNING).levels[0]?.[0] === "guard") {
      return seed;
    }
  }
  throw new Error("No seed deals a guard behind the first door.");
};

/** The fight is won and its end is on the TV. */
const untilVictory = async (game: Game, within: string): Promise<void> => {
  const victory = game.board.locator(`.bt-stage-layer[data-beat="battle.victory"] ${within}`);
  await expect
    .poll(
      async () => {
        if ((await victory.count()) === 0) tick(game, 1_000);
        return victory.count();
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe(1);
};

const start = async (
  ...[browser, testInfo, options]: Parameters<typeof startGame>
): Promise<Game> => {
  const game = await startGame(browser, testInfo, {
    onBoard: drawWithoutCard,
    packsDir: packs.packsDir,
    ...options,
  });
  await actOn(game.pad, press(game.pad, "enter"));
  await expect(game.board.locator("[data-tower]")).toBeVisible({ timeout: WAIT_MS });
  return game;
};

test("a level's own room, and its foe standing in it, beside the floor plan", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const game = await start(browser, testInfo, {
    seed: guardFirst(),
    onChapterCard: "~test-tower-open",
  });
  const { board, pad } = game;
  try {
    // The first door has the basement's beat, with the approach to the Tower bound to nothing.
    await expect(live(board, "tower.door")).toHaveCount(1, { timeout: WAIT_MS });
    await expect(board.locator("[data-tower-map]")).toBeVisible();
    await expect(board.locator("[data-play-backdrop-paused]")).toHaveAttribute(
      "data-play-backdrop-paused",
      "true",
    );
    await expect.poll(() => beds(board)).toEqual(["amb.forest"]);
    expect(await canvases(board)).toBeLessThanOrEqual(1);
    await shoot(testInfo, "live-basement-door", pad, board);

    await game.session.host.applyTestSeed("~test-battle:wounds=1+rolls=wwwwwwww");
    await actOn(pad, press(pad, "open"));
    const art = board.locator("[data-tower] [data-foe-painting]");
    await expect(art).toHaveAttribute("data-foe-art", "cutout", { timeout: WAIT_MS });
    await expect(live(board, "tower.door")).toHaveCount(1);
    await expect(board.locator('[data-foe-cutout^="foe.level-"]')).toHaveCount(1);
    await expect(board.locator("[data-tower-map]")).toBeVisible();
    await expect(board.locator("[data-foe-name]")).toBeVisible();
    expect((await beds(board)).length).toBeLessThanOrEqual(1);
    expect(await canvases(board)).toBeLessThanOrEqual(1);
    await shoot(testInfo, "live-basement-battle", pad, board);

    // A page that opens in the fight shows the same room: the host kept it.
    const late = await board.context().newPage();
    await drawWithoutCard(late);
    await late.goto("/board");
    await expect(late.locator("[data-tower] [data-foe-painting]")).toHaveAttribute(
      "data-foe-art",
      "cutout",
      { timeout: WAIT_MS },
    );
    await expect(late.locator("[data-blow-cue]")).toHaveAttribute("data-cue-plays", "0");
    await late.close();

    await actOn(pad, chooseButton(pad, "fight"));
    await attackAll(game);
    await expect(board.locator("[data-blow-cue]")).toHaveAttribute("data-cue-plays", "1", {
      timeout: WAIT_MS,
    });
    // The fight's end has a bed of its own much later: until then the room's sounds on, alone.
    await untilVictory(game, "[data-timeline]");
    await expect.poll(() => beds(board)).toEqual(["amb.forest"]);
    await expect
      .poll(
        async () => {
          tick(game, 4_100);
          return board.locator("[data-tower]").getAttribute("data-tower-state");
        },
        { timeout: WAIT_MS, intervals: [500] },
      )
      .toBe("door");
    await expect(live(board, "tower.door")).toHaveCount(1, { timeout: WAIT_MS });
    expect(await canvases(board)).toBeLessThanOrEqual(1);
  } finally {
    await closeAll(game);
  }
});

test("#1409: a room's bed is its own until the step of the next beat that brings the same", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const own = await victoryOfStepsPacks();
  const game = await start(browser, testInfo, {
    seed: guardFirst(),
    onChapterCard: "~test-tower-open",
    packsDir: own.packsDir,
  });
  const { board, pad } = game;
  try {
    await expect.poll(() => beds(board), { timeout: WAIT_MS }).toEqual(["amb.forest"]);
    await game.session.host.applyTestSeed("~test-battle:wounds=1+rolls=wwwwwwww");
    await actOn(pad, press(pad, "open"));
    await actOn(pad, chooseButton(pad, "fight"));
    await attackAll(game);
    await untilVictory(game, '[data-stage-player][data-step="0"]');
    // Longer than the moment the TV's own bed waits before it comes back.
    await holdsFor(1_500, async () => expect(await beds(board)).toEqual(["amb.forest"]));
    await expect(board.locator('.bt-stage-layer [data-stage-player][data-step="1"]')).toHaveCount(
      1,
      {
        timeout: WAIT_MS,
      },
    );
    // The fight's end has the sound now, and the TV's bed is back beside it.
    await expect.poll(() => beds(board)).toEqual(["amb.forest", "signature"]);
  } finally {
    await closeAll(game);
    own.remove();
  }
});

test("the Warden has the whole TV, and each phase its own beat", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const game = await start(browser, testInfo, {
    seed: `live-warden${AT_THE_TOWER}${TEST_TOWER_WARDEN}~test-battle:wounds=16+rolls=w+cards=claw-1`,
  });
  const { board, pad } = game;
  try {
    await actOn(pad, press(pad, "open"));
    await expect(live(board, "tower.warden.arrive")).toHaveCount(1, { timeout: WAIT_MS });
    await expect(board.locator("[data-tower-map]")).toHaveCount(0);
    const frame = await board.locator(".bt-v4-art").boundingBox();
    const his = await board.locator("[data-tower-painting]").boundingBox();
    expect(Math.abs((his?.width ?? 0) - (frame?.width ?? 0))).toBeLessThan(4);
    expect(Math.abs((his?.height ?? 0) - (frame?.height ?? 0))).toBeLessThan(4);
    // His picture is taller than the frame: it is laid from the top, so his feet are cut, not his head.
    const drawn = board.locator("[data-tower-painting] .bt-live-canvas");
    await expect
      .poll(async () => {
        const box = await drawn.boundingBox();
        return box === null ? null : Math.round((box.height / box.width) * 100);
      })
      .toBe(100);
    expect(Math.abs(((await drawn.boundingBox())?.y ?? 0) - (his?.y ?? 0))).toBeLessThan(2);
    await shoot(testInfo, "live-warden-arrival", pad, board);

    await actOn(pad, press(pad, "fight"));
    await expect(live(board, "boss.reveal")).toHaveCount(1, { timeout: WAIT_MS });
    await expect(board.locator("[data-tower-map]")).toHaveCount(0);
    expect(await canvases(board)).toBeLessThanOrEqual(1);
    await expect(chooseButton(pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
    await actOn(pad, chooseButton(pad, "fight"));
    await attackAll(game);
    // The blow is still his first phase; the change brings the next one's beat with it.
    const beat = board.locator("[data-battle-scene]");
    await expect(beat).toHaveAttribute("data-battle-beat", "round-won", { timeout: WAIT_MS });
    await expect(live(board, "boss.reveal")).toHaveCount(1);
    tick(game, 4_100);
    await expect(beat).toHaveAttribute("data-battle-beat", "boss-phase", { timeout: WAIT_MS });
    await expect(live(board, "boss.phase_change")).toHaveCount(1, { timeout: WAIT_MS });
    await expect(live(board, "boss.reveal")).toHaveCount(0);
    await shoot(testInfo, "live-warden-phase-2", pad, board);
  } finally {
    await closeAll(game);
  }
});

// The first TV has no graphics card: the panel shows its paintings. The second thinks it has one, and
// drawing with it fails: the player shows its own pictures without the card, the foe among them.
for (const { tv, tries, code, foe } of [
  {
    tv: "has no graphics card",
    tries: false,
    code: "live-picture-still",
    foe: '[data-live="still"] .bt-foe-figure img',
  },
  {
    tv: "cannot draw with its card",
    tries: true,
    code: "stage-gpu",
    foe: "[data-foe-cutout] .stage-foe-carrier img",
  },
]) {
  test(`#1403: a TV that ${tv} still shows the room and its foe, and says so once`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const logged: string[] = [];
    const game = await start(browser, testInfo, {
      seed: guardFirst(),
      onChapterCard: "~test-tower-open",
      onBoard: async (page) => {
        // The page's log goes by the socket, or by a request while it has none.
        page.on("websocket", (socket) =>
          socket.on("framesent", ({ payload }) => logged.push(String(payload))),
        );
        page.on("request", (request) => {
          if (request.method() === "POST") logged.push(request.postData() ?? "");
        });
        await page.addInitScript(() => {
          HTMLCanvasElement.prototype.getContext = () => null;
        });
        if (tries) await drawWithoutCard(page);
      },
    });
    const { board, pad } = game;
    const panel = board.locator("[data-foe-painting]");
    const loaded = (within: string) =>
      panel
        .locator(within)
        .evaluateAll(
          (images) =>
            images.length > 0 &&
            images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
        );
    try {
      const room = board.locator('[data-tower] [data-live-picture="tower.door"]');
      await expect(room).toHaveAttribute("data-live", tries ? "playing" : "still", {
        timeout: WAIT_MS,
      });
      await game.session.host.applyTestSeed("~test-battle:wounds=1+rolls=wwwwwwww");
      await actOn(pad, press(pad, "open"));
      await expect.poll(() => loaded(foe), { timeout: WAIT_MS }).toBe(true);
      expect(await loaded(".bt-scene-painting img")).toBe(true);
      await expect(panel.locator("canvas:visible")).toHaveCount(0);
      await expect.poll(() => logged.filter((line) => line.includes(code)).length).toBe(1);
      await shoot(testInfo, `basement-battle-${code}`, pad, board);
    } finally {
      await closeAll(game);
    }
  });
}
