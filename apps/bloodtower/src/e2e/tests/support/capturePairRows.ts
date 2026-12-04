import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pickScreenMark, type StampedMark } from "../../../web/lib/ScreenMark.ts";

/**
 * The file side of `capturePair` (#868): PNG names, the row for one captured moment, and the
 * append to `BT_SHOTS_DIR/shots.json`. No Playwright here, so it is unit-tested on its own.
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

const LOCK_STALE_MS = 30_000;
const LOCK_GIVE_UP_MS = 20_000;

const errorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? (error as NodeJS.ErrnoException).code : undefined;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** The lock's age in ms, or null when it is already gone. */
const lockAge = async (lock: string): Promise<number | null> => {
  try {
    return Date.now() - (await stat(lock)).mtimeMs;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
};

const readShots = async (file: string): Promise<ShotsFile> => {
  let text: string;
  try {
    text = await readFile(file, "utf8");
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
 * Appends one row to `dir/shots.json`. Playwright runs specs in parallel workers, so the append
 * holds a lock folder (`mkdir` is atomic) and swaps the file in with a rename. A lock older than
 * 30 s is from a worker that died and is cleared; after 20 s of waiting the append fails loudly.
 */
export async function appendShotRow(dir: string, row: ShotRow): Promise<void> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, "shots.json");
  const lock = `${file}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      const age = await lockAge(lock);
      if (age !== null && age > LOCK_STALE_MS) {
        await rm(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() - started > LOCK_GIVE_UP_MS) {
        throw new Error(`capturePair: ${lock} is still held; row ${row.pairId} was not written.`);
      }
      await pause(5 + Math.floor(Math.random() * 20));
    }
  }
  try {
    const shots = await readShots(file);
    shots.rows.push(row);
    const temp = `${file}.${process.pid}.${started}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(temp, `${JSON.stringify(shots, null, 2)}\n`);
    await rename(temp, file);
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
