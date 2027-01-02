import type { SetupManifest } from "@dark-tower/pack-core";
import { citadelForKingdom, type KingdomId } from "../chapter/board.ts";
import { seatAtCitadels } from "../chapter/playState.ts";
import { GAME_LIST_STEP_ID, partySize } from "../game/setupFlow.ts";
import { kingdomSide } from "./facing.ts";
import { PROVING_GROUNDS_BOARD } from "./playContent.ts";
import type { ShellState } from "./state.ts";

/*
 * DEC-1010: the table is set out from three numbered lists, whole, on the TV. The Board list is once
 * an evening, the Tower's only when it is chosen, and this game's once a game. The engine words them
 * from the pack's counts and places, so the TV and the iPads never disagree (#1168).
 */

/** `done` is behind the table, `now` is what it is on, `next` waits. */
/** `box` names what stays in the box one by one, so the TV can list it apart (#1527). */
export type SetupRow = { text: string; state: "done" | "now" | "next"; box?: string[] };
export type SetupList = { id: "board" | "tower" | "game"; title: string; rows: SetupRow[] };

export const BOARD_LIST_ROWS = [
  "Lay out the 4 kingdoms around the middle.",
  "Put the 16 buildings on their spaces.",
] as const;

const NO_TOWER_ROW = "The Tower and its seals can stay in the box.";

const now = (text: string): SetupRow => ({ text, state: "now" });

const boardSpace = (spaceId: string): string => {
  const space = PROVING_GROUNDS_BOARD.spaceById.get(spaceId);
  return space ? `${space.name} (${kingdomSide(space.kingdom as KingdomId)})` : spaceId;
};

export const listed = (parts: readonly string[]): string =>
  parts.length < 2
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

/** Names in a box end in ", and": some of them are lists themselves (#1310). */
const inBox = (parts: readonly string[]): string =>
  parts.length < 3 ? listed(parts) : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;

const quantity = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The Tower's list: each row is ticked as the Tower answers, and nothing is sent by the list. */
const towerRows = (state: ShellState): SetupRow[] => {
  const at = { use: 1, connecting: 1, calibrate: 2, calibrating: 2, ready: 4 }[
    state.enter?.step as string
  ];
  // Lighting one side is the last row, in whichever of its steps the question is.
  const current = at ?? 3;
  const texts = [
    // A saved game's broken seals stay out; the piece check says which.
    state.enterThen === "continue"
      ? "Stand the Tower in the middle."
      : "Stand the Tower in the middle and fit all 12 seals.",
    "Connect the Tower.",
    "Calibrate the Tower. Drop no skulls while it turns.",
    "Light one side, then tap the kingdom it faces.",
  ];
  return texts.map((text, index) => ({
    text,
    state:
      index < current && !(index === 0 && state.enter?.step === "use")
        ? "done"
        : index === current || (index === 0 && state.enter?.step === "use")
          ? "now"
          : "next",
  }));
};

const markerRow = ({ placed, held }: SetupManifest["markers"]): string => {
  const down = placed.map(
    (row, index) =>
      `${index === 0 ? quantity(row.count, "quest marker") : row.count} on ${boardSpace(row.space)}`,
  );
  const keep = held > 0 ? `Keep ${quantity(held, "quest marker")} beside the Board.` : "";
  return [down.length > 0 ? `Put ${listed(down)}.` : "", keep].filter(Boolean).join(" ");
};

/** "Stand the party together on Egan's End (North).", or each hero on their own start space. */
const heroRow = (state: ShellState): string => {
  const story = state.stories.find((entry) => entry.card.id === state.boundStoryId);
  const start = story?.play?.start ?? state.playContent?.start;
  const seated = (story?.heroes ?? [])
    .filter((hero) => state.holdings[hero.id] != null)
    .slice(0, partySize(state));
  if (!start) return "Stand each hero on their start space.";
  const nameOf = (id: string) => seated.find((hero) => hero.id === id)?.name ?? id;
  if (start.mode === "all-same") {
    return `Stand the party together on ${boardSpace(start.space)}.`;
  }
  const places = seatAtCitadels(
    start.assignments,
    seated.map((hero) => hero.id),
  ).map(
    (row) =>
      `${nameOf(row.hero)} on ${boardSpace(citadelForKingdom(PROVING_GROUNDS_BOARD, row.kingdom).id)}`,
  );
  return `Stand ${listed(places)}.`;
};

const gameRows = (state: ShellState, setup: SetupManifest): SetupRow[] => {
  const tower = state.towerLinked && !state.towerWithout;
  const { in_play: inPlay, spare } = setup.skulls;
  const boxRow = setup.box.length > 0 ? `Leave in the box: ${inBox(setup.box)}.` : "";
  const rows = [
    // What an earlier game tonight left on the Board and in the Tower.
    state.games.length > 0
      ? `Clear the last game: stand fallen buildings back up${tower ? " and refit the seals that came out" : ""}.`
      : "",
    heroRow(state),
    markerRow(setup.markers),
    `Count ${quantity(inPlay, "skull")} beside the ${tower ? "Tower" : "Board"}.${spare > 0 ? ` Put ${spare} back in the box.` : ""}`,
    "Keep the foe tokens beside the Board.",
    ...(setup.extras ?? []),
    boxRow,
    tower ? "" : NO_TOWER_ROW,
  ];
  return rows
    .filter((text) => text !== "")
    .map((text) => {
      if (text === boxRow) return { ...now(text), box: [...setup.box] };
      return text === NO_TOWER_ROW ? { ...now(text), box: ["The Tower and its seals"] } : now(text);
    });
};

/** The list the table is on, or null between lists and for a pack with the older setup steps. */
export const buildSetupList = (state: ShellState): SetupList | null => {
  if (state.screen === "base-board") {
    return { id: "board", title: "The Board", rows: BOARD_LIST_ROWS.map(now) };
  }
  if (state.screen === "tower-wake" && state.enter?.list) {
    return { id: "tower", title: "The Tower", rows: towerRows(state) };
  }
  if (state.screen === "setup" && state.setupSteps[state.setupAt]?.id === GAME_LIST_STEP_ID) {
    const story = state.stories.find((entry) => entry.card.id === state.boundStoryId);
    if (!story?.setupManifest) return null;
    return { id: "game", title: "This game", rows: gameRows(state, story.setupManifest) };
  }
  return null;
};
