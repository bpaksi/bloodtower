import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TV_DELAY_STEPS } from "../../protocols/v2/views.ts";
import type { HostLogger } from "../log/hostLog.ts";

/*
 * What belongs to the table and not to a game (#1325): the TV delay. One small file in the data
 * folder, so it lasts from night to night. It is in no game's state and no event log, so a
 * Continue or a replay cannot bring an old value back.
 */

export const TABLE_FILE = "table.json";

const isDelay = (value: unknown): value is number => TV_DELAY_STEPS.some((step) => step === value);

export type TableSettings = {
  tvDelayMs: () => number;
  /** Takes the new delay at once. False when it could not be saved for the next night. */
  setTvDelayMs: (ms: number) => boolean;
};

/** `dataDir` is null for a host that keeps nothing (a test). */
export const createTableSettings = (dataDir: string | null, log: HostLogger): TableSettings => {
  const file = dataDir === null ? null : join(dataDir, TABLE_FILE);
  let tvDelayMs = 0;
  if (file !== null) {
    let text: string | null = null;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        log.error("table-settings", `${file} could not be read: ${String(error)}`);
      }
    }
    if (text !== null) {
      try {
        const saved = (JSON.parse(text) as { tvDelayMs?: unknown } | null)?.tvDelayMs;
        if (!isDelay(saved)) throw new Error("it holds no TV delay this game knows.");
        tvDelayMs = saved;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        log.error("table-settings", `${file} counts as no TV delay: ${detail}`);
      }
    }
  }
  return {
    tvDelayMs: () => tvDelayMs,
    setTvDelayMs: (ms) => {
      if (!isDelay(ms)) throw new Error(`${ms} ms is no TV delay.`);
      tvDelayMs = ms;
      if (file === null) return true;
      try {
        writeFileSync(`${file}.tmp`, `${JSON.stringify({ tvDelayMs })}\n`);
        renameSync(`${file}.tmp`, file);
        return true;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        log.error("table-settings", `The TV delay was not saved: ${detail}`);
        return false;
      }
    },
  };
};
