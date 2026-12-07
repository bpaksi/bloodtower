import { openDatabase } from "../../../server/db/client.ts";
import { createEventStore } from "../../../server/events/store.ts";

export type SavedTower = { found: string[]; cleared: string[]; levels: string[][] };

type Row = Record<string, unknown>;

/** The first object that passes `is`, wherever it is nested, saved JSON strings included. */
const find = (value: unknown, is: (row: Row) => boolean): Row | null => {
  if (typeof value === "string") {
    return value.startsWith("{") ? find(JSON.parse(value), is) : null;
  }
  if (typeof value !== "object" || value === null) return null;
  const row = value as Row;
  if (is(row)) return row;
  for (const child of Object.values(row)) {
    const found = find(child, is);
    if (found) return found;
  }
  return null;
};

const saved = (databasePath: string, what: string, is: (row: Row) => boolean): Row => {
  const opened = openDatabase(databasePath);
  try {
    const checkpoint = createEventStore(opened.db).latestCheckpoint();
    if (!checkpoint) throw new Error("The host saved no checkpoint.");
    const found = find(JSON.parse(checkpoint.stateJson), is);
    if (!found) throw new Error(`The checkpoint holds no ${what}.`);
    return found;
  } finally {
    opened.close();
  }
};

/** The Tower's record inside the host's last checkpoint. */
export const savedTower = (databasePath: string): SavedTower =>
  saved(databasePath, "Tower", (row) => "guardLevel" in row && "cleared" in row) as SavedTower;

/** The state log (the day clock's events) inside the host's last checkpoint. */
export const savedClockEvents = (databasePath: string): { kind: string }[] =>
  saved(databasePath, "state log", (row) => "nightsCounted" in row && Array.isArray(row.events))
    .events as { kind: string }[];

/** The running battle's own log inside the host's last checkpoint, as the kinds of its rows. */
export const savedBattleKinds = (databasePath: string): string[] => {
  const battle = saved(
    databasePath,
    "battle",
    (row) => "phases" in row && "deckPos" in row && Array.isArray(row.log),
  );
  return (battle.log as Array<{ kind: string }>).map((row) => row.kind);
};

/** The space each group stands on in the host's last checkpoint. */
export const savedGroupSpaces = (databasePath: string): string[] => {
  const play = saved(
    databasePath,
    "groups",
    (row) => Array.isArray(row.groups) && row.groups.every((group) => "spaceId" in Object(group)),
  );
  return (play.groups as Array<{ spaceId: string }>).map((group) => group.spaceId);
};
