import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pickScreenMark, type StampedMark } from "../../../web/lib/ScreenMark.ts";

/**
 * The file side of `capturePair` (#868): PNG names, the row for one captured moment, and writing
 * it to `BT_SHOTS_DIR/shots.json`. No Playwright here, so it is unit-tested on its own
 * (`apps/bloodtower/src/e2e/unit/`, outside Playwright's testDir).
 */

export type ScreenState = { screen: string; variant: string };

/** One page of a pair. Unknown values are null, and the viewer shows them as unavailable. */
export type PageShot = {
  role: "storyboard" | "device";
  screenId: string | null;
  variant: string | null;
  meta: Record<string, unknown> | null;
  /** Relative to `BT_SHOTS_DIR`. */
  png: string;
  source: string | null;
  mockupRef: string | null;
  /** Every stamped screen on the page, outer to inner: what counts for coverage. */
  marks: ScreenState[];
};

export type ShotRow = {
  pairId: string;
  /** The Playwright project, so the same pair from two projects never collides. */
  project: string;
  testName: string;
  board: PageShot;
  pads: PageShot[];
  mockupRef?: string;
  /** States the test said it captures; one missing from the catalog is Stale. */
  expected?: ScreenState[];
};

export type ShotsFile = { rows: ShotRow[] };

/** `{project}/{pairId}--board.png`, and `--ipad.png` for one pad or `--ipad-N.png` for several. */
export const shotNames = (project: string, pairId: string, pads: number) => ({
  board: `${project}/${pairId}--board.png`,
  pads: Array.from({ length: pads }, (_, index) =>
    pads === 1 ? `${project}/${pairId}--ipad.png` : `${project}/${pairId}--ipad-${index + 1}.png`,
  ),
});

const parseMeta = (meta: string | null): Record<string, unknown> | null => {
  if (meta === null) return null;
  try {
    const value: unknown = JSON.parse(meta);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { raw: meta };
  } catch {
    // Not JSON: kept whole as text, so the bug stub still carries it.
    return { raw: meta };
  }
};

/** A page's shot from the marks read off it: the innermost names it; all of them count. */
export const pageShot = (
  role: PageShot["role"],
  marks: readonly StampedMark[],
  png: string,
): PageShot => {
  const mark = pickScreenMark(marks);
  return {
    role,
    screenId: mark?.screen ?? null,
    variant: mark?.variant ?? null,
    meta: parseMeta(mark?.meta ?? null),
    png,
    source: mark?.source ?? null,
    mockupRef: mark?.mockupRef ?? null,
    marks: marks.map((one) => ({ screen: one.screen, variant: one.variant })),
  };
};

/** The row's expected states that no page of the pair shows. */
export const missingExpected = (row: ShotRow): ScreenState[] => {
  const seen = [row.board, ...row.pads].flatMap((page) => page.marks);
  return (row.expected ?? []).filter(
    (want) => !seen.some((mark) => mark.screen === want.screen && mark.variant === want.variant),
  );
};

/** How long a writer waits for the lock before it fails. The lock is held for milliseconds. */
export const LOCK_GIVE_UP_MS = 30_000;

const errorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? (error as NodeJS.ErrnoException).code : undefined;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const readShots = (file: string): ShotsFile => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { rows: [] };
    throw error;
  }
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as ShotsFile).rows)) {
    throw new Error(`${file} is not a shots manifest ({ rows: [...] }); it was left as it is.`);
  }
  return parsed as ShotsFile;
};

/**
 * Puts one row in `dir/shots.json`, replacing any earlier row for the same project and pairId:
 * the PNG names are fixed per project and pairId, so a second run into the same folder, or a
 * retry, overwrites the pictures, and its row must replace the old one or the old marks would
 * sit beside the new pictures.
 *
 * Playwright runs specs in parallel workers, so the write holds a lock folder (`mkdir` is atomic)
 * and swaps the file in with a rename. Everything under the lock is synchronous, so no timeout
 * or await can leave it behind; only a process killed inside those few calls can. A lock is
 * never broken by another writer (two writers clearing one lock could both take it). A writer
 * that waits 30 s fails, naming the lock folder to delete.
 */
export async function putShotRow(dir: string, row: ShotRow): Promise<void> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, "shots.json");
  const lock = `${file}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      if (Date.now() - started > LOCK_GIVE_UP_MS) {
        throw new Error(
          `capturePair: ${lock} is still held after ${LOCK_GIVE_UP_MS / 1000} s; row ${row.project}/${row.pairId} was not written. If no capture run is going, a killed run left it: delete that folder.`,
        );
      }
      await pause(5 + Math.floor(Math.random() * 20));
    }
  }
  const temp = `${file}.${process.pid}.${started}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const shots = readShots(file);
    shots.rows = shots.rows.filter(
      (old) => !(old.project === row.project && old.pairId === row.pairId),
    );
    shots.rows.push(row);
    writeFileSync(temp, `${JSON.stringify(shots, null, 2)}\n`);
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  } finally {
    rmdirSync(lock);
  }
}

/** One page's picture, as Playwright took it. */
export type ShotPicture = { shot: PageShot; body: Buffer };

/**
 * Records a captured moment: attaches every PNG to the report and, with `dir` (`BT_SHOTS_DIR`),
 * writes the PNGs and the row. It runs before `expected` is checked, so a moment that misses an
 * expected state is still in shots.json, where check:shots reports it Stale when the code no
 * longer declares the state. Returns the expected states no page showed.
 */
export async function recordShots(
  row: ShotRow,
  pictures: readonly ShotPicture[],
  {
    dir,
    attach,
  }: {
    dir: string | undefined;
    attach: (name: string, body: Buffer) => Promise<void>;
  },
): Promise<ScreenState[]> {
  for (const { shot, body } of pictures) {
    await attach(shot.png.slice(row.project.length + 1), body);
  }
  if (dir) {
    for (const { shot, body } of pictures) {
      const path = join(dir, shot.png);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    }
    await putShotRow(dir, row);
  }
  return missingExpected(row);
}
