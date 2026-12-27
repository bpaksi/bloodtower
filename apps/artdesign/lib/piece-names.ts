// What each piece of a beat is called on the desk: its own words, never an id. Pure.
import { type SourceAsset, timelineIssues } from "@dark-tower/pack-core";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  clipOf,
  type Move,
  TRACK_NAMES,
  type TransitionKind,
  wordsOf,
} from "./beat-timeline.ts";
import { heading, opening, type WallGroup } from "./names.ts";
import type { Row } from "./rows.ts";

export const MOVE_NAMES: Record<Move, string> = {
  "drift-right": "Drift right",
  "drift-left": "Drift left",
  "push-in": "Push in",
  "pull-out": "Pull out",
  rise: "Rise",
};

export const TRANSITION_NAMES: Record<TransitionKind, string> = {
  cut: "Cut",
  crossfade: "Crossfade",
  "through-black": "Through black",
  flash: "Flash",
  wipe: "Wipe",
};

export const STATE_NAMES = { missing: "Missing", draft: "Draft", final: "Final" } as const;

export type Namer = {
  asset: (id: string) => string;
  character: (id: string) => string;
  clip: (clip: BeatClip, timeline: BeatTimeline) => string;
};

const NEW: Partial<Record<string, string>> = {
  image: "New picture",
  ambient: "New ambience",
  music: "New music",
  sfx: "New effect",
  voice: "New line",
};

/** The first words of a line, without its quotes. */
export function firstWords(text: string, count = 3): string {
  const words = text.replace(/[“”"]/g, "").split(/\s+/).filter(Boolean);
  return words.length <= count ? words.join(" ") : `${words.slice(0, count).join(" ")}…`;
}

export function namerOf(input: {
  wall: readonly WallGroup[];
  rows: readonly Row[];
  assets: Assets;
  pieces: Readonly<Record<string, SourceAsset>>;
}): Namer {
  const titles = new Map(
    input.wall.flatMap((group) =>
      group.pieces.map((piece) => [piece.key.replace(/^assets:/, ""), piece.title] as const),
    ),
  );
  const people = new Map(
    input.rows.flatMap((row) =>
      row.section === "characters" ? [[row.id, row.name] as const] : [],
    ),
  );
  const asset = (id: string): string => {
    const piece = Object.hasOwn(input.pieces, id) ? input.pieces[id] : undefined;
    if (piece?.type === "atomic")
      return (
        opening(piece.lore) ??
        (piece.mask_of === undefined ? NEW[piece.kind] : "New mask") ??
        "New piece"
      );
    return titles.get(id) ?? heading(id.replace(/^[^.]*\./, "").split("~")[0]);
  };
  const character = (id: string): string =>
    id === "narrator" ? "Loremaster" : (people.get(id) ?? heading(id));
  const clip = (item: BeatClip, timeline: BeatTimeline): string => {
    if (item.track === "camera") return MOVE_NAMES[item.move];
    if (item.track === "dialogue") {
      const words = wordsOf(input.assets, item);
      return words ? firstWords(words) : item.voice ? asset(item.voice) : TRACK_NAMES.dialogue;
    }
    if (item.track === "mouth") {
      return clipOf(timeline, item.follows) ? character(item.character) : "A mouth";
    }
    if (item.track === "visual") return heading(item.kind);
    return asset(item.ref);
  };
  return { asset, character, clip };
}

/** What the pack's rules refuse about each piece, in words that name pieces and not ids. */
export function problemsOf(
  timeline: BeatTimeline,
  assets: Assets,
  nameOf: (clip: BeatClip) => string,
): ReadonlyMap<string, string> {
  const problems = new Map<string, string>();
  const names = new Map(timeline.clips.map((clip) => [clip.id, `“${nameOf(clip)}”`]));
  const lookup = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
  for (const { clip, message } of timelineIssues(timeline, lookup)) {
    if (clip === undefined || problems.has(clip)) continue;
    const said = message.replace(/^[A-Z]+-\d+: clip \S+ /, "");
    problems.set(
      clip,
      `This piece ${said.replace(/[\w.-]+(?=[\s,.])/g, (id) => names.get(id) ?? id)}`,
    );
  }
  return problems;
}
