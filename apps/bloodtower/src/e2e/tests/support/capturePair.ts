import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { readScreenMarks } from "../../../web/lib/ScreenMark.ts";
import { waitForBoardAnimationsSettled } from "./acceptance.ts";
import { settlePageAnimations } from "./animations.ts";
import {
  appendShotRow,
  type PageShot,
  pageShot,
  type ScreenState,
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
 *    `BT_SHOTS_DIR/{project}/` and appends one row to `BT_SHOTS_DIR/shots.json`.
 *
 * The screen badge stays off: capturePair never adds `?screenId=1`. A run built with
 * `BT_SCREEN_STAMP=1` shows it, by choice. `expected` names states this moment must show; each
 * must be stamped on one of the pages, and one the code no longer declares is reported Stale.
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
  const shots: { shot: PageShot; body: Buffer }[] = [];
  for (const { page, role, png } of pages) {
    const marks = await page.evaluate(readScreenMarks);
    shots.push({ shot: pageShot(role, marks, png), body: await page.screenshot() });
  }

  for (const state of expected ?? []) {
    const seen = shots.flatMap(({ shot }) => shot.marks);
    expect(
      seen.some((mark) => mark.screen === state.screen && mark.variant === state.variant),
      `${pairId}: expected ${state.screen}#${state.variant} on the board or a pad`,
    ).toBe(true);
  }

  for (const { shot, body } of shots) {
    await testInfo.attach(shot.png.slice(project.length + 1), { body, contentType: "image/png" });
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

  const dir = process.env.BT_SHOTS_DIR;
  if (dir) {
    for (const { shot, body } of shots) {
      const path = join(dir, shot.png);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    }
    await appendShotRow(dir, row);
  }
  return row;
};
