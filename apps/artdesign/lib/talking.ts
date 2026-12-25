// Who talks in a picture, and why a line's mouth moves or stays still (#1279). Pure, so the desk says
// the same as the player does.
import { canTalk, type SourceAsset, saidBy, type Talk } from "@dark-tower/pack-core";
import { picturesDuring } from "@dark-tower/stage-player";
import {
  type Assets,
  type BeatTimeline,
  clipOf,
  type DialogueClip,
  recordedParts,
  spokenWords,
} from "./beat-timeline.ts";
import { NARRATOR } from "./line-parts.ts";
import { setMouth } from "./timeline-edit.ts";

/** Smaller than this, a mouth is hard to see across a room. Said, never enforced. */
export const SMALL_MOUTH = 0.03;
/** Where a mouth begins before anybody places it. */
export const NEW_PLACE = { x: 0.5, y: 0.4, width: 0.04 } as const;

type Atomic = Extract<SourceAsset, { type: "atomic" }>;
export const atomicOf = (assets: Assets, id: string | undefined): Atomic | undefined => {
  const asset = id !== undefined && Object.hasOwn(assets, id) ? assets[id] : undefined;
  return asset?.type === "atomic" ? asset : undefined;
};
export const talkOf = (asset: Atomic | undefined, who: string): Talk | undefined =>
  asset?.talks && Object.hasOwn(asset.talks, who) ? asset.talks[who] : undefined;

const mouthsOn = (timeline: BeatTimeline, line: string) =>
  timeline.clips.flatMap((clip) => (clip.track === "mouth" && clip.follows === line ? [clip] : []));
export const mouthOf = (timeline: BeatTimeline, line: string) => mouthsOn(timeline, line)[0];

/** The pictures the TV shows while a line plays, with what the pack says of each. */
const picturesOfLine = (timeline: BeatTimeline, assets: Assets, line: DialogueClip) =>
  picturesDuring(timeline, line).map((clip) => ({ clip, asset: atomicOf(assets, clip.ref) }));

/**
 * Whose mouth a line is likely to move: the one the recording names, or else the only one who talks in
 * the picture, for a line with words in quotes. The Loremaster is never in a picture.
 */
export function likelySpeaker(
  timeline: BeatTimeline,
  assets: Assets,
  line: DialogueClip,
): string | undefined {
  const parts = recordedParts(assets, line.voice);
  if (parts) return parts.find(({ who }) => who !== NARRATOR)?.who;
  if (!/“[^”]*”/.test(spokenWords(assets, line) ?? "")) return undefined;
  const here = new Set(
    picturesOfLine(timeline, assets, line).flatMap(({ asset }) =>
      Object.entries(asset?.talks ?? {}).flatMap(([who, talk]) => (talk.off ? [] : [who])),
    ),
  );
  return here.size === 1 ? [...here][0] : undefined;
}

/** Who can be asked about on a picture: everybody who says something over it, or has a place there. */
export function talkersOf(timeline: BeatTimeline, assets: Assets, picture: string): string[] {
  const clip = clipOf(timeline, picture);
  if (clip?.track !== "picture") return [];
  const speakers = timeline.clips.flatMap((line) => {
    if (line.track !== "dialogue") return [];
    if (!picturesDuring(timeline, line).some(({ id }) => id === picture)) return [];
    const named = recordedParts(assets, line.voice)?.map(({ who }) => who) ?? [];
    return [...mouthsOn(timeline, line.id).map(({ character }) => character), ...named];
  });
  const placed = Object.keys(atomicOf(assets, clip.ref)?.talks ?? {});
  return [...new Set([...placed, ...speakers])].filter((who) => who !== NARRATOR);
}

/**
 * Give lines their mouths, where somebody in the picture says them. Only for lines the author has just
 * added or changed: opening a beat adds nothing, and a line turned off stays off.
 */
export function fillMouths(
  timeline: BeatTimeline,
  assets: Assets,
  lines: readonly string[],
): BeatTimeline {
  let next = timeline;
  for (const id of lines) {
    const line = clipOf(next, id);
    if (line?.track !== "dialogue" || line.voice === undefined || line.still) continue;
    if (mouthOf(next, id)) continue;
    const who = likelySpeaker(next, assets, line);
    if (who === undefined) continue;
    const talks = picturesOfLine(next, assets, line).some(({ asset }) => {
      const talk = talkOf(asset, who);
      return talk !== undefined && !talk.off;
    });
    const filled = talks ? setMouth(next, id, { character: who }) : undefined;
    if (filled && "timeline" in filled) next = filled.timeline;
  }
  return next;
}

/** The lines heard while one picture shows. */
export const linesOver = (timeline: BeatTimeline, picture: string): string[] =>
  timeline.clips.flatMap((line) =>
    line.track === "dialogue" && picturesDuring(timeline, line).some(({ id }) => id === picture)
      ? [line.id]
      : [],
  );

export type MouthReason = {
  moves: boolean;
  why: string;
  /** What is missing, when the author or GameFoundry can add it. */
  needs?: "mouth" | "recording" | "times" | "place" | "look" | "pictures" | "map" | undefined;
  /** The picture the mouth is in, or would be. */
  picture?: string | undefined;
  who?: string | undefined;
};

/** Why a line's mouth moves or stays still, in one sentence. */
export function mouthReason(
  timeline: BeatTimeline,
  assets: Assets,
  line: DialogueClip,
  is: {
    /** What a character is called. */
    name: (who: string) => string;
    /** The piece has a file that is not a stand-in. */
    there: (asset: string) => boolean;
    /** The character has a picture of their own to show over the scene. */
    portrayed: (who: string) => boolean;
  },
): MouthReason {
  if (line.voice === undefined)
    return { moves: false, why: "This line is a caption, so there is no sound to follow." };
  if (line.still) return { moves: false, why: "You turned it off for this line." };
  const mouth = mouthOf(timeline, line.id);
  const who = mouth?.character ?? likelySpeaker(timeline, assets, line);
  if (who === undefined || who === NARRATOR)
    return {
      moves: false,
      why: "Nobody who talks in the picture says this. The Loremaster is never in one.",
    };
  const name = is.name(who);
  const no = (why: string, needs?: MouthReason["needs"], picture?: string): MouthReason => ({
    moves: false,
    why,
    needs,
    picture,
    who,
  });
  const pictures = picturesOfLine(timeline, assets, line).flatMap(({ clip, asset }) => {
    const talk = talkOf(asset, who);
    return talk ? [{ id: clip.id, talk }] : [];
  });
  const best =
    pictures.find(({ talk }) => canTalk(talk)) ??
    pictures.find(({ talk }) => !talk.off) ??
    pictures[0];
  if (!mouth) return no(`${name}'s mouth is not on this line yet.`, "mouth", best?.id);
  if (!is.there(line.voice))
    return no("Not recorded yet, so the mouth stays closed.", "recording", best?.id);
  const said = saidBy(recordedParts(assets, line.voice), who);
  if (said === "none") return no(`${name} says nothing in this recording.`, undefined, best?.id);
  if (said === "untimed")
    return no(
      "Say where each part of this recording ends. Until then every mouth stays closed.",
      "times",
      best?.id,
    );
  if (!best)
    return is.portrayed(who)
      ? {
          moves: true,
          why: `${name} is not in this picture, so their own face shows over it.`,
          who,
        }
      : no(`${name} doesn't talk in this picture. You can turn that on for the picture.`, "place");
  const { talk, id } = best;
  if (talk.off)
    return no(
      `${name} doesn't talk in this picture. You can turn that on for the picture.`,
      "place",
      id,
    );
  if (talk.check)
    return no("The picture changed. Look whether the mouth is still in its place.", "look", id);
  if (talk.mouths === undefined || !is.there(talk.mouths))
    return no(`${name} has no mouth pictures here yet.`, "pictures", id);
  if (atomicOf(assets, line.voice)?.mouth_map === undefined)
    return no("Waiting for its mouth map, which says when each shape shows.", "map", id);
  return {
    moves: true,
    who,
    picture: id,
    why:
      talk.width < SMALL_MOUTH
        ? `It moves, but at ${share(talk.width)} of the picture's width it may be too small to see on the TV.`
        : `${name} is in the picture, close enough to see.`,
  };
}

export const share = (width: number): string => `${Number((width * 100).toFixed(1))}%`;
