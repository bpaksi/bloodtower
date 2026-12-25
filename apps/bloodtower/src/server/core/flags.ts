import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HostLogger } from "../log/hostLog.ts";

/*
 * Flags from playing (#1344): a player marks a beat to look at again. One JSON line each in the
 * data folder. They are never committed and never leave this machine.
 */

export const FLAGS_FILE = "flags.jsonl";

export type Flag = {
  readonly v: 1;
  readonly id: string;
  /** UTC. */
  readonly at: string;
  readonly story: { readonly id: string; readonly version: string } | null;
  /** The beat on the TV, or the last one it had. Null for "no beat". */
  readonly beat: {
    readonly name: string;
    /** The asset that played: for a timeline, the one its endings had led to. */
    readonly ref: string | null;
    /** How far into `ref` the TV was. Null when the TV had not said that it began. */
    readonly ms: number | null;
    /** How long after the first beat began. */
    readonly elapsedMs: number | null;
    readonly ended: boolean;
  } | null;
  readonly screen: string;
  readonly text: string | null;
};

const idOf = (line: string): string | undefined => {
  const value: unknown = JSON.parse(line);
  return typeof value === "object" && value !== null && "id" in value
    ? String(value.id)
    : undefined;
};

export type FlagStore = {
  /** Keeps a new flag, or gives the one with this id its text. Throws when it cannot be written. */
  save: (flag: Flag) => void;
};

export const createFlagStore = (dataDir: string, log: HostLogger): FlagStore => {
  const file = join(dataDir, FLAGS_FILE);
  const toldOf = new Set<string>();
  const read = (): string => {
    try {
      return readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    }
  };
  return {
    save: (flag) => {
      const text = read();
      const lines = text.split("\n");
      const at = lines.findIndex((line) => {
        if (line.trim() === "") return false;
        try {
          return idOf(line) === flag.id;
        } catch (error) {
          // Kept as it is: it may be half a flag from a crash.
          if (!toldOf.has(line)) {
            toldOf.add(line);
            log.warn("flag-line", `${file} has a line that is no flag: ${String(error)}`);
          }
          return false;
        }
      });
      if (at < 0) {
        // A crash can leave the last line without its end.
        const gap = text === "" || text.endsWith("\n") ? "" : "\n";
        appendFileSync(file, `${gap}${JSON.stringify(flag)}\n`);
        return;
      }
      // The moment stays the one of the first press. Only its text is new.
      const kept = JSON.parse(lines[at] ?? "") as Flag;
      lines[at] = JSON.stringify({ ...kept, text: flag.text ?? kept.text });
      writeFileSync(`${file}.tmp`, lines.join("\n"));
      renameSync(`${file}.tmp`, file);
    },
  };
};
