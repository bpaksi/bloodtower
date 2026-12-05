import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { projectGameRecords } from "../../server/events/gameStats.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  enterWithTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  setSoundAndKeep,
  startAcceptanceHost,
  type WaitClock,
} from "./support/acceptance.ts";
import {
  act,
  betweenTurnButtons,
  deviceMain,
  expectUncovered,
  holdsFor,
  pressBetween,
} from "./support/device.ts";

/**
 * C4/13 (the seal break live), with C4/07 EV-08 and C4/08 EV-05 and EV-07, on the iPad (768×1024)
 * and the Story board (1920×1080) with the tower mock. The host's waits run on the fake clock.
 * Chapters are won by `~test-quests-done`; freed skulls come from `~test-inside`. The screenshot
 * diffs against the approved mockup are measured and written to the log and the report; they are
 * not asserted here (the eval table in the PR carries the numbers).
 */

const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const OPENING_IDS = ["grey-stair.01", "grey-stair.02", "grey-stair.03", "grey-stair.04"] as const;
const SEED = "c413-e2e~test-event:none";
const HELP =
  "Tick the rows on Set the table as an aid, then tap Done. Then pick a kingdom and a building for each freed skull and tap Place skull.";
const SEAL_LINES = [
  "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep.",
  "The Keep gives up its dead, and a second seal cracks. The Tower waits.",
  "The last stand holds, and the third seal breaks. Only the Warden remains.",
];
const KINGDOMS = ["Arisilon (N)", "Brynthia (E)", "Durnin (S)", "Zenon (W)"];
const BUILDINGS = ["Citadel", "Sanctuary", "Village", "Bazaar", "Tavern"];
const MOCKUP = join(import.meta.dirname, "../../../plans/briefs/C4/13-seal-break-live/mockup.html");
const PACKS = join(import.meta.dirname, "../../../../../packs");

type Host = Awaited<ReturnType<typeof startAcceptanceHost>>;
type Table = {
  host: Host;
  pad: Page;
  board: Page;
  clock: WaitClock;
  sent: string[];
  close: () => Promise<void>;
};

/** A copy of the packs with one file edited. */
const editedPacks = (path: string, from: RegExp, to: string): string => {
  const root = mkdtempSync(join(tmpdir(), "c4-seal-packs-"));
  for (const id of ["base", "test", "dracula"]) {
    cpSync(join(PACKS, id), join(root, id), { recursive: true });
  }
  const file = join(root, path);
  const text = readFileSync(file, "utf8");
  const edited = text.replace(from, to);
  if (edited === text) throw new Error(`Nothing to edit in ${path}.`);
  writeFileSync(file, edited);
  return root;
};

/** The "audio off" run (EV-09): the seals have no voiced line. */
const silentPacks = () => editedPacks("test/pack.yaml", /, voice: "seal-break\.0\d~vo-01"/g, "");

/**
 * A break frees at least two of the held skulls, so two held skulls free exactly two (EV-03,
 * EV-17). The base tuning's floor is 0, which frees a seeded number from none to all.
 */
const twoFreedPacks = () => editedPacks("base/tuning.yaml", /(seal_break:\r?\n\s+min:) 0/, "$1 2");

const openPages = async (browser: Browser, host: Host) => {
  const clock = host.waitClock;
  if (!clock) throw new Error("The host has no fake wait clock.");
  const padContext = await browser.newContext({ baseURL: host.baseURL, ...PORTRAIT });
  const boardContext = await browser.newContext({ baseURL: host.baseURL, viewport: BOARD_SIZE });
  const pad = await padContext.newPage();
  const board = await boardContext.newPage();
  // The test reports narration ends itself, so it keeps the board's socket and mutes its player.
  await board.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => new Promise<void>(() => {});
    const Native = window.WebSocket;
    class BoardSocket extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes("/ws")) {
          (window as unknown as { __btBoardSocket?: WebSocket }).__btBoardSocket = this;
        }
      }
    }
    window.WebSocket = BoardSocket;
  });
  await board.goto("/board");
  await installSessionSocketHook(pad);
  // Every frame the iPad sends the host, watched from before its socket opens (EV-08).
  const sent: string[] = [];
  pad.on("websocket", (socket) => {
    socket.on("framesent", (frame) => sent.push(String(frame.payload)));
  });
  await pad.goto(`/join?code=${host.host.joinCode}`);
  const close = async () => {
    await padContext.close();
    await boardContext.close();
    await host.host.close();
  };
  return { host, pad, board, clock, sent, close };
};

const openTable = async (
  browser: Browser,
  testInfo: TestInfo,
  options: { seed?: string; packsDir?: string; twoFreed?: boolean } = {},
): Promise<Table> => {
  const packsDir = options.twoFreed ? twoFreedPacks() : options.packsDir;
  const host = await startAcceptanceHost(testInfo, {
    seed: options.seed ?? SEED,
    fakeWait: true,
    ...(packsDir ? { packsDir } : {}),
  });
  const opened = await openPages(browser, host);
  const table: Table = {
    ...opened,
    close: async () => {
      await opened.close();
      if (packsDir) rmSync(packsDir, { recursive: true, force: true });
    },
  };
  const { pad } = table;
  await enterWithTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  for (const [setting, option] of [
    ["party-size", "n-1"],
    ["hints", "off"],
  ]) {
    const button = pad.locator(`button[data-setting="${setting}"][data-option="${option}"]`);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, ["hero-a"]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "continue-begin", "continue");
  for (const id of OPENING_IDS) {
    await act(pad, `continue-opening-${id.replace(".", "-")}`, "continue");
  }
  return table;
};

/** What a table presses after a restart to get back to play: nothing reconnects by itself. */
const BACK_TO_PLAY = [
  'button[data-action-id="reconnect"]',
  'button[data-action-id="tower-connect"]',
  'button[data-action-id="tower-calibrate"]',
  'button[data-prompt-id="volume-1"]',
  'button[data-prompt-id="volume-keep"]',
  'button[data-action-id="turn-drums"]',
  'button[data-action-id="confirm"]',
];

/** A new host on the same database, its iPad through Continue and back in the saved game. */
const restart = async (browser: Browser, testInfo: TestInfo, table: Table): Promise<Table> => {
  const { databasePath } = table.host;
  await table.close();
  const host = await startAcceptanceHost(testInfo, { databasePath, seed: SEED, fakeWait: true });
  // The tower is still standing on the table, connected and calibrated, when the host comes back.
  host.tower.connect();
  host.tower.calibrate();
  const again = await openPages(browser, host);
  const { pad } = again;
  const main = deviceMain(pad);
  // A tower-linked evening asks the volume first (DEC-903); Continue is behind it.
  await setSoundAndKeep(pad);
  await act(pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(pad, ["hero-a"]);
  await expect
    .poll(
      async () => {
        if ((await main.getAttribute("data-screen")) === "play") return true;
        for (const selector of BACK_TO_PLAY) {
          const button = pad.locator(`${selector}:enabled`).first();
          if ((await button.count()) === 0) continue;
          await button.click();
          break;
        }
        return false;
      },
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(true);
  return again;
};

const stageIs = async (table: Table, stage: string) => {
  await expect(deviceMain(table.pad)).toHaveAttribute("data-chapter-stage", stage, {
    timeout: 20_000,
  });
};

const hear = async (table: Table, lineId: string) => {
  await table.board.evaluate((id) => {
    const socket = (window as unknown as { __btBoardSocket?: WebSocket }).__btBoardSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No board socket.");
    socket.send(JSON.stringify({ v: 2, type: "narration-ended", payload: { lineId: id } }));
  }, lineId);
};

/** Presses what a table presses between turns, and moves the clock when nothing is offered. */
const playUntilStamp = async (table: Table, quests: string) => {
  await table.host.host.applyTestSeed(`~test-quests-done:${quests}`);
  const atStamp = async () =>
    (await deviceMain(table.pad).getAttribute("data-chapter-stage")) === "stamp";
  for (let guard = 0; guard < 150; guard += 1) {
    if (await atStamp()) return;
    if (await pressBetween(table.pad, { actions: ["continue", "record", "end-turn"] })) continue;
    await expect
      .poll(
        async () => {
          const ready =
            (await atStamp()) ||
            (await betweenTurnButtons(table.pad, ["continue", "record", "end-turn"]).count()) > 0;
          // Look first, then move the clock: an advance past a beat would skip it.
          if (!ready) table.clock.advance(4_000);
          return ready;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  }
  await stageIs(table, "stamp");
};

/** From the chapter card to the close Scroll of a won chapter. */
const winToClose = async (table: Table, quests: string) => {
  await playUntilStamp(table, quests);
  table.clock.advance(4_000);
  await stageIs(table, "close");
};

/** From chapter 1's card to its close Scroll. */
const chapterOneToClose = async (table: Table) => {
  await stageIs(table, "card");
  table.clock.advance(4_000);
  await winToClose(table, "herald+ambush");
};

/** From a close Scroll to the next chapter's card, then its seal Reveal. */
const closeToReveal = async (table: Table) => {
  table.clock.advance(4_000);
  await stageIs(table, "card");
  table.clock.advance(4_000);
  await stageIs(table, "reveal");
};

const revealToTable = async (table: Table, seal: number) => {
  await hear(table, `seal-break.0${seal}~vo-01`);
  await stageIs(table, "table");
};

/** EV-06: the bottom toolbar is in view, "?" first and the gear last. */
const expectToolbar = async (pad: Page) => {
  const bar = pad.locator("footer.bt-bar--bottom");
  await expect(bar).toBeInViewport({ ratio: 1 });
  const controls = bar.locator(":scope > button, :scope > span > button");
  await expect(controls.first()).toHaveAttribute("aria-label", "Help");
  await expect(controls.last()).toHaveAttribute("aria-label", "Menu");
  // Nothing covers them: a trial click reaches each.
  await controls.first().click({ trial: true });
  await controls.last().click({ trial: true });
};

/** EV-08: "?" opens this screen's help on the iPad only, sends nothing, and Close returns. */
const expectHelp = async (table: Table, sent: string[]) => {
  const { pad, board } = table;
  const main = deviceMain(pad);
  const stage = await main.getAttribute("data-chapter-stage");
  const before = await pad.locator("main.bt-device").innerText();
  const count = sent.length;
  await pad.locator('footer.bt-bar--bottom button[aria-label="Help"]').click();
  const sheet = pad.locator("[data-help]");
  await expect(sheet).toHaveAttribute("data-help-screen", "seal-break-live");
  await expect(sheet.locator("p")).toHaveText(HELP);
  await expect(board.locator("[data-help]")).toHaveCount(0);
  await expect(main).toHaveAttribute("data-paused", "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await main.getAttribute("data-chapter-stage")).toBe(stage);
  expect(await pad.locator("main.bt-device").innerText()).toBe(before);
  expect(sent.slice(count).filter((frame) => !/"(ping|pong|heartbeat)"/.test(frame))).toEqual([]);
};

const expectNoNext = async (pad: Page) => {
  await expect(
    deviceMain(pad).locator('button[data-action-id="continue"], button[data-action-id="next"]'),
  ).toHaveCount(0);
};

type Saved = {
  events: string[];
  sealBroken: number[] | undefined;
  boons: string[];
};

/** The chapter's log and seals as the host last saved them. */
const savedChapters = (databasePath: string): Saved => {
  const opened = openDatabase(databasePath);
  try {
    const checkpoint = createEventStore(opened.db).latestCheckpoint();
    if (!checkpoint) throw new Error("The host saved no checkpoint.");
    const found = findChapters(JSON.parse(checkpoint.stateJson));
    if (!found) throw new Error("The checkpoint holds no chapters.");
    return {
      events: (found.events ?? []).map((row) => `${row.event}:${row.chapter}`),
      sealBroken: found.sealBroken,
      boons: found.boons,
    };
  } finally {
    opened.close();
  }
};

type ChaptersJson = {
  events?: Array<{ event: string; chapter: number }>;
  sealBroken?: number[];
  boons: string[];
};

/** The chapter store inside a checkpoint, wherever the host nests it (it may be a JSON string). */
const findChapters = (value: unknown): ChaptersJson | null => {
  if (typeof value === "string") {
    return value.startsWith("{") ? findChapters(JSON.parse(value)) : null;
  }
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if ("brokenSeals" in row && "boons" in row && "plan" in row)
    return row as unknown as ChaptersJson;
  for (const child of Object.values(row)) {
    const found = findChapters(child);
    if (found) return found;
  }
  return null;
};

const times = (rows: string[], row: string) => rows.filter((found) => found === row).length;

/**
 * Percent of pixels that differ (any channel by more than 24 of 255) between a mockup element and
 * a screen. Both are drawn at the screen's size.
 */
const pixelDiff = async (page: Page, mockup: Buffer, screen: Buffer): Promise<number> =>
  page.evaluate(
    async ([a, b]) => {
      const load = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        return image;
      };
      const [left, right] = [await load(a ?? ""), await load(b ?? "")];
      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = right.width;
        canvas.height = right.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("No canvas.");
        context.drawImage(image, 0, 0, right.width, right.height);
        return context.getImageData(0, 0, right.width, right.height).data;
      };
      const [one, two] = [pixels(left), pixels(right)];
      let differing = 0;
      for (let i = 0; i < one.length; i += 4) {
        if ([0, 1, 2].some((c) => Math.abs((one[i + c] ?? 0) - (two[i + c] ?? 0)) > 24)) {
          differing += 1;
        }
      }
      return (100 * differing) / (one.length / 4);
    },
    [mockup.toString("base64"), screen.toString("base64")],
  );

/** EV-04, EV-22: measures a screen against a mockup tab and records the number. */
const measure = async (
  browser: Browser,
  testInfo: TestInfo,
  page: Page,
  tab: string,
  device: "board" | "ipad",
  name: string,
) => {
  const context = await browser.newContext({ viewport: { width: 2900, height: 1400 } });
  try {
    const mock = await context.newPage();
    await mock.goto(`${pathToFileURL(MOCKUP).href}#${tab}`);
    // The mockup draws the iPad beside the board; at full size it would lie over the board's shot.
    const other = device === "board" ? ".mk-ipad-wrap" : ".mk-board-wrap";
    await mock.addStyleTag({
      content:
        ".mk-state{zoom:1!important}.bt-board{width:1920px!important;height:1080px!important}" +
        `.bt-device{width:768px!important;height:1024px!important}${other}{display:none!important}`,
    });
    await mock.evaluate(() => document.fonts.ready);
    const drawn = await mock
      .locator(`.mk-state.on ${device === "board" ? ".bt-board" : ".bt-device"}`)
      .screenshot({ animations: "disabled", path: testInfo.outputPath(`${name}-mockup.png`) });
    const screen = await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(`${name}-screen.png`),
    });
    const percent = await pixelDiff(mock, drawn, screen);
    const line = `C4/13 screenshot diff ${name}: ${percent.toFixed(2)}%`;
    testInfo.annotations.push({ type: "screenshot-diff", description: line });
    console.log(line);
  } finally {
    await context.close();
  }
};

const kingdomButtons = (pad: Page) => pad.locator("[data-skull-pick] button[data-skull-kingdom]");
const buildingButtons = (pad: Page) => pad.locator("[data-skull-pick] button[data-skull-building]");

/** One freed skull: a kingdom, the first building that takes it, Place skull. */
const placeSkull = async (pad: Page) => {
  await kingdomButtons(pad).nth(1).click();
  await pad.locator("button[data-skull-building]:enabled").first().click();
  await pad.locator("button[data-skull-place]").click();
};

test.describe("C4/13 the seal break live", { tag: "@ipad-only" }, () => {
  test("EV-01 to EV-04, EV-06 to EV-08, EV-10 to EV-14, EV-17 to EV-19, EV-22: chapter 1's seal break", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    let table = await openTable(browser, testInfo, { twoFreed: true });
    try {
      const { sent } = table;
      await stageIs(table, "card");
      await table.host.host.applyTestSeed("~test-inside:2");
      await chapterOneToClose(table);

      // The close Scroll.
      await expect(table.board.locator("[data-chapter-note]")).toHaveText(
        "The chapter is won. A seal breaks.",
      );
      await expectNoNext(table.pad);
      await expectToolbar(table.pad);
      await expectHelp(table, sent);
      table.clock.advance(4_000);
      await stageIs(table, "card");
      await expect(table.board.locator("[data-chapter-name]")).toHaveText("The Keep");
      await expect(table.pad.locator("[data-set-table]")).toHaveCount(0);
      table.clock.advance(4_000);

      // The Reveal: held by its line past 4 s (EV-10), named (EV-02, EV-11).
      await stageIs(table, "reveal");
      const seal = table.board.locator("[data-seal]");
      await expect(seal.locator("[data-seal-name]")).toHaveText("The Road Seal");
      await expect(seal.locator("[data-seal-line]")).toHaveText(SEAL_LINES[0] ?? "");
      await expect(seal.locator("[data-seal-boon]")).toHaveText(
        "Its glyph lends you strength: the long road gives a little: your next roll gets +1 move.",
      );
      await expectNoNext(table.pad);
      await expectToolbar(table.pad);
      await expectHelp(table, sent);
      table.clock.advance(4_500);
      await holdsFor(500, () => stageIs(table, "reveal"));
      await revealToTable(table, 1);

      // Set the table (EV-13, EV-17, EV-18, EV-19).
      const rows = deviceMain(table.pad).locator("[data-set-table] [data-table-row]");
      const words = ["The Road Seal", "Freed skulls: 2", "Quest tokens: The Barrow, The Shrine"];
      await expect(rows).toHaveText(words);
      await expect(table.board.locator("[data-set-table] [data-table-row]")).toHaveText(words);
      // The words must be seen, not only present: nothing on the board lies over them (SCR-014).
      await expectUncovered(table.board, "[data-set-table] [data-table-title]", 1);
      await expectUncovered(table.board, "[data-set-table] [data-table-row]", words.length);
      await expect(table.pad.locator("[data-set-table]")).not.toContainText(/glyph|drum|traitor/i);
      await expect(deviceMain(table.pad).locator("button.bt-primary")).toHaveCount(1);
      await expect(table.pad.locator("[data-skull-pick]")).toHaveCount(0);
      await expectToolbar(table.pad);
      await expectHelp(table, sent);
      table.clock.advance(30_000);
      await holdsFor(500, () => stageIs(table, "table"));
      await measure(browser, testInfo, table.board, "set-table-seal", "board", "set-table-board");
      await measure(browser, testInfo, table.pad, "set-table-seal", "ipad", "set-table-ipad");
      for (const id of ["seal", "skulls", "tokens"]) {
        const tick = table.pad.locator(`[data-table-tick="${id}"]`);
        await tick.click();
        await expect(tick).toHaveAttribute("aria-pressed", "true");
      }
      await table.pad.locator("button[data-table-done]").click();

      // The freed skulls: kingdom, then building (EV-03, EV-12).
      const pick = table.pad.locator("[data-skull-pick]");
      await expect(pick).toHaveAttribute("data-skull-pick", "kingdom", { timeout: 20_000 });
      await expect(kingdomButtons(table.pad)).toHaveText(KINGDOMS);
      await expect(table.board.locator("main.bt-board")).toContainText(
        "Skulls are freed. Choose a kingdom.",
      );
      await expectToolbar(table.pad);
      await expectHelp(table, sent);
      await measure(browser, testInfo, table.board, "s=3", "board", "skull-kingdom-board");
      await measure(browser, testInfo, table.pad, "s=3", "ipad", "skull-kingdom-ipad");
      await kingdomButtons(table.pad).nth(1).click();
      await expect(pick).toHaveAttribute("data-skull-pick", "building");
      await expect(buildingButtons(table.pad)).toHaveText(BUILDINGS);
      await expectToolbar(table.pad);
      await expectHelp(table, sent);
      await measure(browser, testInfo, table.pad, "s=4", "ipad", "skull-building-ipad");
      await table.pad.locator("button[data-skull-building]:enabled").first().click();
      await table.pad.locator("button[data-skull-place]").click();
      // The second skull starts again at the kingdom.
      await expect(pick).toHaveAttribute("data-skull-pick", "kingdom", { timeout: 20_000 });

      // EV-14: quit after 1 of 2, Continue: the prompt for skull 2.
      table = await restart(browser, testInfo, table);
      await expect(table.pad.locator("[data-skull-pick]")).toHaveAttribute(
        "data-skull-pick",
        "kingdom",
        { timeout: 20_000 },
      );
      await placeSkull(table.pad);
      await expect(table.pad.locator("[data-skull-pick]")).toHaveCount(0, { timeout: 20_000 });
      await expect(deviceMain(table.pad)).not.toHaveAttribute("data-chapter-stage", /.+/);

      // EV-01, EV-17: each beat once, in order; one table.done; the skulls last.
      const saved = savedChapters(table.host.databasePath);
      expect(saved.events).toEqual([
        "chapter.card:1",
        "chapter.stamp:1",
        "scroll.shown:1",
        "chapter.card:2",
        "seal.broken:2",
        "glyph.revealed:2",
        "table.shown:2",
        "table.done:2",
        "skulls.placed:2",
      ]);
      expect(saved.sealBroken).toEqual([1]);
    } finally {
      await table.close();
    }
  });

  test("EV-02, EV-11, EV-13, EV-20, EV-24, C4/08 EV-05 and EV-07: the three seals to the game's end", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    let table = await openTable(browser, testInfo, { twoFreed: true });
    try {
      await stageIs(table, "card");
      await table.host.host.applyTestSeed("~test-inside:2");
      await chapterOneToClose(table);
      await closeToReveal(table);
      await revealToTable(table, 1);
      await expect(table.pad.locator('[data-table-row="skulls"]')).toHaveText("Freed skulls: 2");
      // EV-24 (a): no row ticked; Done is enabled and one press ends the step.
      const done = table.pad.locator("button[data-table-done]");
      await expect(done).toBeEnabled();
      await done.click();
      await expect(table.pad.locator("[data-skull-pick]")).toBeVisible({ timeout: 20_000 });
      await placeSkull(table.pad);
      await expect(table.pad.locator("[data-skull-pick]")).toHaveAttribute(
        "data-skull-pick",
        "kingdom",
      );
      await placeSkull(table.pad);
      await expect(table.pad.locator("[data-skull-pick]")).toHaveCount(0, { timeout: 20_000 });
      expect(savedChapters(table.host.databasePath).sealBroken).toBeUndefined();

      // EV-20: chapter 2's win: stamp, Scroll, The Tower's card, then the Keep Seal.
      await winToClose(table, "barrow+shrine");
      table.clock.advance(4_000);
      await stageIs(table, "card");
      await expect(table.board.locator("[data-chapter-name]")).toHaveText("The Tower");
      await expect(table.pad.locator("[data-set-table]")).toHaveCount(0);
      table.clock.advance(4_000);
      await stageIs(table, "reveal");
      await expect(table.board.locator("[data-seal-name]")).toHaveText("The Keep Seal");
      await expect(table.board.locator("[data-seal-line]")).toHaveText(SEAL_LINES[1] ?? "");
      await revealToTable(table, 2);
      const rows = deviceMain(table.pad).locator("[data-set-table] [data-table-row]");
      await expect(rows.first()).toHaveText("The Keep Seal");
      await expect(table.pad.locator('[data-table-row="tokens"]')).not.toContainText("Barrow");
      // EV-24 (b): only the tokens row ticked.
      await table.pad.locator('[data-table-tick="tokens"]').click();
      await table.pad.locator("button[data-table-done]").click();
      await expect(table.pad.locator("[data-set-table]")).toHaveCount(0, { timeout: 20_000 });
      // However many the seal freed (the draw is seeded): place until the picker is gone.
      const pick = table.pad.locator("[data-skull-pick]");
      await expect(async () => {
        if ((await pick.count()) > 0) await placeSkull(table.pad);
        await expect(pick).toHaveCount(0, { timeout: 2_000 });
      }).toPass({ timeout: 60_000 });
      expect(savedChapters(table.host.databasePath).sealBroken).toBeUndefined();

      // C4/08 EV-07, EV-11: chapter 3's win breaks the Warden's Seal, alone, then the win.
      await winToClose(table, "lock+last-stand");
      table.clock.advance(4_000);
      await stageIs(table, "seal");
      await expect(table.board.locator("[data-seal-name]")).toHaveText("The Warden's Seal");
      await expect(table.board.locator("[data-seal-line]")).toHaveText(SEAL_LINES[2] ?? "");
      await expect(table.board.locator("[data-seal-boon], [data-glyph-mark]")).toHaveCount(0);
      await expect(table.board.locator('[data-outcome-audio="seal-break.03~vo-01"]')).toHaveCount(
        1,
      );
      await expect
        .poll(() =>
          table.board
            .locator('[data-seal-painting] img[src$="painting.seal-break-final.webp"]')
            .evaluate((img) => (img as HTMLImageElement).naturalWidth),
        )
        .toBe(1920);
      // The iPad's card has the one Continue, and no timer moves the break on.
      await expect(table.pad.locator("[data-seal-heading]")).toHaveText("The Warden's Seal breaks");
      const onward = deviceMain(table.pad).locator('button[data-action-id="continue"]');
      await expect(onward).toHaveText("Continue");
      table.clock.advance(30_000);
      await holdsFor(500, () => stageIs(table, "seal"));
      await onward.click();
      for (const stage of ["scene", "closing", "summary"]) {
        await expect(deviceMain(table.pad)).toHaveAttribute("data-outcome-stage", stage, {
          timeout: 20_000,
        });
        await expect(table.pad.locator("[data-set-table], [data-skull-pick]")).toHaveCount(0);
        // The closing has a packed line, so it waits for that line's end; the others for 4 s.
        if (stage === "closing") await hear(table, "chapter-win.03~vo-01");
        else table.clock.advance(4_000);
      }
      await expect(deviceMain(table.pad)).toHaveAttribute("data-screen", "session", {
        timeout: 20_000,
      });

      // C4/08 EV-05: finish, reload: one record, byte-identical.
      const { databasePath } = table.host;
      const records = () => {
        const opened = openDatabase(databasePath);
        try {
          return JSON.stringify(projectGameRecords(createEventStore(opened.db)));
        } finally {
          opened.close();
        }
      };
      const before = records();
      expect(JSON.parse(before)).toHaveLength(1);
      await table.close();
      const host = await startAcceptanceHost(testInfo, {
        databasePath,
        seed: SEED,
        fakeWait: true,
      });
      table = await openPages(browser, host);
      await expect(deviceMain(table.pad)).toHaveAttribute("data-screen", /.+/, { timeout: 20_000 });
      expect(records()).toBe(before);
    } finally {
      await table.close();
    }
  });

  test("EV-05, EV-15, EV-16, EV-23, C4/07 EV-08: restarts around the seal, which the tower reports as seal 2", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    let table = await openTable(browser, testInfo, { twoFreed: true });
    try {
      await stageIs(table, "card");
      await table.host.host.applyTestSeed("~test-broken-seals:road-seal");
      await chapterOneToClose(table);

      // C4/07 EV-08, EV-15: quit after the stamp, before the seal; Continue still breaks it.
      table = await restart(browser, testInfo, table);
      await stageIs(table, "close");
      await closeToReveal(table);

      // EV-15: a restart during the Reveal shows it again.
      table = await restart(browser, testInfo, table);
      await stageIs(table, "reveal");
      await expect(table.board.locator("[data-seal-name]")).toHaveText("The Keep Seal");
      await expect(table.board.locator("[data-seal]")).toHaveAttribute("data-glyph", "glyph-keep");
      await revealToTable(table, 2);

      // EV-23, EV-16: tick the seal row, open Volume, restart, Continue.
      const tick = table.pad.locator('[data-table-tick="seal"]');
      await tick.click();
      await expect(tick).toHaveAttribute("aria-pressed", "true");
      await table.pad.locator('[data-action="menu"]').click();
      await table.pad.locator('[data-menu] button[data-gear-item="volume"]').click();
      table = await restart(browser, testInfo, table);
      await stageIs(table, "table");
      await expect(table.pad.locator("[data-menu], [data-panel], [data-gear-panel]")).toHaveCount(
        0,
      );
      await expect(table.board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(table.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(table.pad);
      await expect(table.pad.locator('[data-table-tick="seal"]')).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await table.pad.locator("button[data-table-done]").click();
      await expect(table.pad.locator("[data-set-table]")).toHaveCount(0, { timeout: 20_000 });

      // EV-05, EV-15, EV-23: seal 2 recorded once, its beats and boon applied once.
      const saved = savedChapters(table.host.databasePath);
      expect(saved.sealBroken).toEqual([2]);
      for (const row of ["chapter.card:2", "seal.broken:2", "glyph.revealed:2", "table.done:2"]) {
        expect(times(saved.events, row), `${row} in ${saved.events.join(", ")}`).toBe(1);
      }
      expect(saved.boons).toHaveLength(1);
    } finally {
      await table.close();
    }
  });

  test("EV-09: with no packed line the close Scroll and the Reveal move on after 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const packsDir = silentPacks();
    // openTable's close removes the copied packs.
    const table = await openTable(browser, testInfo, { packsDir });
    try {
      await chapterOneToClose(table);
      await expectNoNext(table.pad);
      table.clock.advance(3_800);
      await holdsFor(300, () => stageIs(table, "close"));
      table.clock.advance(200);
      await stageIs(table, "card");
      table.clock.advance(4_000);
      await stageIs(table, "reveal");
      await expectNoNext(table.pad);
      table.clock.advance(3_800);
      await holdsFor(300, () => stageIs(table, "reveal"));
      table.clock.advance(200);
      await stageIs(table, "table");
    } finally {
      await table.close();
    }
  });

  test("EV-09, EV-10: a narrated close Scroll waits for its audio end, not the timer", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const line = "chapter.line-1";
    const table = await openTable(browser, testInfo, { seed: `${SEED}~test-chapter-line:${line}` });
    try {
      await stageIs(table, "card");
      await hear(table, line);
      await expect(deviceMain(table.pad)).not.toHaveAttribute("data-chapter-stage", "card", {
        timeout: 20_000,
      });
      await playUntilStamp(table, "herald+ambush");
      await hear(table, line);
      await stageIs(table, "close");
      await expectNoNext(table.pad);
      table.clock.advance(4_500);
      await holdsFor(500, () => stageIs(table, "close"));
      await hear(table, line);
      await stageIs(table, "card");
    } finally {
      await table.close();
    }
  });

  test("EV-25: a freed skull that fells the fourth building ends the game at once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const table = await openTable(browser, testInfo, { twoFreed: true });
    try {
      await stageIs(table, "card");
      await table.host.host.applyTestSeed("~test-inside:2");
      await chapterOneToClose(table);
      await closeToReveal(table);
      await revealToTable(table, 1);
      await table.host.host.applyTestSeed(
        "~test-skulls:S-southern-wastes=4,S-howling-desert=4,W-anza=4,W-akartus=3",
      );
      await table.pad.locator("button[data-table-done]").click();
      await expect(table.pad.locator("[data-skull-pick]")).toBeVisible({ timeout: 20_000 });
      await table.pad.locator('button[data-skull-kingdom="W"]').click();
      await table.pad.locator('button[data-skull-building="Sanctuary"]').click();
      await table.pad.locator("button[data-skull-place]").click();
      await expect(deviceMain(table.pad)).toHaveAttribute("data-outcome-stage", /.+/, {
        timeout: 20_000,
      });
      await expect(table.pad.locator("[data-skull-pick]")).toHaveCount(0);
      const saved = savedChapters(table.host.databasePath);
      expect(times(saved.events, "skulls.placed:2")).toBe(0);
    } finally {
      await table.close();
    }
  });
});
