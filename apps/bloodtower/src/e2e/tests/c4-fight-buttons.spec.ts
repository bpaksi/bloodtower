import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  battleSeed,
  checkHelp,
  closeAll,
  expectToolbar,
  FOUR,
  type Game,
  picker,
  quitToSession,
  reachEvent,
  resumeGame,
  shoot,
  startGame,
  VILLAGE,
  WAIT_MS,
} from "./support/battle.ts";
import { actByAction, actOn, deviceMain } from "./support/device.ts";

/**
 * C4/14 (UI-041, UI-042, DEC-023, DEC-028) and the Playwright half of C4/04: Fight on the foes and
 * disaster events and on a plain scene's battle option, through the real host.
 */

const HELP_LINE =
  "Tap Fight to start a battle, or Go around or Pay them off to avoid it. At The Ambush, Pay the toll instead. In a scene, Fight sits beside the scene's other choice.";
const FOES_LINE = "Foes block the road. Fight, or find another way.";

const GOLD = `~test-gold:${FOUR.map((id) => `${id}=${id === "hero-a" ? 10 : 0}`).join(",")}`;
const HP = `~test-hp:${FOUR.map((id) => `${id}=9/9`).join(",")}`;

const eventSeed = (name: string, type: "foes" | "disaster") =>
  battleSeed(name, GOLD).replace("~test-event:foes", `~test-event:${type}`);
/** The group stands in the village with no event; the test opens a quest there. */
const questSeed = (name: string) => `c414-${name}~test-event:none~test-at:${VILLAGE}${HP}${GOLD}`;

const atEvent = async (browser: Browser, testInfo: TestInfo, seed: string, packsDir?: string) => {
  const game = await startGame(browser, testInfo, { seed, ...(packsDir ? { packsDir } : {}) });
  await reachEvent(game);
  return game;
};

/** Opens `quest` at the village, then Enter and the Quest row. */
const atQuest = async (browser: Browser, testInfo: TestInfo, quest: string, packsDir?: string) => {
  const game = await startGame(browser, testInfo, {
    seed: questSeed(quest),
    ...(packsDir ? { packsDir } : {}),
  });
  await game.session.host.applyTestSeed(`~test-quest:${VILLAGE}=${quest}`);
  await actByAction(game.pad, "enter");
  const row = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(row).toBeEnabled({ timeout: WAIT_MS });
  await row.click();
  await expect(game.board.locator("[data-quest-scene]")).toBeVisible({ timeout: WAIT_MS });
  return game;
};

const eventButtons = (pad: Page) => pad.locator("main.bt-device [data-event-option]");
const questLabels = (pad: Page) =>
  deviceMain(pad).locator('[data-prompt-id*="--qopt--"] [data-building-label]');
const questButton = (pad: Page, id: string) =>
  deviceMain(pad).locator(`[data-building-option][data-prompt-id$="--qopt--${id}"]`);
const eventWords = (board: Page) => board.locator("[data-event-words] [data-dialog-line]").first();
const questWords = (board: Page) => board.locator("[data-quest-words] [data-dialog-line]");
const title = (pad: Page) => deviceMain(pad).locator("[data-fight-title]");
const label = (pad: Page) => deviceMain(pad).locator("[data-fight-label]");

const battleUp = async (game: Game) => {
  await expect(game.board.locator("[data-battle-scene]")).toBeVisible({ timeout: WAIT_MS });
  await expect(game.board.locator("[data-foe-name]")).toHaveText(/\S/);
  await expect(game.board.locator('audio[data-battle-cue="snd.battle_start"]')).toHaveAttribute(
    "data-cue-plays",
    "1",
  );
  await expect(picker(game.pad)).toBeVisible({ timeout: WAIT_MS });
};

/**
 * EV-04: the head sits where the approved mockup draws it at 768×1024 (label, tower, 39 px title,
 * first button). Buttons keep the iPad's 64 pt primary height (R2-111), so they stay taller.
 */
const expectFightHead = async (pad: Page) => {
  const main = deviceMain(pad);
  const box = async (selector: string) => {
    const found = await main.locator(selector).first().boundingBox();
    if (!found) throw new Error(`No box for ${selector}`);
    return found;
  };
  const name = await box("[data-fight-label]");
  expect(Math.abs(name.y + name.height / 2 - 37)).toBeLessThanOrEqual(3);
  expect(Math.abs((await box("[data-fight-heading] svg")).y - 72.5)).toBeLessThanOrEqual(3);
  await expect(title(pad)).toHaveCSS("font-size", "39px");
  const fight = await box("[data-fight-heading] ~ div .bt-primary");
  expect(Math.abs(fight.y - 203.5)).toBeLessThanOrEqual(3);
  expect(Math.abs(fight.x - 93)).toBeLessThanOrEqual(3);
  expect(fight.height).toBeGreaterThanOrEqual(85);
};

/** EV-06, EV-08: the toolbar, then this screen's help, nothing sent and nothing on the board. */
const toolbarAndHelp = async (game: Game) => {
  await expectToolbar(game.pad);
  await checkHelp(game.pad, "fight-buttons", HELP_LINE);
  await expect(game.board.locator("[data-help]")).toHaveCount(0);
};

/** EV-07: the happy path opened neither the Menu nor help. */
const neverOpened = async (pad: Page) => {
  await expect(pad.locator("[data-menu]")).toHaveCount(0);
  await expect(pad.locator("[data-help]")).toHaveCount(0);
};

test.describe("C4/14 Fight on events and scenes", { tag: "@ipad-only" }, () => {
  for (const type of ["foes", "disaster"] as const) {
    test(`EV-01, 02, 04, 06, 08: a ${type} event offers Fight, and Fight starts the battle`, async ({
      browser,
    }, testInfo) => {
      test.setTimeout(420_000);
      const game = await atEvent(browser, testInfo, eventSeed(type, type));
      const { pad, board } = game;
      try {
        const name = type === "foes" ? "Foes" : "Disaster";
        await expect(eventWords(board)).toHaveText(FOES_LINE);
        await expect(label(pad)).toHaveText(name);
        await expect(title(pad)).toHaveText(name);
        await expect(eventButtons(pad)).toHaveText(["Fight", "Go around", "Pay them off (5 gold)"]);
        for (const index of [0, 1, 2]) await expect(eventButtons(pad).nth(index)).toBeEnabled();
        await expect(eventButtons(pad).first()).toHaveClass(/bt-primary/);
        await expect(deviceMain(pad).locator(".bt-primary")).toHaveCount(1);
        await shoot(testInfo, `c4-14-ev04-${type}`, pad, board);
        await expectFightHead(pad);
        await toolbarAndHelp(game);
        await expect(eventButtons(pad)).toHaveCount(3);
      } finally {
        await closeAll(game);
      }
    });

    test(`EV-02, EV-07: ${type}, the happy path needs no Menu and no help`, async ({
      browser,
    }, testInfo) => {
      test.setTimeout(420_000);
      const game = await atEvent(browser, testInfo, eventSeed(`happy-${type}`, type));
      try {
        await actOn(game.pad, game.pad.locator('main.bt-device [data-event-option="fight"]'));
        await battleUp(game);
        await neverOpened(game.pad);
      } finally {
        await closeAll(game);
      }
    });
  }

  test("EV-03, 04, 06, 07, 08: The Ambush offers Fight and the toll; the toll pays", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await atQuest(browser, testInfo, "ambush");
    const { pad, board } = game;
    try {
      await expect(questWords(board)).toHaveText([
        "Felled trees block the forest road. Men step out from behind them, bows drawn.",
        "Their shields have had a crest scratched off.",
      ]);
      await expect(label(pad)).toHaveText("Ambush");
      await expect(title(pad)).toHaveText("The Ambush");
      await expect(questLabels(pad)).toHaveText(["Fight", "Pay the toll (10 gold)"]);
      await expect(questButton(pad, "fight")).toHaveClass(/bt-primary/);
      await expect(deviceMain(pad).locator(".bt-primary")).toHaveCount(1);
      await shoot(testInfo, "c4-14-ev04-ambush", pad, board);
      await expectFightHead(pad);
      await toolbarAndHelp(game);
      await neverOpened(pad);
      await questButton(pad, "pay-the-toll").click();
      await expect(board.locator('[data-quest-scene][data-quest-phase="rewards"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await neverOpened(pad);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-02: Fight at The Ambush starts the battle", async ({ browser }, testInfo) => {
    test.setTimeout(420_000);
    const game = await atQuest(browser, testInfo, "ambush");
    try {
      await questButton(game.pad, "fight").click();
      await battleUp(game);
      await neverOpened(game.pad);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-05: a scene whose battle option shows Fight in its place", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    // Force it (The Lock's second option) was this check's fixture until Bob dropped it
    // (2026-12-04, DEC-654). No pack scene now has a battle as its second option, so this uses
    // The Last Stand, whose battle option is first.
    const game = await atQuest(browser, testInfo, "last-stand");
    try {
      await expect(questLabels(game.pad)).toHaveText(["Fight", /.*\S.*/]);
      await expect(questLabels(game.pad).last()).not.toHaveText("Fight");
      await expect(
        questButton(game.pad, "hold-the-gate").locator("[data-building-label]"),
      ).toHaveText("Fight");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-06, 07, 08, 09: the test plain scene reads its line and offers its three buttons", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await atQuest(browser, testInfo, "road");
    const { pad, board } = game;
    try {
      await expect(questWords(board)).toHaveText([
        "Shapes move on the road ahead. They have seen you.",
      ]);
      await expect(label(pad)).toHaveText("Scene");
      await expect(questLabels(pad)).toHaveText(["Fight", "Slip past", "Talk them down"]);
      await shoot(testInfo, "c4-14-ev09-scene", pad, board);
      await toolbarAndHelp(game);
      await neverOpened(pad);
      await questButton(pad, "fight").click();
      await battleUp(game);
      await neverOpened(pad);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-10, EV-11, C4/04 EV-08: Fight survives a restart; the gear comes back closed", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = eventSeed("survive", "foes");
    const first = await atEvent(browser, testInfo, seed);
    const { databasePath } = first.session;
    const choices = ["Fight", "Go around", "Pay them off (5 gold)"];
    try {
      await expect(eventButtons(first.pad)).toHaveText(choices);
      await quitToSession(first.pad);
    } finally {
      await closeAll(first);
    }
    // Continue shows the same three; then the host stops with a gear panel open.
    const second = await resumeGame(browser, testInfo, { databasePath, seed });
    try {
      await expect(eventButtons(second.pad)).toHaveText(choices, { timeout: WAIT_MS });
      await second.pad.locator('[data-action="menu"]').click();
      const volume = second.pad.locator('[data-menu] button[data-gear-item="volume"]');
      await expect(volume).toBeVisible();
      // Volume is greyed without the tower; the party panel stands in for it.
      if (await volume.isEnabled()) await volume.click();
      else await second.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(second.board.locator("[data-panel]")).toBeVisible({ timeout: WAIT_MS });
    } finally {
      await second.context.close();
      await second.session.host.close();
    }
    const third = await resumeGame(browser, testInfo, { databasePath, seed });
    try {
      await expect(eventButtons(third.pad)).toHaveText(choices, { timeout: WAIT_MS });
      await expect(third.pad.locator("[data-menu]")).toHaveCount(0);
      await expect(third.pad.locator("[data-panel], [data-gear-panel]")).toHaveCount(0);
      await expect(third.board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(third.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(third.pad);
    } finally {
      await third.context.close();
      await third.session.host.close();
    }
  });

  test("with `fight_enabled: false` no event and no scene shows Fight", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const packsDir = mkdtempSync(join(tmpdir(), "c4-14-packs-"));
    const source = join(import.meta.dirname, "../../../../../packs");
    for (const id of ["base", "test", "dracula"]) {
      cpSync(join(source, id), join(packsDir, id), { recursive: true });
    }
    const tuning = join(packsDir, "base", "tuning.yaml");
    const off = readFileSync(tuning, "utf8").replace("fight_enabled: true", "fight_enabled: false");
    expect(off).toContain("fight_enabled: false");
    writeFileSync(tuning, off);
    try {
      const event = await atEvent(browser, testInfo, eventSeed("off", "foes"), packsDir);
      try {
        await expect(eventButtons(event.pad)).toHaveText(["Go around", "Pay them off (5 gold)"]);
        await expect(eventWords(event.board)).toHaveText(
          "Foes block the way. Stand fast or turn back.",
        );
        await expect(title(event.pad)).toHaveCount(0);
      } finally {
        await closeAll(event);
      }
      const quest = await atQuest(browser, testInfo, "ambush", packsDir);
      try {
        await expect(questLabels(quest.pad)).toHaveText(["Pay the toll (10 gold)"]);
        await expect(deviceMain(quest.pad)).not.toContainText("Fight");
      } finally {
        await closeAll(quest);
      }
    } finally {
      rmSync(packsDir, { recursive: true, force: true });
    }
  });
});
