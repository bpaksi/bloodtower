// The composite & chain editor's multi-lane timeline and its step edits. Pure.
import type { SourceAsset } from "@dark-tower/pack-core";

export const LANES = ["visuals", "voice", "sfx", "beds", "tower", "transitions"] as const;
export type Lane = (typeof LANES)[number];

export const LANE_LABELS: Record<Lane, string> = {
  visuals: "Visuals",
  voice: "Voice",
  sfx: "SFX",
  beds: "Ambient / music",
  tower: "Tower cues",
  transitions: "Transitions",
};

/** A step with no `durationMs` is drawn this wide. The player times it by its media instead. */
export const DEFAULT_STEP_MS = 2000;

export type Clip = {
  lane: Lane;
  label: string;
  /** The asset the clip plays; absent for a transition. */
  ref?: string | undefined;
  startMs: number;
  durationMs: number;
  /** The chain step it belongs to. */
  step?: number | undefined;
  /** The ref is not an asset of the pack. */
  missing?: boolean | undefined;
  /** The step gave no duration, so the width is `DEFAULT_STEP_MS`. */
  estimated?: boolean | undefined;
};

export type Timeline = { clips: Clip[]; totalMs: number };

type Assets = Readonly<Record<string, SourceAsset>>;

const lookup = (assets: Assets, ref: string): SourceAsset | undefined =>
  Object.hasOwn(assets, ref) ? assets[ref] : undefined;

function laneOfKind(kind: string): Lane {
  switch (kind) {
    case "voice":
      return "voice";
    case "sfx":
      return "sfx";
    case "ambient":
    case "music":
      return "beds";
    case "tower_cue":
      return "tower";
    default:
      return "visuals";
  }
}

/** The clips one ref adds at a step. */
function clipsOf(assets: Assets, ref: string, at: Omit<Clip, "lane" | "label" | "ref">): Clip[] {
  const asset = lookup(assets, ref);
  if (asset === undefined)
    return [{ ...at, lane: "visuals", label: `${ref} (missing)`, ref, missing: true }];
  switch (asset.type) {
    case "atomic":
      return [{ ...at, lane: laneOfKind(asset.kind), label: `${ref} · ${asset.kind}`, ref }];
    case "pool": {
      const first = asset.refs[0] === undefined ? undefined : lookup(assets, asset.refs[0]);
      const lane = first?.type === "atomic" ? laneOfKind(first.kind) : "visuals";
      return [{ ...at, lane, label: `${ref} · pool (${asset.refs.length})`, ref }];
    }
    case "chain":
      return [{ ...at, lane: "visuals", label: `${ref} · chain (${asset.steps.length})`, ref }];
    case "timeline":
      return [{ ...at, lane: "visuals", label: `${ref} · timeline`, ref }];
    case "composite": {
      const { backdrop, speaker, voice, sfx, tower_cue } = asset.layers;
      const out: Clip[] = [];
      const layer = (lane: Lane, id: string) => {
        const target = lookup(assets, id);
        out.push({ ...at, lane, label: id, ref: id, missing: target === undefined || undefined });
      };
      if (backdrop !== undefined) layer("visuals", backdrop);
      if (speaker !== undefined) {
        out.push({
          ...at,
          lane: "visuals",
          label: `${speaker.character}${speaker.mood ? ` (${speaker.mood})` : ""}`,
        });
      }
      if (voice !== undefined) layer("voice", voice);
      if (sfx !== undefined) layer("sfx", sfx);
      if (tower_cue !== undefined) layer("tower", tower_cue);
      return out;
    }
  }
}

/** Lay a composite or chain out on the lanes. Other assets get one clip. */
export function timelineOf(asset: SourceAsset, assets: Assets, id = "this"): Timeline {
  if (asset.type !== "chain") {
    const at = { startMs: 0, durationMs: DEFAULT_STEP_MS, estimated: true };
    return { clips: clipsOf({ ...assets, [id]: asset }, id, at), totalMs: DEFAULT_STEP_MS };
  }
  const clips: Clip[] = [];
  let t = 0;
  asset.steps.forEach((step, index) => {
    const estimated = step.durationMs === undefined;
    const durationMs = step.durationMs ?? DEFAULT_STEP_MS;
    const at = { startMs: t, durationMs, step: index, estimated };
    clips.push({ ...at, lane: "transitions", label: step.transition ?? "cut" });
    clips.push(...clipsOf(assets, step.ref, at));
    t += durationMs;
  });
  const totalMs = Math.max(t, 1);
  for (const bed of [asset.ambient, asset.music]) {
    if (bed === undefined) continue;
    clips.push({
      lane: "beds",
      label: `${bed} · bed`,
      ref: bed,
      startMs: 0,
      durationMs: totalMs,
      missing: lookup(assets, bed) === undefined || undefined,
    });
  }
  return { clips, totalMs };
}

type Chain = Extract<SourceAsset, { type: "chain" }>;
type Step = Chain["steps"][number];

export function addStep(chain: Chain, ref: string): Chain {
  return { ...chain, steps: [...chain.steps, { ref, transition: "cut" }] };
}

export function removeStep(chain: Chain, index: number): Chain {
  if (chain.steps.length <= 1) throw new Error("a chain needs at least one step.");
  return { ...chain, steps: chain.steps.filter((_, i) => i !== index) };
}

export function moveStep(chain: Chain, index: number, by: -1 | 1): Chain {
  const to = index + by;
  if (to < 0 || to >= chain.steps.length) return chain;
  const steps = [...chain.steps];
  const [moved] = steps.splice(index, 1);
  if (moved !== undefined) steps.splice(to, 0, moved);
  return { ...chain, steps };
}

export function setStep(chain: Chain, index: number, patch: Partial<Step>): Chain {
  return {
    ...chain,
    steps: chain.steps.map((step, i) => {
      if (i !== index) return step;
      const next = { ...step, ...patch };
      if (patch.durationMs === undefined && "durationMs" in patch) delete next.durationMs;
      return next;
    }),
  };
}

/** Move an item of a list (pool refs, variants) up or down. */
export function moveItem<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return [...list];
  const out = [...list];
  const [moved] = out.splice(index, 1);
  if (moved !== undefined) out.splice(to, 0, moved);
  return out;
}
