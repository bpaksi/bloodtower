import { FORTRESS_GATE } from "@dark-tower/pack-core";
import type { FortressConfig } from "./record.ts";

/* The fortress's graph (MEC-029): which positions join, which are reachable, and where to draw them. */

type Position = FortressConfig["positions"][number];

const joins = (positions: Position[], a: string, b: string): boolean =>
  positions.some((p) => (p.id === a && p.joins.includes(b)) || (p.id === b && p.joins.includes(a)));

export type FortressPath = { from: string; to: string; shut: boolean };

/** Every wall and path once, with the ones a standing Gatehouse keeps shut. */
export const fortressPaths = (
  config: FortressConfig,
  fallen: ReadonlySet<string>,
): FortressPath[] => {
  const { positions } = config;
  const places = [FORTRESS_GATE, ...positions.map((p) => p.id)];
  const shut = positions.flatMap((p) => (p.shuts && !fallen.has(p.id) ? [p.shuts] : []));
  return places.flatMap((from, at) =>
    places.slice(at + 1).flatMap((to) =>
      joins(positions, from, to)
        ? [
            {
              from,
              to,
              shut: shut.some(
                (s) => (s.from === from && s.to === to) || (s.from === to && s.to === from),
              ),
            },
          ]
        : [],
    ),
  );
};

/** The standing outer positions an assault can reach: joined to the gate or to a fallen one. */
export const reachableOuter = (config: FortressConfig, fallen: ReadonlySet<string>): string[] => {
  const paths = fortressPaths(config, fallen).filter((path) => !path.shut);
  const held = (id: string): boolean => id === FORTRESS_GATE || fallen.has(id);
  return config.positions
    .filter((p) => p.role !== "keep" && !fallen.has(p.id))
    .filter((p) =>
      paths.some(
        (path) => (path.from === p.id && held(path.to)) || (path.to === p.id && held(path.from)),
      ),
    )
    .map((p) => p.id);
};

export type FortressLayout = {
  columns: number;
  rows: number;
  /** Column and row of the gate and each position, from 0. */
  spots: Record<string, { column: number; row: number }>;
};

/** The gate on the left, each position as many columns on as it is joins away, the Keep last. */
export const fortressLayout = (config: FortressConfig): FortressLayout => {
  const paths = fortressPaths(config, new Set());
  const depth: Record<string, number> = { [FORTRESS_GATE]: 0 };
  const queue = [FORTRESS_GATE];
  for (const at of queue) {
    for (const path of paths) {
      const next = path.from === at ? path.to : path.to === at ? path.from : null;
      if (next === null || depth[next] !== undefined) continue;
      depth[next] = depth[at]! + 1;
      queue.push(next);
    }
  }
  const keep = config.positions.find((p) => p.role === "keep")!.id;
  const last = Math.max(...Object.values(depth));
  // The Keep stands alone at the far end, past every other position.
  const others = config.positions.filter((p) => p.id !== keep);
  const alone = others.every((p) => depth[p.id]! < depth[keep]!);
  depth[keep] = alone ? depth[keep]! : last + 1;
  const places = [FORTRESS_GATE, ...config.positions.map((p) => p.id)];
  const columns = Math.max(...places.map((id) => depth[id]!)) + 1;
  const rows = Math.max(
    ...Array.from({ length: columns }, (_, c) => places.filter((id) => depth[id] === c).length),
  );
  const spots: FortressLayout["spots"] = {};
  for (let column = 0; column < columns; column += 1) {
    const here = places.filter((id) => depth[id] === column);
    here.forEach((id, i) => {
      spots[id] = { column, row: i + Math.floor((rows - here.length) / 2) };
    });
  }
  return { columns, rows, spots };
};
