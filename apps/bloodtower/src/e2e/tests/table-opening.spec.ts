import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { GAME_START_SOUND } from "../../engine/loops/session/sound.ts";
import {
  enterWithoutTowerKeepSound,
  enterWithTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { capturePair } from "./support/capturePair.ts";
import { act, deviceMain, expectUncovered } from "./support/device.ts";
import { editedPacks, type SourceJson } from "./support/packs.ts";

/*
 * The table opening on a pack with the new fields (#1166, #1168, #1183, #1112 to #1115): three
 * lists on the TV with one Done each, every hero on Egan's End, the opening, and the first-move
 * line until the first group moves. The fixture's own pack keeps the older start and steps.
 */

const BOARD = { width: 1920, height: 1080 } as const;
const IPAD = { width: 820, height: 1180 } as const;
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"];
const LINE = "Tomas waits at the well here. Talk it over, then choose.";
const HINT = "Enter the village, or walk toward Muted Forest.";

const newFields = ({ test: story }: { test: SourceJson }) => {
  Object.assign(story, {
    start: { ...(story.start as object), mode: "all-same", space: "N-egans-end" },
    setup: {
      markers: {
        placed: [
          { space: "N-egans-end", count: 1 },
          { space: "N-muted-forest", count: 1 },
        ],
        held: 1,
      },
      skulls: { in_play: 22, spare: 2 },
      box: [
        "all cards",
        "warrior and spirit tokens",
        "virtue tiles",
        "hero boards",
        "dungeon tokens",
        "special tokens",
        "the haggle die",
      ],
    },
    first_move: { line: LINE, ipad: HINT },
  });
};

const tvMain = (page: Page) => page.locator("main.bt-board");
const listRows = (tv: Page) => tv.locator("[data-setup-list] ol li");
/** What stays in the box is its own column, one piece a line (#1527). */
const boxItems = (tv: Page) => tv.locator("[data-setup-list] [data-box-item]");
/** The first-move words: the TV's caption, or the line above an iPad's moves. */
const firstMove = (page: Page) =>
  page.locator("[data-caption-line]", { hasText: LINE }).or(page.locator("[data-first-move]"));
const bodyLabels = async (pad: Page) =>
  (await pad.locator("main.bt-device .bt-scroll button, .bt-pinned button").allInnerTexts()).map(
    (text) => text.trim(),
  );

const openTable = async (browser: Browser, baseURL: string, joinCode: string, pads: number) => {
  const contexts: BrowserContext[] = [];
  const open = async (viewport: { width: number; height: number }, hasTouch: boolean) => {
    const context = await browser.newContext({ baseURL, viewport, hasTouch });
    contexts.push(context);
    return context.newPage();
  };
  const tv = await open(BOARD, false);
  await tv.goto("/board");
  const all: Page[] = [];
  for (let index = 0; index < pads; index += 1) {
    const pad = await open(IPAD, true);
    await installSessionSocketHook(pad);
    await pad.goto(`/join?code=${joinCode}`);
    await expect(pad).toHaveURL(/\/device/);
    all.push(pad);
  }
  return {
    tv,
    pads: all,
    close: async () => {
      for (const context of contexts) await context.close();
    },
  };
};

/** Pixels from the last row to the bottom edge of the dialog it is on. */
const roomUnderList = (tv: Page) =>
  tv.locator("[data-setup-list]").evaluate((list) => {
    const frame = list.closest(".bt-dialog-frame");
    const bottoms = [...list.querySelectorAll("li")].map(
      (row) => row.getBoundingClientRect().bottom,
    );
    if (!frame || bottoms.length === 0) throw new Error("No list in a dialog.");
    return frame.getBoundingClientRect().bottom - Math.max(...bottoms);
  });

/** Every row of a list is on the TV at once, in full, in the 5% safe area (DEC-1010). */
const expectWholeList = async (tv: Page, rows: (string | RegExp)[], box: string[] = []) => {
  await expect(listRows(tv)).toHaveText(rows);
  await expect(boxItems(tv)).toHaveText(box);
  for (const size of [BOARD, { width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await tv.setViewportSize(size);
    await expectUncovered(tv, "[data-setup-list] li", rows.length + box.length);
    // Clear of the dialog's drawn border too, which covers nothing it crosses.
    await expect.poll(() => roomUnderList(tv)).toBeGreaterThan(20);
  }
  await tv.setViewportSize(BOARD);
  await expect(tv.locator("main :is(button, input, select)")).toHaveCount(0);
};

/** Pick story to the first press of this game's list. */
const toGameList = async (pads: Page[], heroes: number) => {
  const [pad] = pads;
  if (!pad) throw new Error("No iPad.");
  await act(pad, "continue-pick-story-test", "continue");
  await pad.locator(`button[data-setting="party-size"][data-option="n-${heroes}"]`).click();
  await act(pad, "continue-game-settings", "continue");
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "claim-heroes");
  for (const [index, hero] of HERO_IDS.slice(0, heroes).entries()) {
    await holdHeroesFromTest(pads[index % pads.length] ?? pad, [hero]);
  }
  await act(pad, "continue-claim-heroes", "continue");
  await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", "game-list");
};

/** This game's Done, the purse, and the press that starts the story. */
const startStory = async (tv: Page, pad: Page) => {
  await act(pad, "continue-setup-game-list", "continue");
  await act(pad, "spin-setup-starting-purse", "spin");
  await expect(pad.getByRole("button", { name: "Begin the story" })).toBeEnabled();
  await act(pad, "continue-setup-starting-purse", "continue");
  // The opening plays by itself, and the TV has the first line up.
  await expect(tvMain(tv)).toHaveAttribute("data-moment", "grey-stair.01");
};

const BOX = [
  "all cards",
  "warrior and spirit tokens",
  "virtue tiles",
  "hero boards",
  "dungeon tokens",
  "special tokens",
  "the haggle die",
  "The Tower and its seals",
];
const MARKER_ROW =
  "Put 1 quest marker on Egan’s End (North) and 1 on Muted Forest (North). Keep 1 quest marker beside the Board.";

test(
  "without the Tower: the lists, the opening, the first-move line, Continue and Play again",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const packs = await editedPacks(newFields);
    const session = await startAcceptanceHost(testInfo, {
      seed: "table-opening~test-event:none",
      packsDir: packs.packsDir,
    });
    const table = await openTable(browser, session.baseURL, session.host.joinCode, 2);
    const { tv, pads } = table;
    const [first, second] = pads as [Page, Page];
    try {
      await expect(deviceMain(first)).toHaveAttribute("data-screen", "base-board");
      await expectWholeList(tv, [
        "Lay out the 4 kingdoms around the middle.",
        "Put the 16 buildings on their spaces.",
      ]);
      await expect.poll(() => bodyLabels(second)).toEqual(["Done: the Board is ready"]);
      await capturePair(testInfo, { board: tv, pads, pairId: "opening-board-list" });
      await enterWithoutTowerKeepSound(first);

      await toGameList(pads, 2);
      await expectWholeList(
        tv,
        [
          "Stand the party together on Egan’s End (North).",
          MARKER_ROW,
          "Count 22 skulls beside the Board. Put 2 back in the box.",
          "Keep the foe tokens beside the Board.",
        ],
        BOX,
      );
      await expect(first.getByRole("button", { name: "Done: this game is set" })).toHaveCount(1);
      await capturePair(testInfo, { board: tv, pads, pairId: "opening-game-list" });

      await startStory(tv, first);
      await expect(firstMove(tv)).toHaveCount(0);
      // Any iPad skips it, not only the one that began.
      await act(second, "skip-opening", "skip");
      await expect(firstMove(tv)).toContainText(LINE, { timeout: 30_000 });
      await expectUncovered(tv, "[data-caption-line]", 1);
      await expect(tv.locator("[data-travel-first]")).toHaveText(
        /^First to move: (Halden and Tilda|Tilda and Halden)$/,
      );
      for (const pad of pads) await expect(firstMove(pad)).toHaveText(HINT);
      await expect(first.locator('[data-space="N-egans-end"]').first()).toBeAttached();
      await capturePair(testInfo, { board: tv, pads, pairId: "opening-first-move" });

      // Continue goes on from the turn: no introduction, and no line.
      await first.locator('[data-action="menu"]').click();
      await act(first, "menu-quit", "quit-story");
      await expect(tvMain(tv)).toHaveAttribute("data-screen", "session");
      await act(first, "continue-saved-game", "continue");
      await finishPieceCheck(first);
      await expect(first.locator('button[data-action-id="walk"]').first()).toBeEnabled({
        timeout: 30_000,
      });
      await expect(tvMain(tv)).not.toHaveAttribute("data-moment", /.+/);
      for (const page of [tv, ...pads]) await expect(firstMove(page)).toHaveCount(0);

      // Play again is a new game: its own list, the introduction and the line, all once more.
      await first.locator('[data-action="menu"]').click();
      await act(first, "menu-quit", "quit-story");
      await act(first, "session-game-1", "open-game");
      await act(first, "stats-play-again", "play-again");
      await act(first, "session-play-again-confirm", "play-again");
      await act(first, "continue-claim-heroes", "continue");
      // The longest list there is: a second game, without the Tower.
      await expectWholeList(
        tv,
        [
          "Clear the last game: stand fallen buildings back up.",
          "Stand the party together on Egan’s End (North).",
          MARKER_ROW,
          "Count 22 skulls beside the Board. Put 2 back in the box.",
          "Keep the foe tokens beside the Board.",
        ],
        BOX,
      );
      await startStory(tv, first);
      await act(first, "skip-opening", "skip");
      await expect(firstMove(tv)).toContainText(LINE, { timeout: 30_000 });
      expect(session.tower.sent()).toEqual([]);
    } finally {
      await table.close();
      await session.host.close();
      packs.remove();
    }
  },
);

test(
  "with the Tower and four heroes: one Game Start sound, and the first walk ends the line",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const packs = await editedPacks(newFields);
    const session = await startAcceptanceHost(testInfo, {
      seed: "table-opening-tower~test-event:none",
      packsDir: packs.packsDir,
    });
    const table = await openTable(browser, session.baseURL, session.host.joinCode, 1);
    const { tv, pads } = table;
    const [pad] = pads as [Page];
    try {
      await enterWithTower(pad);
      await toGameList(pads, 4);
      await expectWholeList(
        tv,
        [
          "Stand the party together on Egan’s End (North).",
          MARKER_ROW,
          "Count 22 skulls beside the Tower. Put 2 back in the box.",
          "Keep the foe tokens beside the Board.",
        ],
        BOX.slice(0, -1),
      );
      const starts = () =>
        session.tower
          .sent()
          .filter((row) => row.type === "sound" && row.soundIndex === GAME_START_SOUND);
      expect(starts()).toHaveLength(0);
      await startStory(tv, pad);
      expect(starts()).toHaveLength(1);
      await act(pad, "skip-opening", "skip");
      await expect(firstMove(tv)).toContainText(LINE, { timeout: 30_000 });
      await expect(firstMove(pad)).toHaveText(HINT);
      await capturePair(testInfo, { board: tv, pads, pairId: "opening-first-move-tower" });

      const walk = pad.locator('button[data-action-id="walk"]').first();
      const prompt = await walk.getAttribute("data-prompt-id");
      await act(pad, prompt ?? "", "walk");
      for (const page of [tv, pad]) await expect(firstMove(page)).toHaveCount(0);
      expect(starts()).toHaveLength(1);
    } finally {
      await table.close();
      await session.host.close();
      packs.remove();
    }
  },
);

/** The pack's cold open (DEC-1038, #1384): its four captions, as the Ruined Keep's pack has them. */
const COLD_OPEN = [
  ["cold-open.01~vo-01", "The storm is over Greyford."],
  ["cold-open.02~vo-01", "You answered the bell."],
  ["cold-open.02~vo-02", "Bring the grain home."],
  ["cold-open.03~vo-01", "Meet me at the well."],
] as const;

test(
  "the cold open: the pictures, the purse from beat 2, and Skip to the first move",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const packs = await editedPacks((source) => {
      newFields(source);
      for (const [id, text] of COLD_OPEN) {
        Object.assign(source.test.assets as object, {
          [`${id}.caption`]: { type: "atomic", kind: "caption", text, status: "final" },
        });
      }
    });
    const session = await startAcceptanceHost(testInfo, {
      seed: "table-opening-cold~test-event:none",
      packsDir: packs.packsDir,
    });
    const table = await openTable(browser, session.baseURL, session.host.joinCode, 1);
    const { tv, pads } = table;
    const [pad] = pads as [Page];
    try {
      await enterWithoutTowerKeepSound(pad);
      await toGameList(pads, 2);
      await act(pad, "continue-setup-game-list", "continue");
      await act(pad, "spin-setup-starting-purse", "spin");
      await expect(pad.getByRole("button", { name: "Begin the story" })).toBeEnabled();
      await act(pad, "continue-setup-starting-purse", "continue");

      const caption = (text: string) => tv.locator("[data-caption-line]", { hasText: text });
      const art = (asset: string) => tv.locator(`[data-art="${asset}"][data-active="true"]`);
      await expect(tvMain(tv)).toHaveAttribute("data-moment", COLD_OPEN[0][0]);
      await expect(art("painting.cover")).toHaveCount(1);
      await expect(caption(COLD_OPEN[0][1])).toHaveCount(1);
      await expect(tv.locator("[data-party-ledger]")).toHaveCount(0);

      // The clock alone moves it on: the party arrives, with its purse.
      await expect(tvMain(tv)).toHaveAttribute("data-moment", COLD_OPEN[1][0], {
        timeout: 30_000,
      });
      await expect(art("bd.egans-end")).toHaveCount(1);
      await expect(tv.locator("[data-ledger-purse]")).toHaveText(/^Purse: \d+ gold$/);
      await expect(tv.locator("[data-ledger-items]")).toHaveText("Story items: none");
      await expectUncovered(tv, "[data-party-ledger]", 1);
      await capturePair(testInfo, { board: tv, pads, pairId: "opening-cold-open" });

      await act(pad, "skip-opening", "skip");
      await expect(firstMove(tv)).toContainText(LINE, { timeout: 30_000 });
      await expect(tv.locator("[data-party-ledger]")).toHaveCount(0);
    } finally {
      await table.close();
      await session.host.close();
      packs.remove();
    }
  },
);
