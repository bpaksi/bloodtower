// The commands a beat's Tower clips stand for, and when (#1325). Pure: the game's host and
// ArtDesign both send this list, so a beat sounds the same in both. Nothing here sends anything.
import type { BeatLookup } from "./endings.ts";
import { type ClipOf, clipsOn, type Timeline } from "./timeline.ts";
import { type TowerPiece, towerPieceOf } from "./tower-piece.ts";

export type TowerCommand = {
  readonly capabilityId: "sound.play-stateful" | "lighting.set" | "lighting.sequence";
  readonly params: Readonly<Record<string, unknown>>;
};
export type TowerLights = NonNullable<Extract<TowerPiece, { kind: "lights" }>["lights"]>;

export type TowerStep = {
  readonly atMs: number;
  readonly clip: string;
} & (
  | { readonly do: "send"; readonly command: TowerCommand }
  /** The clip is over, so the lights it changed go back to what they were. */
  | { readonly do: "restore" }
);

export type TowerSkip = {
  readonly clip: string;
  /** `drums` have no place in the game yet (#1341). `unknown` stands for nothing the Tower does. */
  readonly why: "drums" | "unknown";
  readonly ref: string;
};

export type TowerPlan = {
  readonly steps: readonly TowerStep[];
  readonly skipped: readonly TowerSkip[];
};

const commandOf = (
  piece: Exclude<TowerPiece, { kind: "drums" }>,
  volume: number,
): TowerCommand | undefined => {
  if (piece.kind === "sound") {
    return {
      capabilityId: "sound.play-stateful",
      params: { soundIndex: piece.sound, volume },
    };
  }
  if (piece.lights !== undefined)
    return { capabilityId: "lighting.set", params: { ...piece.lights } };
  return piece.sequence === undefined
    ? undefined
    : { capabilityId: "lighting.sequence", params: { sequence: piece.sequence } };
};

/** Is it a clip that lights the Tower, and so has to put the lights back? */
const lights = (command: TowerCommand): boolean => command.capabilityId !== "sound.play-stateful";

/**
 * Everything one timeline sends, in order. `lookup` gives each ref the asset it plays, its pools
 * drawn. `delayMs` holds every step back, for a TV that shows its picture late.
 */
export function towerPlan(
  timeline: Timeline,
  lookup: BeatLookup,
  { volume, delayMs = 0 }: { readonly volume: number; readonly delayMs?: number | undefined },
): TowerPlan {
  const steps: TowerStep[] = [];
  const skipped: TowerSkip[] = [];
  const sent: { clip: ClipOf<"tower">; command: TowerCommand }[] = [];
  for (const clip of clipsOn(timeline, "tower")) {
    const asset = lookup(clip.ref);
    const piece =
      asset?.type === "atomic" && asset.kind === "tower_cue" ? towerPieceOf(asset) : undefined;
    if (piece?.kind === "drums") {
      skipped.push({ clip: clip.id, why: "drums", ref: clip.ref });
      continue;
    }
    const command = piece && commandOf(piece, volume);
    if (command === undefined) {
      skipped.push({ clip: clip.id, why: "unknown", ref: clip.ref });
      continue;
    }
    sent.push({ clip, command });
    steps.push({ atMs: clip.startMs + delayMs, clip: clip.id, do: "send", command });
  }
  const lit = sent.filter(({ command }) => lights(command));
  for (const [index, { clip }] of lit.entries()) {
    const end = clip.startMs + clip.durationMs;
    const next = lit[index + 1]?.clip;
    // The next lights put these back themselves, in the same command where they can.
    if (next !== undefined && next.startMs <= end) continue;
    steps.push({ atMs: end + delayMs, clip: clip.id, do: "restore" });
  }
  // At one moment, lights go back before anything new is lit.
  const order = (step: TowerStep) => (step.do === "restore" ? 0 : 1);
  return { steps: steps.sort((a, b) => a.atMs - b.atMs || order(a) - order(b)), skipped };
}
