import type { Tuning } from "@dark-tower/pack-core";
import { createRng, type Rng } from "@dark-tower/rng";
import type { TrapKind } from "../../rules/trap/index.ts";

/*
 * A tomb's floor plan, built whole from one seed on the group's first entry (MEC-026 .2, DEC-602,
 * DEC-011): the rooms on a 4×4 grid, what each holds, which trap a trap room has (QD-02), what each
 * door sounds like (DEC-586, DEC-618) and where the Exit is. Nothing is drawn again on a later visit.
 *
 * The rooms are a tree: each is entered by one door, so left, ahead and right are fixed (DEC-584),
 * and a room's depth is its shortest path from the entrance.
 */

export type TombTuning = Tuning["tomb"];

/** DEC-603. The base tuning has no Long yet; Standard is the length when none is set. */
export type TombLength = "short" | "standard";

export const DIRECTIONS = ["left", "ahead", "right"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** What a listen can say: the room's kind only (DEC-586). The guardian sounds like a battle. */
export type TombHint = "nothing" | "battle" | "trap";

export type TombRoomKind = TombHint | "guardian";

/** A door leads to a room, by id, or to the Exit. */
export type Door = number | "exit";

export type Cell = { x: number; y: number };

export type TombRoom = Cell & {
  /** 0 is the entrance. */
  id: number;
  doors: Partial<Record<Direction, Door>>;
  kind: TombRoomKind;
  /** A trap room's trap, dealt at the build. */
  trap: TrapKind | null;
  /** What a listen down the door into this room says. */
  hint: TombHint;
};

export type TombLayout = {
  rooms: TombRoom[];
  /** The Exit's cell: not a room, and it holds nothing. */
  exit: Cell;
};

const GRID = 4;
const GUARDIAN_DEPTH = { min: 2, max: 5 };
const ATTEMPTS = 1_000;
const HINTS: readonly TombHint[] = ["nothing", "battle", "trap"];
const TRAPS: readonly TrapKind[] = ["pit", "falling-rocks"];

/** North, east, south, west: left is one step back round this list, right one step on. */
const STEPS: readonly Cell[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

const TURN: Record<Direction, number> = { left: 3, ahead: 0, right: 1 };

type Node = Cell & {
  /** Index into STEPS: the way the group faces on coming in. */
  heading: number;
  depth: number;
  doors: Partial<Record<Direction, Door>>;
};

type Opening = Cell & { from: number; direction: Direction; heading: number };

const inGrid = ({ x, y }: Cell): boolean => x >= 0 && x < GRID && y >= 0 && y < GRID;

const openings = (nodes: readonly Node[], from: (node: Node, id: number) => boolean): Opening[] => {
  const taken = new Set(nodes.map((n) => `${n.x},${n.y}`));
  return nodes.flatMap((node, id) => {
    if (!from(node, id)) return [];
    return DIRECTIONS.flatMap((direction) => {
      if (node.doors[direction] !== undefined) return [];
      const heading = (node.heading + TURN[direction]) % STEPS.length;
      const step = STEPS[heading] as Cell;
      const cell = { x: node.x + step.x, y: node.y + step.y };
      if (!inGrid(cell) || taken.has(`${cell.x},${cell.y}`)) return [];
      return [{ ...cell, from: id, direction, heading }];
    });
  });
};

/** An edge cell, facing into the tomb. */
const entranceNode = (rng: Rng): Node => {
  const ways: { cell: Cell; heading: number }[] = [];
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      STEPS.forEach((step, heading) => {
        const behind = { x: x - step.x, y: y - step.y };
        if (!inGrid(behind)) ways.push({ cell: { x, y }, heading });
      });
    }
  }
  const { cell, heading } = rng.pick(ways);
  return { ...cell, heading, depth: 0, doors: {} };
};

const attach = (nodes: Node[], opening: Opening): void => {
  const parent = nodes[opening.from] as Node;
  parent.doors[opening.direction] = nodes.length;
  nodes.push({
    x: opening.x,
    y: opening.y,
    heading: opening.heading,
    depth: parent.depth + 1,
    doors: {},
  });
};

/** `total` rooms, the guardian's last, and the Exit; null when this try boxed itself in. */
const shape = (rng: Rng, total: number): { nodes: Node[]; exit: Cell } | null => {
  const nodes = [entranceNode(rng)];
  while (nodes.length < total - 1) {
    const open = openings(nodes, () => true);
    if (open.length === 0) return null;
    attach(nodes, rng.pick(open));
  }
  const lairs = openings(
    nodes,
    (node) => node.depth + 1 >= GUARDIAN_DEPTH.min && node.depth + 1 <= GUARDIAN_DEPTH.max,
  );
  if (lairs.length === 0) return null;
  attach(nodes, rng.pick(lairs));
  const ways = openings(nodes, (_, id) => id !== 0 && id !== nodes.length - 1);
  if (ways.length === 0) return null;
  const way = rng.pick(ways);
  (nodes[way.from] as Node).doors[way.direction] = "exit";
  return { nodes, exit: { x: way.x, y: way.y } };
};

/**
 * DEC-604: the cards for `count` rooms. Whole shares first, then the leftovers drawn so that each
 * kind's chance of one is its remainder (the rates hold exactly over many tombs); then at least
 * the tuned number of battles and traps.
 */
const dealCards = (rng: Rng, count: number, deal: TombTuning["deal"]): TombHint[] => {
  const shares = HINTS.map((kind) => (count * deal[kind]) / 100);
  const counts = shares.map(Math.floor);
  const left = count - counts.reduce((sum, n) => sum + n, 0);
  const start = rng.next();
  let reached = 0;
  let drawn = 0;
  shares.forEach((share, i) => {
    reached += share - (counts[i] as number);
    if (drawn < left && start + drawn < reached + 1e-9) {
      counts[i] = (counts[i] as number) + 1;
      drawn += 1;
    }
  });
  const least = [1, deal.at_least_battle, deal.at_least_trap];
  least.forEach((minimum, i) => {
    while ((counts[i] as number) < minimum) {
      const spare = counts.findIndex((n, j) => j !== i && n > (least[j] as number));
      if (spare < 0) throw new Error(`A tomb of ${count + 1} rooms is too small for its deal.`);
      counts[spare] = (counts[spare] as number) - 1;
      counts[i] = (counts[i] as number) + 1;
    }
  });
  return HINTS.flatMap((kind, i) => Array<TombHint>(counts[i] as number).fill(kind));
};

export const buildTomb = (input: {
  seed: string;
  tuning: TombTuning;
  length?: TombLength;
}): TombLayout => {
  const { tuning } = input;
  const rng = createRng(input.seed);
  const range = tuning.rooms[input.length ?? "standard"];
  const total = rng.int(range.min, range.max) + (tuning.rooms.guardian_included ? 0 : 1);

  let built: ReturnType<typeof shape> = null;
  for (let attempt = 0; built === null && attempt < ATTEMPTS; attempt += 1) {
    built = shape(rng, total);
  }
  if (!built) throw new Error(`No floor plan for a tomb of ${total} rooms (seed ${input.seed}).`);

  // The entrance takes one of the nothing cards: the group starts there.
  const cards = dealCards(rng, total - 1, tuning.deal);
  cards.splice(cards.indexOf("nothing"), 1);
  const deck = rng.shuffle(cards);
  const wrong = tuning.listen_wrong.n / tuning.listen_wrong.d;

  const rooms = built.nodes.map((node, id): TombRoom => {
    const kind: TombRoomKind =
      id === 0 ? "nothing" : id === total - 1 ? "guardian" : (deck[id - 1] as TombHint);
    const truth: TombHint = kind === "guardian" ? "battle" : kind;
    const hint = id !== 0 && rng.chance(wrong) ? rng.pick(HINTS.filter((h) => h !== truth)) : truth;
    const trap = kind === "trap" ? rng.pick(TRAPS) : null;
    return { id, x: node.x, y: node.y, doors: node.doors, kind, trap, hint };
  });
  return { rooms, exit: built.exit };
};

/** Doors from the entrance to a room by the shortest path; -1 when no path reaches it. */
export const shortestDepth = (tomb: TombLayout, roomId: number): number => {
  let frontier = [0];
  const seen = new Set(frontier);
  for (let depth = 0; frontier.length > 0; depth += 1) {
    if (frontier.includes(roomId)) return depth;
    frontier = frontier
      .flatMap((id) => Object.values(tomb.rooms[id]?.doors ?? {}))
      .filter((door): door is number => typeof door === "number" && !seen.has(door));
    for (const id of frontier) seen.add(id);
  }
  return -1;
};

/**
 * The last fork on the path from the entrance to `at` that still has another open branch
 * (an unfound room, an uncleared room, or an unfound Exit), falling back to the nearest ancestor
 * with at least two doors when every branch is exhausted. Null when `at` is not a non-guardian
 * dead end or has no fork above it (Bob, 2026-12-27, #1405 Q1 / 1a).
 */
export const lastFork = (
  layout: TombLayout,
  at: number,
  state: { found: readonly number[]; cleared: readonly number[]; exitFound: boolean },
): number | null => {
  const current = layout.rooms[at];
  if (!current || current.kind === "guardian" || Object.keys(current.doors).length > 0) {
    return null;
  }
  const parent = new Map<number, number>();
  const queue = [0];
  for (const id of queue) {
    const room = layout.rooms[id];
    if (!room) continue;
    for (const door of Object.values(room.doors)) {
      if (typeof door !== "number" || door === 0 || parent.has(door)) continue;
      parent.set(door, id);
      queue.push(door);
    }
  }
  if (at !== 0 && !parent.has(at)) return null;

  const hasOpenBranch = (door: Door, seen: Set<number>): boolean => {
    if (door === "exit") return !state.exitFound;
    if (seen.has(door)) return false;
    seen.add(door);
    if (!state.found.includes(door) || !state.cleared.includes(door)) return true;
    const room = layout.rooms[door];
    if (!room) return false;
    return Object.values(room.doors).some((child) => hasOpenBranch(child, seen));
  };

  let fallback: number | null = null;
  let child = at;
  let cursor = parent.get(child);
  while (cursor !== undefined) {
    const fork = cursor;
    const room = layout.rooms[fork];
    if (room) {
      const others = Object.values(room.doors).filter((door) => door !== child);
      if (others.length > 0) {
        if (fallback === null) fallback = fork;
        if (others.some((door) => hasOpenBranch(door, new Set([fork])))) return fork;
      }
    }
    child = fork;
    cursor = parent.get(child);
  }
  return fallback;
};
