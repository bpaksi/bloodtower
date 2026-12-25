// The Tower on the beat desk (#1340): its 24 lights by name, what shows at a moment of the beat, and what
// a cue is called. Pure. The names are the ones `packages/tower` reads the real lights by.
import {
  TOWER_BASE_LEVELS,
  TOWER_CORNERS,
  TOWER_LEVELS,
  type TOWER_LIGHT_STYLES,
  type TOWER_SEQUENCES,
  TOWER_SIDES,
  type TowerCommand,
  type TowerLights,
  type TowerPiece,
  towerPieceOf,
  towerPlan,
} from "@dark-tower/pack-core";
import { type Assets, type BeatTimeline, TOWER_CLIP_MS, towerPieceIn } from "./beat-timeline.ts";

export type LightStyle = (typeof TOWER_LIGHT_STYLES)[number];
export type Sequence = (typeof TOWER_SEQUENCES)[number];
/** `doorway/top/north`, `ledge/northeast` or `base/bottom/west`. */
export type LightName = string;
export type Lit = ReadonlyMap<LightName, LightStyle>;

/** The rows of the unrolled Tower, from the top. A ledge light stands between two sides. */
export const LIGHT_ROWS: readonly { id: string; name: string; lights: readonly LightName[] }[] = [
  ...TOWER_LEVELS.map((level) => ({
    id: `doorway/${level}`,
    name: `${level[0]?.toUpperCase()}${level.slice(1)} doorways`,
    lights: TOWER_SIDES.map((side) => `doorway/${level}/${side}`),
  })),
  { id: "ledge", name: "Ledge", lights: TOWER_CORNERS.map((corner) => `ledge/${corner}`) },
  ...TOWER_BASE_LEVELS.map((level) => ({
    id: `base/${level}`,
    name: `Base, ${level}`,
    lights: TOWER_SIDES.map((side) => `base/${level}/${side}`),
  })),
];
export const LIGHTS: readonly LightName[] = LIGHT_ROWS.flatMap((row) => row.lights);
/** The lights of one side. A corner belongs to neither of its sides. */
export const lightsOfSide = (side: string): LightName[] =>
  LIGHTS.filter((name) => name.endsWith(`/${side}`));

export const STYLE_NAMES: Record<LightStyle, string> = {
  on: "On",
  breathe: "Breathe",
  breatheFast: "Breathe fast",
  breathe50percent: "Breathe, half as bright",
  flicker: "Flicker",
  off: "Put out",
};
/** In the order an author looks for them. */
export const STYLES = Object.keys(STYLE_NAMES) as LightStyle[];

/** `angryStrobe01` as "Angry strobe 1". */
export const sequenceName = (id: string): string => {
  const words = id
    .replace(/([A-Z]|\d+)/g, " $1")
    .toLowerCase()
    .replace(/ 0/g, " ")
    .trim();
  return `${words[0]?.toUpperCase()}${words.slice(1)}`;
};

export const litBy = (lights: TowerLights): Lit =>
  new Map<LightName, LightStyle>([
    ...(lights.doorway ?? []).map(
      ({ level, position, style }) => [`doorway/${level}/${position}`, style] as const,
    ),
    ...(lights.ledge ?? []).map(({ position, style }) => [`ledge/${position}`, style] as const),
    ...(lights.base ?? []).map(
      ({ position, style }) => [`base/${position.level}/${position.side}`, style] as const,
    ),
  ]);

/** The lights of a cue, in the Tower's own order, without the groups that name none. */
export function lightsFrom(lit: Lit): TowerLights {
  const of = <T extends object>(all: (T & { style: LightStyle | undefined })[]) =>
    all.filter((light): light is T & { style: LightStyle } => light.style !== undefined);
  const doorway = of(
    TOWER_LEVELS.flatMap((level) =>
      TOWER_SIDES.map((position) => ({
        position,
        level,
        style: lit.get(`doorway/${level}/${position}`),
      })),
    ),
  );
  const ledge = of(
    TOWER_CORNERS.map((position) => ({ position, style: lit.get(`ledge/${position}`) })),
  );
  const base = of(
    TOWER_BASE_LEVELS.flatMap((level) =>
      TOWER_SIDES.map((side) => ({
        position: { side, level },
        style: lit.get(`base/${level}/${side}`),
      })),
    ),
  );
  return {
    ...(doorway.length > 0 ? { doorway } : {}),
    ...(ledge.length > 0 ? { ledge } : {}),
    ...(base.length > 0 ? { base } : {}),
  };
}

/** A light by its words: "Top doorway, north". */
export function lightName(name: LightName): string {
  const [group = "", a = "", b] = name.split("/");
  const first = `${a[0]?.toUpperCase()}${a.slice(1)}`;
  return group === "ledge"
    ? `Ledge, ${a}`
    : group === "base"
      ? `Base ${a}, ${b}`
      : `${first} doorway, ${b}`;
}

/** What the beat lights on the Tower at a moment: named lights, or one of its own patterns. */
export type Showing = { lights: Lit } | { sequence: Sequence } | null;

export const showingOf = (piece: TowerPiece | undefined): Showing =>
  piece?.kind !== "lights"
    ? null
    : piece.lights !== undefined
      ? { lights: litBy(piece.lights) }
      : piece.sequence === undefined
        ? null
        : { sequence: piece.sequence };

/** The lights at `ms`. Each clip's lights go back at its end, and a newer one takes over. */
export function lightsAt(timeline: BeatTimeline, assets: Assets, ms: number): Showing {
  const on = timeline.clips
    .flatMap((clip) => {
      if (clip.track !== "tower" || clip.startMs > ms || clip.startMs + clip.durationMs <= ms)
        return [];
      const piece = towerPieceIn(clip.ref, assets);
      return piece?.kind === "lights" ? [{ at: clip.startMs, piece }] : [];
    })
    .sort((a, b) => a.at - b.at)
    .at(-1);
  return showingOf(on?.piece);
}

/** What a cue is called when nothing else names it. A sound's own name is on its card. */
export function cueName(piece: TowerPiece): string {
  if (piece.kind === "sound") return `Tower sound ${piece.sound}`;
  if (piece.kind === "drums") return "Drums turn";
  if (piece.sequence !== undefined) return sequenceName(piece.sequence);
  const lit = [...litBy(piece.lights ?? {})];
  const styles = new Set(lit.map(([, style]) => style));
  const [style] = styles;
  const what = lit.every(([name]) => name.startsWith("doorway/"))
    ? "doorway"
    : lit.every(([name]) => name.startsWith("ledge/"))
      ? "ledge light"
      : lit.every(([name]) => name.startsWith("base/"))
        ? "base light"
        : "light";
  const many = `${lit.length} ${what}${lit.length === 1 ? "" : "s"}`;
  return styles.size === 1 && style ? `${many}. ${STYLE_NAMES[style]}` : many;
}

/** The one command a beat would send for this piece. */
export function commandOf(piece: TowerPiece, volume: number): TowerCommand | undefined {
  const cue = { type: "atomic", kind: "tower_cue", tower: piece } as const;
  const { steps } = towerPlan(
    {
      type: "timeline",
      durationMs: TOWER_CLIP_MS,
      clips: [
        { id: "try", track: "tower", ref: "tower.try", startMs: 0, durationMs: TOWER_CLIP_MS },
      ],
    },
    () => cue as never,
    { volume },
  );
  const [first] = steps;
  return first?.do === "send" ? first.command : undefined;
}

export { towerPieceOf };
