// A beat as the packs have it now, for what the server says or checks about it (#1301).
import { beatStyle } from "@dark-tower/pack-core";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  type Lengths,
  readBeat,
  rowsOfBeat,
  TRACK_NAMES,
  wordsOf,
} from "../beat-timeline.ts";
import { assetsOf, type BeatCard, beatsOf } from "../beats.ts";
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
export type PlacedClip = { clip: BeatClip; timeline: BeatTimeline; row: string | null };
export type OpenBeat = {
  ws: Workspace;
  rows: Row[];
  assets: Assets;
  namer: Namer;
  card: BeatCard;
  facts: BeatFacts;
  clips: PlacedClip[];
};

// Only what a beat plays matters here, not for how long.
const lengths: Lengths = () => 1;
const styleIn = (raw: unknown) =>
  isObject(raw) && typeof raw.style === "string" ? { style: raw.style } : {};

/** The row a clip's file belongs to. A movement has none, and a mouth's is its character. */
export function rowOfClip(clip: BeatClip): string | null {
  if (clip.track === "camera") return null;
  if (clip.track === "mouth") return `characters:${clip.character}`;
  if (clip.track === "dialogue") return clip.voice === undefined ? null : `assets:${clip.voice}`;
  return `assets:${clip.ref}`;
}

export async function openBeat(config: Config, pack: string, beat: string): Promise<OpenBeat> {
  const ws = await openWorkspace(config, pack);
  const { rows } = await markStandIns(ws);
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
    rowsOfBeat(timeline).flatMap((track) =>
      track.clips.map((clip) => ({ clip, timeline, row: rowOfClip(clip) })),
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

/** What a clip is called in a sentence: its own name, and its track. */
export const clipName = (open: OpenBeat, { clip, timeline }: PlacedClip): string =>
  `${open.namer.clip(clip, timeline)} (${TRACK_NAMES[clip.track].toLowerCase()})`;
