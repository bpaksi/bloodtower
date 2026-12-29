import { expect, type Locator, test } from "@playwright/test";
import {
  attackAll,
  captionOverlaps,
  chooseButton,
  closeAll,
  FOUR,
  type Game,
  reportNarrationEnded,
  shoot,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actByAction, actOn, deviceMain } from "./support/device.ts";

/**
 * #1146, DEC-969: The Last Stand is won by its own battle, and the TV then shows what it earned
 * through The Warden's opening: a Howl leaves it waiting, the first blow lands lighter, and it is
 * gone.
 */

const GATE = "N-tower-scar-desert";
const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const SEED = `c1146-e2e~test-event:none~test-at:${GATE}${HP}`;
const LAST_STAND = `~test-quest:${GATE}=last-stand~test-battle:wounds=1+rolls=w+step=no`;
const WARDEN = `~test-tower-warden~test-battle:rolls=ll+cards=howl.claw-1${HP}`;

const towerButton = (game: Pick<Game, "pad">, verb: string) =>
  deviceMain(game.pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

const reward = (game: Pick<Game, "board">) => game.board.locator("[data-last-stand]");

/** Waits out result beats on the fake clock until the iPad is offered `button`. */
const until = async (game: Game, choice: "fight" | "retreat") => {
  await expect
    .poll(
      async () => {
        tick(game, 4_100);
        return chooseButton(game.pad, choice).count();
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe(1);
};

/** The reward's words are on the TV and cross no hero's panel. */
const shows = async (game: Game, opener: string, words: string) => {
  await expect(reward(game)).toHaveAttribute("data-last-stand", opener, { timeout: WAIT_MS });
  await expect(reward(game)).toHaveText(words);
  await expect(reward(game)).toBeInViewport({ ratio: 1 });
  expect((await captionOverlaps(game.board)).faults).toEqual([]);
};

test.describe("#1146 the Last Stand's reward", { tag: "@ipad-only" }, () => {
  test("won at The Last Stand, shown and spent on The Warden's opening", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await startGame(browser, testInfo, { seed: SEED, onChapterCard: LAST_STAND });
    const { pad, board } = game;
    try {
      await actByAction(pad, "enter");
      const quest = deviceMain(pad)
        .locator("[data-building-option]")
        .filter({ hasText: /^Quest/ });
      await expect(quest).toBeEnabled({ timeout: WAIT_MS });
      await quest.click();
      await deviceMain(pad)
        .locator('[data-building-option][data-prompt-id$="--qopt--hold-the-gate"]')
        .click();
      await expect(board.locator("[data-battle-scene]")).toBeVisible({ timeout: WAIT_MS });
      await actOn(pad, chooseButton(pad, "fight"));
      await attackAll(game);
      // The battle's close moves on by the clock; the quest's won line then waits for its end.
      await expect
        .poll(
          async () => {
            tick(game, 4_100);
            return board.locator("[data-battle-scene]").count();
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBe(0);
      await reportNarrationEnded(board, "last-stand.fight-won~vo-01");

      await game.session.host.applyTestSeed(WARDEN);
      // The quest's reward page moves on by the clock too, back to the space's door. The quest
      // spent the turn's moves, so Leaving it hands the gate to the next hero.
      const onceOffered = async (button: Locator) => {
        await expect
          .poll(
            async () => {
              tick(game, 4_100);
              return button.count();
            },
            { timeout: WAIT_MS, intervals: [500] },
          )
          .toBe(1);
        await actOn(pad, button);
      };
      await onceOffered(deviceMain(pad).getByRole("button", { name: "Leave" }));
      await onceOffered(towerButton(game, "enter"));
      await actOn(pad, towerButton(game, "open"));
      await actOn(pad, towerButton(game, "fight"));

      await shows(
        game,
        "coming",
        "The Last Stand held. Fight, and his first blow is up to 3 hit points lighter.",
      );
      await shoot(testInfo, "c1146-arrival", pad, board);

      // A Howl opens: it hits nobody, so the reward waits.
      await actOn(pad, chooseButton(pad, "fight"));
      await shows(game, "held", "The Last Stand holds until the Warden's first blow.");
      await shoot(testInfo, "c1146-howl", pad, board);
      await attackAll(game);
      await until(game, "fight");

      await actOn(pad, chooseButton(pad, "fight"));
      await shows(
        game,
        "softened",
        "The Last Stand held: this blow is up to 3 hit points lighter.",
      );
      await shoot(testInfo, "c1146-softened-blow", pad, board);
      await attackAll(game);
      const result = board.locator("[data-battle-softened]");
      await expect(result).toHaveText("The Last Stand softened the Warden's blow.", {
        timeout: WAIT_MS,
      });
      await expect(reward(game)).toHaveCount(0);
      expect((await captionOverlaps(board)).faults).toEqual([]);
      await shoot(testInfo, "c1146-blow-landed", pad, board);
      await until(game, "fight");
      await expect(reward(game)).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });
});
