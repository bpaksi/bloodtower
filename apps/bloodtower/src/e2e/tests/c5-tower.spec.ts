import { type Browser, expect, type TestInfo, test } from "@playwright/test";
import {
  attackAll,
  attackButton,
  chooseButton,
  closeAll,
  FOUR,
  type Game,
  resumeGame,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain } from "./support/device.ts";
import { savedTower } from "./support/tower.ts";

/**
 * C5/01 EV-11: the Tower's progress survives a restart and Continue. The group stands on a space
 * touching the Tower and the Tower is unlocked by a test seed; every battle is a one-wound test
 * battle that the heroes win.
 */

const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const SEED = `c501-e2e~test-event:none~test-at:N-tower-scar-desert${HP}`;
const WIN = "~test-battle:wounds=1+rolls=wwwwwwww";

type Next = "attack" | "fight" | "continue" | "climb" | "open";

const towerButton = (game: Pick<Game, "pad">, verb: string) =>
  deviceMain(game.pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

/** What the iPad asks next; result beats move on by themselves on the fake clock. */
const nextAsk = async (game: Game): Promise<Next> => {
  const asks: Array<[Next, ReturnType<typeof towerButton>]> = [
    ["attack", deviceMain(game.pad).locator('button[data-prompt-id$="--attack"]:enabled')],
    ["fight", chooseButton(game.pad, "fight").and(game.pad.locator(":enabled"))],
    // A sprung trap is held until Continue (C5/07 EV-13).
    ["continue", towerButton(game, "continue").and(game.pad.locator(":enabled"))],
    ["climb", towerButton(game, "climb").and(game.pad.locator(":enabled"))],
    ["open", towerButton(game, "open").and(game.pad.locator(":enabled"))],
  ];
  let found: Next | "" = "";
  await expect
    .poll(
      async () => {
        for (const [ask, buttons] of asks) {
          if ((await buttons.count()) > 0) {
            found = ask;
            return found;
          }
        }
        tick(game, 4_100);
        return "";
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .not.toBe("");
  return found as unknown as Next;
};

/** From the Tower's first door, up the basement's stair, to the main level's first door. */
const climbToMain = async (game: Game) => {
  let climbed = false;
  for (let step = 0; step < 40; step += 1) {
    const ask = await nextAsk(game);
    if (ask === "open" && climbed) return;
    if (ask === "attack") {
      await attackAll(game);
      await expect(attackButton(game.pad, "hero-a")).toHaveCount(0, { timeout: WAIT_MS });
    } else if (ask === "fight") {
      await actOn(game.pad, chooseButton(game.pad, "fight"));
    } else if (ask === "continue") {
      await actOn(game.pad, towerButton(game, "continue"));
    } else {
      await game.session.host.applyTestSeed(WIN);
      await actOn(game.pad, towerButton(game, ask));
      climbed ||= ask === "climb";
    }
  }
  throw new Error("The heroes did not reach the main level.");
};

const BASEMENT = ["0-0", "0-1", "0-2"];

const run = async (browser: Browser, testInfo: TestInfo) => {
  const first = await startGame(browser, testInfo, {
    seed: SEED,
    onChapterCard: "~test-tower-open",
  });
  const { databasePath } = first.session;
  let levels: string[][] = [];
  try {
    await actOn(first.pad, towerButton(first, "enter"));
    await climbToMain(first);
    const saved = savedTower(databasePath);
    expect(saved.cleared).toEqual(BASEMENT);
    levels = saved.levels;
  } finally {
    await closeAll(first);
  }

  const again = await resumeGame(browser, testInfo, { databasePath, seed: SEED });
  try {
    await expect(towerButton(again, "open")).toBeEnabled({ timeout: WAIT_MS });
    await expect(towerButton(again, "climb")).toHaveCount(0);
    await again.session.host.applyTestSeed(WIN);
    await actOn(again.pad, towerButton(again, "open"));
    // The next door is the main level's first, the basement stays cleared and nothing is redealt.
    await expect
      .poll(() => savedTower(databasePath).found, { timeout: WAIT_MS })
      .toEqual([...BASEMENT, "1-0"]);
    const saved = savedTower(databasePath);
    expect(saved.cleared.slice(0, 3)).toEqual(BASEMENT);
    expect(saved.levels).toEqual(levels);
  } finally {
    await closeAll(again);
  }
};

test.describe("C5/01 the Tower", { tag: "@ipad-only" }, () => {
  test("EV-11: reach the main level, quit, Continue: the main level and its cleared rooms", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    await run(browser, testInfo);
  });
});
