// One beat in story order: what it says, plays and still needs (#1315). Reads only.
import { type RuntimeAsset, refsOf, type SourceAsset, speakersOf } from "../../assets.ts";
import { beatStyle, type StyleLevel } from "../../beats/index.ts";
import {
  type ClipOf,
  clipWindow,
  type Ending,
  type Timeline,
  type TimelineClip,
} from "../../timeline.ts";
import { type TowerPiece, towerPieceOf } from "../../tower-piece.ts";
import { findNeeds, type Need } from "../needs.ts";
import { isMediaKind, STUDIO_CODE, StudioError, type StudioPack } from "../pack.ts";

export interface BeatPiece {
  id: string;
  /** The atomic kind, or the type of anything else. `missing` when the pack has no such asset. */
  kind: string;
  /** Unset for a piece that has no review state of its own. */
  status?: "draft" | "final" | undefined;
  file?: string | undefined;
  /** The images of a stack. */
  images?: number | undefined;
  text?: string | undefined;
}

export interface BeatClip {
  id: string;
  track: string;
  row?: number | undefined;
  startMs?: number | undefined;
  endMs?: number | undefined;
  /** What it does, in words, when its pieces do not say it. */
  what?: string | undefined;
  /** An effect's own settings, as the beat has them. */
  effect?: Omit<ClipOf<"visual">, "id" | "track" | "row" | "startMs" | "durationMs"> | undefined;
  pieces: BeatPiece[];
}

export interface BeatPart {
  asset: string;
  type: string;
  durationMs?: number | undefined;
  ending?: Ending | undefined;
  clips: BeatClip[];
}

export interface BeatReport {
  /** The binding's id, or the asset's own for a beat no binding plays. */
  id: string;
  beat?: string | undefined;
  scope?: Record<string, unknown> | undefined;
  context?: string | undefined;
  style?: { text: string; from: StyleLevel } | undefined;
  notes?: string | undefined;
  parts: BeatPart[];
  needs: Need[];
}

const assetOf = (pack: StudioPack, id: string): SourceAsset | undefined =>
  Object.hasOwn(pack.merged.assets, id) ? pack.merged.assets[id] : undefined;

const bindingsOf = (pack: StudioPack) => [...pack.merged.beats.story, ...pack.merged.beats.base];

const isBeat = (asset: SourceAsset | RuntimeAsset | undefined): boolean =>
  asset !== undefined && ["timeline", "chain", "composite"].includes(asset.type);

/** The ids `show`, `check` and `shots` take: every binding, then each beat no binding plays. */
export function beatIds(pack: StudioPack): string[] {
  const bindings = bindingsOf(pack);
  const played = new Set(bindings.flatMap((binding) => reachedFrom(pack, binding.pool.refs)));
  const loose = Object.entries(pack.merged.assets).flatMap(([id, asset]) =>
    asset.type === "timeline" && !played.has(id) ? [id] : [],
  );
  return [...new Set([...bindings.map((binding) => binding.id), ...loose])];
}

/** The binding with this id, or the asset, as what it plays. */
export function findBeat(pack: StudioPack, id: string) {
  const binding = bindingsOf(pack).find((one) => one.id === id);
  if (binding !== undefined) return { id, binding, refs: binding.pool.refs };
  if (isBeat(assetOf(pack, id))) return { id, binding: undefined, refs: [id] };
  throw new StudioError(
    STUDIO_CODE.unknownBeat,
    `${pack.merged.id} has no beat ${id}. It has: ${beatIds(pack).join(", ") || "none"}.`,
  );
}

/** Every asset the ids play, themselves included. The beat one goes to next is not part of it. */
export function reachedFrom(pack: StudioPack, ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const asset = assetOf(pack, id);
    for (const ref of asset === undefined ? [] : refsOf(asset)) visit(ref);
    // A voice's caption rides beside it.
    if (asset?.type === "atomic" && asset.kind === "voice" && assetOf(pack, `${id}.caption`)) {
      seen.add(`${id}.caption`);
    }
  };
  for (const id of ids) visit(id);
  return [...seen];
}

function pieceOf(pack: StudioPack, id: string): BeatPiece {
  const asset = assetOf(pack, id);
  if (asset === undefined) return { id, kind: "missing" };
  if (asset.type !== "atomic") return { id, kind: asset.type };
  return {
    id,
    kind: asset.kind,
    ...(isMediaKind(asset.kind) || asset.status !== undefined
      ? { status: asset.status ?? "final" }
      : {}),
    ...(asset.file === undefined ? {} : { file: asset.file }),
    ...(asset.stack === undefined ? {} : { images: asset.stack.length }),
    ...(asset.text === undefined ? {} : { text: asset.text }),
  };
}

/** A ref's pieces: itself, and what a pool may draw. */
const pieces = (pack: StudioPack, ref: string | undefined): BeatPiece[] => {
  if (ref === undefined) return [];
  const asset = assetOf(pack, ref);
  return [
    pieceOf(pack, ref),
    ...(asset?.type === "pool" ? asset.refs.map((id) => pieceOf(pack, id)) : []),
  ];
};

export function towerWords(piece: TowerPiece | undefined): string {
  if (piece === undefined) return "plays nothing on the Tower";
  if (piece.kind === "sound") return `Tower sound ${piece.sound}`;
  if (piece.kind === "drums") {
    const moves = (["top", "middle", "bottom"] as const).flatMap((level) =>
      piece[level] === undefined ? [] : [`${level} to ${piece[level]}`],
    );
    return `Tower drums: ${moves.join(", ")}`;
  }
  if (piece.sequence !== undefined) return `Tower lights: sequence ${piece.sequence}`;
  const { doorway = [], ledge = [], base = [] } = piece.lights ?? {};
  const styles = [...new Set([...doorway, ...ledge, ...base].map((light) => light.style))];
  const count = doorway.length + ledge.length + base.length;
  return `Tower lights: ${count} of 24, ${styles.join(" and ")}`;
}

function clipWords(pack: StudioPack, clip: TimelineClip): string | undefined {
  switch (clip.track) {
    case "camera":
      return `${clip.move} on ${clip.picture}, strength ${clip.strength}`;
    case "visual":
      return [
        `${clip.kind} on ${clip.picture}`,
        clip.over === undefined ? "in front of everything" : `in front of image ${clip.over}`,
        ...(clip.place === undefined
          ? []
          : [`at ${[clip.place.x, clip.place.y, clip.place.width, clip.place.height].join(":")}`]),
        ...(clip.foot === undefined ? [] : [`foot ${clip.foot}`]),
        ...(clip.mask === undefined ? [] : [`mask ${clip.mask}`]),
        ...(clip.art === undefined ? [] : [`art ${clip.art}`]),
        ...(clip.color === undefined ? [] : [`color ${clip.color}`]),
        `strength ${clip.strength}`,
        ...(clip.speed === 1 ? [] : [`speed ${clip.speed}`]),
        ...(clip.everyMs === undefined ? [] : [`every ${clip.everyMs / 1000} s`]),
        ...(clip.atMs === undefined ? [] : [`passes once at ${clip.atMs / 1000} s`]),
      ].join(", ");
    case "mouth":
      return `${clip.character}${clip.mood === undefined ? "" : ` (${clip.mood})`} says ${clip.follows}`;
    case "picture":
      return clip.in === undefined || clip.in.kind === "cut"
        ? undefined
        : `comes in with a ${clip.in.kind} of ${clip.in.durationMs / 1000} s`;
    case "tower": {
      const asset = assetOf(pack, clip.ref);
      return asset?.type === "atomic" ? towerWords(towerPieceOf(asset)) : undefined;
    }
    default:
      return undefined;
  }
}

const refsOfClip = (clip: TimelineClip): (string | undefined)[] =>
  clip.track === "dialogue"
    ? [clip.voice, clip.caption]
    : clip.track === "visual"
      ? [clip.mask, clip.art]
      : "ref" in clip
        ? [(clip as ClipOf<"picture">).ref]
        : [];

const effectOf = ({
  id: _id,
  track: _track,
  row: _row,
  startMs: _start,
  durationMs: _length,
  ...effect
}: ClipOf<"visual">) => effect;

function timelinePart(pack: StudioPack, asset: string, timeline: Timeline): BeatPart {
  const clips = timeline.clips.map((clip): BeatClip => {
    const window = clipWindow(timeline, clip);
    const what = clipWords(pack, clip);
    return {
      id: clip.id,
      track: clip.track,
      ...(clip.row ? { row: clip.row } : {}),
      ...(window ?? {}),
      ...(what === undefined ? {} : { what }),
      ...(clip.track === "visual" ? { effect: effectOf(clip) } : {}),
      pieces: refsOfClip(clip).flatMap((ref) => pieces(pack, ref)),
    };
  });
  // Story order: by start, and the order they were written in for one moment.
  clips.sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  return {
    asset,
    type: "timeline",
    durationMs: timeline.durationMs,
    ending: timeline.ending ?? { kind: "hold" },
    clips,
  };
}

/** A chain or a composite, step by step. It says no times, so its clips have none. */
function stepClips(
  pack: StudioPack,
  id: string,
  how: string | undefined,
  prefix: string,
  seen: readonly string[] = [],
): BeatClip[] {
  const asset = assetOf(pack, id);
  const what = how === undefined ? {} : { what: how };
  if (asset === undefined || seen.includes(id)) {
    return [{ id: prefix, track: "step", ...what, pieces: [pieceOf(pack, id)] }];
  }
  const inside = [...seen, id];
  if (asset.type === "chain") {
    return [
      ...(asset.ambient ? stepClips(pack, asset.ambient, "ambience", `${prefix}.bed`, inside) : []),
      ...(asset.music ? stepClips(pack, asset.music, "music", `${prefix}.music`, inside) : []),
      ...asset.steps.flatMap((step, index) =>
        stepClips(pack, step.ref, step.transition, `${prefix}.${index + 1}`, inside),
      ),
    ];
  }
  if (asset.type === "composite") {
    const { backdrop, speaker, voice, sfx, tower_cue } = asset.layers;
    const caption =
      voice !== undefined && assetOf(pack, `${voice}.caption`) ? [`${voice}.caption`] : [];
    const says =
      speaker && `${speaker.character}${speaker.mood ? ` (${speaker.mood})` : ""} speaks`;
    return [
      {
        id: prefix,
        track: "step",
        ...(says === undefined ? what : { what: [how, says].filter(Boolean).join(", ") }),
        pieces: [backdrop, voice, ...caption, sfx, tower_cue].flatMap((ref) => pieces(pack, ref)),
      },
    ];
  }
  const caption = assetOf(pack, `${id}.caption`) ? [pieceOf(pack, `${id}.caption`)] : [];
  return [{ id: prefix, track: "step", ...what, pieces: [...pieces(pack, id), ...caption] }];
}

/** What a beat plays, in story order, and what its pieces and speakers still need. */
export async function reportBeat(pack: StudioPack, id: string): Promise<BeatReport> {
  const found = findBeat(pack, id);
  const parts = found.refs.map((ref): BeatPart => {
    const asset = assetOf(pack, ref);
    if (asset?.type === "timeline") return timelinePart(pack, ref, asset);
    return {
      asset: ref,
      type: asset?.type ?? "missing",
      clips: stepClips(pack, ref, undefined, "step"),
    };
  });
  const reached = reachedFrom(pack, found.refs);
  const ids = new Set(reached);
  const speakers = new Set(
    reached.flatMap((one) => {
      const asset = assetOf(pack, one);
      return asset === undefined ? [] : speakersOf(asset).map((speaker) => speaker.character);
    }),
  );
  const slots = new Set(
    [...speakers].flatMap((character) => {
      const known = Object.hasOwn(pack.merged.characters, character)
        ? pack.merged.characters[character]
        : undefined;
      if (known === undefined) return [];
      const sets = [known.presentation.default, ...Object.values(known.presentation.moods)];
      return sets.flatMap((set) => Object.values(set).flatMap((pool) => pool?.refs ?? []));
    }),
  );
  const needs = (await findNeeds(pack, { withBase: true })).filter((need) =>
    need.id === undefined
      ? [...speakers].some((character) => need.path.startsWith(`characters.${character}.`))
      : ids.has(need.id) || slots.has(need.id),
  );
  const { binding } = found;
  const style = beatStyle(
    binding,
    pack.source.kind === "story" ? pack.source : undefined,
    pack.source.kind === "story" ? pack.base : pack.source,
  );
  return {
    id,
    ...(binding === undefined
      ? {}
      : {
          beat: binding.beat,
          scope: { ...binding.scope, ...binding.guard },
          ...(binding.context === undefined ? {} : { context: binding.context }),
          ...(binding.notes === undefined ? {} : { notes: binding.notes }),
        }),
    ...(style === undefined ? {} : { style: { text: style.style, from: style.from } }),
    parts,
    needs,
  };
}

const at = (ms: number | undefined): string =>
  ms === undefined ? "" : (ms / 1000).toFixed(1).padStart(5);

const pieceLine = (piece: BeatPiece): string =>
  [
    piece.id,
    piece.kind === "missing" ? "NOT IN THE PACK" : piece.kind,
    piece.images === undefined ? undefined : `stack of ${piece.images}`,
    piece.status === "draft" ? "draft" : undefined,
    piece.text === undefined ? undefined : JSON.stringify(piece.text),
  ]
    .filter((word) => word !== undefined)
    .join("  ");

/** What a beat does at its end: "holds", "starts again" or "goes to beat.road with a flash of 1 s". */
export const endingWords = (ending: Ending | undefined): string => {
  if (ending === undefined || ending.kind === "hold") return "holds";
  if (ending.kind === "loop") return "starts again";
  const how = ending.in;
  const comes =
    how === undefined || how.kind === "cut"
      ? ""
      : ` with a ${how.kind} of ${how.durationMs / 1000} s`;
  return `goes to ${ending.beat}${comes}`;
};

/** The report as a page of text. */
export function beatText(report: BeatReport): string {
  const scope = Object.entries(report.scope ?? {}).map(([key, value]) => `${key} ${value}`);
  const lines = [
    [report.id, report.beat, ...scope].filter(Boolean).join("  "),
    ...(report.context === undefined ? [] : [`  Context: ${report.context}`]),
    ...(report.style === undefined
      ? []
      : [`  Style (the ${report.style.from}'s): ${report.style.text}`]),
    ...(report.notes === undefined ? [] : [`  Notes: ${report.notes}`]),
  ];
  for (const part of report.parts) {
    const length =
      part.durationMs === undefined
        ? ""
        : `, ${part.durationMs / 1000} s, then ${endingWords(part.ending)}`;
    lines.push("", `  ${part.asset} (${part.type}${length})`);
    for (const clip of part.clips) {
      const time = clip.startMs === undefined ? "" : `${at(clip.startMs)} to ${at(clip.endMs)} s  `;
      const track = clip.track === "step" ? "" : `${clip.track}${clip.row ? ` ${clip.row}` : ""}  `;
      lines.push(`    ${time}${track}${clip.id}${clip.what === undefined ? "" : `: ${clip.what}`}`);
      lines.push(...clip.pieces.map((piece) => `        ${pieceLine(piece)}`));
    }
  }
  lines.push(
    "",
    report.needs.length === 0 ? "  Nothing is missing." : `  Needs (${report.needs.length}):`,
    ...report.needs.map((need) => `    ${need.gap}  ${need.message}`),
  );
  return `${lines.join("\n")}\n`;
}
