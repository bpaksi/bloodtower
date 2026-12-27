// A beat as the packs have it now, for what the server says or checks about it (#1301).
import { beatStyle } from "@dark-tower/pack-core";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  EFFECT_PARTS,
  type EffectPart,
  type Lengths,
  PART_NAMES,
  readBeat,
  rowsOfBeat,
  spokenWords,
  TRACK_NAMES,
  wordsOf,
} from "../beat-timeline.ts";
import { aloneClip, aloneIn, assetsOf, type BeatCard, beatsOf } from "../beats.ts";
import { GfError } from "../errors.ts";
import type { BeatFacts } from "../make-prompt.ts";
import { wallOf } from "../names.ts";
import { isObject } from "../objects.ts";
import { type Namer, namerOf } from "../piece-names.ts";
import type { Row } from "../rows.ts";
import type { Config } from "./config.ts";
import { openWorkspace, type Workspace } from "./packs.ts";
import { markStandIns } from "./stand-in.ts";

/** One clip of one variant, and the pack's row for what it plays. */
export type PlacedClip = {
  clip: BeatClip;
  timeline: BeatTimeline;
  row: string | null;
  /** Of an effect: which of its own pictures the row is. */
  part?: EffectPart | undefined;
};
export type OpenBeat = {
  ws: Workspace;
  rows: Row[];
  assets: Assets;
  namer: Namer;
  card: Pick<BeatCard, "id" | "title" | "when">;
  facts: BeatFacts;
  clips: PlacedClip[];
};

// Only what a beat plays matters here, not for how long.
const lengths: Lengths = () => 1;
const styleIn = (raw: unknown) =>
  isObject(raw) && typeof raw.style === "string" ? { style: raw.style } : {};

/** The row a clip's file belongs to. A movement and a picture's effect have none, and a mouth's is its character. */
export function rowOfClip(clip: BeatClip): string | null {
  if (clip.track === "camera" || clip.track === "visual") return null;
  if (clip.track === "mouth") return `characters:${clip.character}`;
  if (clip.track === "dialogue") return clip.voice === undefined ? null : `assets:${clip.voice}`;
  return `assets:${clip.ref}`;
}

/** A clip once, and an effect once for each picture of its own. */
export function placedClips(clip: BeatClip, timeline: BeatTimeline): PlacedClip[] {
  const parts =
    clip.track === "visual"
      ? EFFECT_PARTS.flatMap((part) =>
          clip[part] === undefined ? [] : [{ clip, timeline, row: `assets:${clip[part]}`, part }],
        )
      : [];
  return parts.length > 0 ? parts : [{ clip, timeline, row: rowOfClip(clip) }];
}

/** A pack as it is now, to open several of its beats from one reading. */
export type ReadPack = { ws: Workspace; rows: Row[] };
export async function readPack(config: Config, pack: string): Promise<ReadPack> {
  const ws = await openWorkspace(config, pack);
  return { ws, rows: (await markStandIns(ws)).rows };
}

/** A beat of the pack, or one piece no beat plays as a beat of its own (`piece:<id>`). */
export async function openBeat(
  config: Config,
  pack: string,
  beat: string,
  read: () => Promise<ReadPack> = () => readPack(config, pack),
): Promise<OpenBeat> {
  const alone = aloneIn(beat);
  const { ws, rows } = await read();
  if (alone !== undefined) return openPiece(ws, rows, pack, beat, alone);
  const from = { rows, pack: ws.active.raw, base: ws.base.raw };
  const card = beatsOf({ ...from, bindings: ws.active.bindings })
    .flatMap((group) => group.beats)
    .find((item) => item.id === beat);
  const binding = ws.active.bindings.find((item) => item.id === beat);
  if (!card || !binding) throw new GfError("GF_ROW_UNKNOWN", "This beat is no longer in the pack.");
  const assets = assetsOf(rows);
  const wall = wallOf({ ...from, story: ws.mode === "story" });
  const namer = namerOf({ wall, rows, assets, pieces: {} });
  const timelines = card.variants.map(
    ({ ref }) => readBeat(ref, assets, { lengths, portrayed: () => true }).timeline,
  );
  const clips = timelines.flatMap((timeline) =>
    rowsOfBeat(timeline, assets).flatMap((track) =>
      track.clips.flatMap((clip) => placedClips(clip, timeline)),
    ),
  );
  const style = beatStyle(
    binding,
    ws.mode === "story" ? styleIn(ws.active.raw) : undefined,
    styleIn(ws.base.raw),
  );
  const said = new Set<string>();
  const lines = clips.flatMap(({ clip, timeline }) => {
    const words = clip.track === "dialogue" ? wordsOf(assets, clip) : undefined;
    if (words === undefined || said.has(words)) return [];
    said.add(words);
    const mouth = timeline.clips.find((item) => item.track === "mouth" && item.follows === clip.id);
    return [
      { who: mouth?.track === "mouth" ? namer.character(mouth.character) : "Loremaster", words },
    ];
  });
  return {
    ws,
    rows,
    assets,
    namer,
    card,
    clips,
    facts: {
      pack: { id: pack, name: ws.active.pack.name },
      beat: { id: beat, title: card.title, when: card.when },
      context: binding.context?.trim() ?? "",
      style: style?.style ?? "",
      lines,
    },
  };
}

function openPiece(ws: Workspace, rows: Row[], pack: string, beat: string, id: string): OpenBeat {
  const assets = assetsOf(rows);
  const clip = aloneClip(id, assets);
  if (!clip) throw new GfError("GF_ROW_UNKNOWN", "This piece is no longer in the pack.");
  const from = { rows, pack: ws.active.raw, base: ws.base.raw };
  const namer = namerOf({
    wall: wallOf({ ...from, story: ws.mode === "story" }),
    rows,
    assets,
    pieces: {},
  });
  const timeline: BeatTimeline = { type: "timeline", durationMs: 1000, clips: [clip] };
  const card = {
    id: beat,
    title: namer.clip(clip, timeline),
    when: "No beat plays it. The game may use it by itself, such as a hero's face.",
  };
  const asset = assets[id];
  const style = beatStyle(
    undefined,
    ws.mode === "story" ? styleIn(ws.active.raw) : undefined,
    styleIn(ws.base.raw),
  );
  const words = clip.track === "dialogue" ? spokenWords(assets, clip) : undefined;
  return {
    ws,
    rows,
    assets,
    namer,
    card,
    clips: [{ clip, timeline, row: `assets:${id}` }],
    facts: {
      pack: { id: pack, name: ws.active.pack.name },
      beat: card,
      context: (asset?.type === "atomic" && asset.lore?.trim()) || "",
      style: style?.style ?? "",
      lines: words === undefined ? [] : [{ who: "Loremaster", words }],
    },
  };
}

/** What a clip, or an effect's own picture, is called alone. */
export const nameOfPlaced = (open: OpenBeat, { clip, timeline, part }: PlacedClip): string =>
  `${open.namer.clip(clip, timeline)}${part ? `, ${PART_NAMES[part]}` : ""}`;

/** What a clip is called in a sentence: its own name, and its track. */
export const clipName = (open: OpenBeat, { clip, timeline }: PlacedClip): string =>
  `${open.namer.clip(clip, timeline)} (${TRACK_NAMES[clip.track].toLowerCase()})`;
