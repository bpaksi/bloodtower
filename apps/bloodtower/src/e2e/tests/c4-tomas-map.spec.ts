import { expect, test } from "@playwright/test";
import {
  chooseButton,
  closeAll,
  FOUR,
  padsOf,
  picker,
  shoot,
  startGame,
  VILLAGE,
  WAIT_MS,
} from "./support/battle.ts";
import { actByAction, actOn, deviceMain } from "./support/device.ts";

/**
 * C4/10 EV-27 (#650): Tomas's Map is a row in the holder's Spend list in a quest battle, and the
 * round total reads the party's fight without the spender's number, plus 5 Wild (DEC-461, DEC-484).
 */

const HP = `~test-hp:${FOUR.map((id) => `${id}=9/9`).join(",")}`;
const SEED = `c410-map~test-event:none~test-at:${VILLAGE}${HP}`;

test.describe("C4/10 Tomas's Map", { tag: "@ipad-only" }, () => {
  test("EV-27: the holder spends the Map from the Spend list and the round total shows +5 Wild", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await startGame(browser, testInfo, { seed: SEED, layout: "four-pads" });
    try {
      await game.session.host.applyTestSeed(
        `~test-quest:${VILLAGE}=ambush~test-quest-item:hero-b=tomas-map`,
      );
      await actByAction(game.pad, "enter");
      const row = deviceMain(game.pad)
        .locator("[data-building-option]")
        .filter({ hasText: /^Quest/ });
      await expect(row).toBeEnabled({ timeout: WAIT_MS });
      await row.click();
      await actOn(
        game.pad,
        deviceMain(game.pad).locator('[data-building-option][data-prompt-id$="--qopt--fight"]'),
      );
      await expect(picker(game.pad)).toBeVisible({ timeout: WAIT_MS });
      await actOn(game.pad, chooseButton(game.pad, "fight"));

      const [first, holder, ...others] = padsOf(game);
      if (!first || !holder) throw new Error("Four iPads are needed.");
      const advantage = (page: typeof holder) =>
        deviceMain(page).getByRole("button", { name: "Spend an Advantage" });
      // Only the holder's Spend an Advantage opens; nobody sees the Map before opening it.
      await expect(advantage(holder)).toBeEnabled({ timeout: WAIT_MS });
      for (const page of [first, ...others]) {
        // UI-027 (#1398): an action with nothing to spend is not drawn.
        await expect(deviceMain(page).locator("[data-hero-picker]")).toBeVisible({
          timeout: WAIT_MS,
        });
        await expect(advantage(page)).toHaveCount(0);
        await expect(deviceMain(page).locator("[data-spend-row]")).toHaveCount(0);
      }
      await expect(deviceMain(holder).locator("[data-spend-row]")).toHaveCount(0);
      await advantage(holder).click();
      const map = deviceMain(holder).locator('[data-spend-list] [data-spend-row="tomas-map"]');
      await expect(map.locator("[data-spend-name]")).toHaveText("Tomas's Map");
      await expect(map.locator("[data-spend-wild]")).toHaveText("+5 Wild this round");
      await shoot(testInfo, "c4-10-ev27-spend", holder, game.board);
      await actOn(holder, map.getByRole("button", { name: "Spend" }));

      const total = deviceMain(holder).locator("[data-round-total]");
      await expect(total).toContainText(/Round total\s*\d+ \+ 5 Wild/, { timeout: WAIT_MS });
      const read = /(\d+) \+ 5 Wild/;
      await expect(game.board.locator("[data-battle-total]")).toHaveText(
        /^Round total: \d+ \+ 5 Wild$/,
      );
      // The board and the holder's iPad read the same total, and no other iPad shows it.
      await expect
        .poll(async () => {
          const onPad = read.exec((await total.textContent()) ?? "")?.[1];
          const line = await game.board.locator("[data-battle-total]").textContent();
          return onPad !== undefined && onPad === read.exec(line ?? "")?.[1];
        })
        .toBe(true);
      for (const page of [first, ...others]) {
        await expect(deviceMain(page).locator("[data-round-total]")).toHaveCount(0);
      }
      await shoot(testInfo, "c4-10-ev27-total", holder, game.board);
    } finally {
      await closeAll(game);
    }
  });
});
