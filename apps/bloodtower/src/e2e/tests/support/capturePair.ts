import { expect, type Page, type TestInfo } from "@playwright/test";
import { readScreenMarks } from "../../../web/lib/ScreenMark.ts";
import { waitForBoardAnimationsSettled } from "./acceptance.ts";
import { settlePageAnimations } from "./animations.ts";
import {
  pageShot,
  recordShots,
  type ScreenState,
  type ShotPicture,
  type ShotRow,
  shotNames,
} from "./capturePairRows.ts";

/**
 * Visual testing, Phase 2 (#868; apps/bloodtower/plans/visual-testing-design.md). One captured
 * moment of a game: the Story board and every iPad, settled, read and shot together.
 *
 * 1. Settles both seats: the board's animations and images (`waitForBoardAnimationsSettled`) and
 *    the ink-in reveals on the board and every pad (`settlePageAnimations`).
 * 2. Reads the `data-bt-*` marks off each live page at that moment.
 * 3. Attaches `{pairId}--board.png` and `{pairId}--ipad.png` (`--ipad-N.png` for several pads) to
 *    the Playwright report and, when `BT_SHOTS_DIR` is set, writes them under
 *    `BT_SHOTS_DIR/{project}/` and puts one row in `BT_SHOTS_DIR/shots.json` (replacing an
 *    earlier row for the same project and pairId).
 *
 * The screen badge stays off: capturePair never adds `?screenId=1`. A run built with
 * `BT_SCREEN_STAMP=1` shows it, by choice. `expected` names states this moment must show. The
 * moment is recorded first, then the test fails for each one on no page; check:shots reports one
 * the code no longer declares as Stale.
 */
export const capturePair = async (
  testInfo: TestInfo,
  {
    board,
    pads,
    pairId,
    expected,
  }: { board: Page; pads: readonly Page[]; pairId: string; expected?: readonly ScreenState[] },
): Promise<ShotRow> => {
  await waitForBoardAnimationsSettled(board);
  await settlePageAnimations(board);
  for (const pad of pads) await settlePageAnimations(pad);

  const project = testInfo.project.name || "default";
  const names = shotNames(project, pairId, pads.length);
  const pages = [
    { page: board, role: "storyboard" as const, png: names.board },
    ...pads.map((page, index) => ({ page, role: "device" as const, png: names.pads[index] ?? "" })),
  ];
  const skipPngInCi = Boolean(process.env.CI && !process.env.BT_SHOTS_DIR);
  const shots: ShotPicture[] = [];
  for (const { page, role, png } of pages) {
    const marks = await page.evaluate(readScreenMarks);
    const body = skipPngInCi ? Buffer.alloc(0) : await page.screenshot();
    shots.push({ shot: pageShot(role, marks, png), body });
  }

  const [boardShot, ...padShots] = shots.map(({ shot }) => shot);
  if (!boardShot) throw new Error(`capturePair ${pairId}: no board shot.`);
  const mockupRef =
    boardShot.mockupRef ?? padShots.find((shot) => shot.mockupRef !== null)?.mockupRef;
  const row: ShotRow = {
    pairId,
    project,
    testName: testInfo.titlePath.join(" › "),
    board: boardShot,
    pads: padShots,
    ...(mockupRef ? { mockupRef } : {}),
    ...(expected && expected.length > 0 ? { expected: [...expected] } : {}),
  };

  // Recorded first, so a moment missing an expected state still reaches shots.json (Stale there).
  const missing = await recordShots(row, shots, {
    dir: process.env.BT_SHOTS_DIR,
    attach: async (name, body) => {
      if (skipPngInCi) return;
      await testInfo.attach(name, { body, contentType: "image/png" });
    },
  });
  expect(
    missing.map((state) => `${state.screen}#${state.variant}`),
    `${pairId}: expected states on neither the board nor a pad`,
  ).toEqual([]);
  return row;
};
