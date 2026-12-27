// Which file each clip of a timeline plays: its pools drawn, its speakers resolved. Pure.
import type {
  CameraMove,
  ClipOf,
  FoeSlot,
  StackLayer,
  Talk,
  Timeline,
  Track,
} from "@dark-tower/pack-core";
import { clipsOn, TRACK_KINDS } from "@dark-tower/pack-core";
import type { ResolvedFoe, StageFoe } from "./frame.ts";
import type { LivingVisual } from "./living/scene.ts";
import {
  type PlanOptions,
  resolveAsset,
  type StageLibrary,
  type StageMedia,
  voiceMedia,
} from "./plan.ts";
import { type PlacedMouth, placedMouth, type ResolvedSpeaker, resolveSpeaker } from "./portrait.ts";

export type CastPicture = {
  readonly id: string;
  /** The whole painting. */
  readonly url: string;
  readonly media: StageMedia;
  /** The stack's images, back to front, each with its own address. */
  readonly layers?: readonly (StackLayer & { readonly url: string })[] | undefined;
  readonly camera?: CameraMove | undefined;
  /** The effects on it, each with its own pictures. */
  readonly visuals: readonly LivingVisual[];
  /** It has an effect or a ground, so it is drawn on the graphics card. */
  readonly living: boolean;
  /** Where characters have their mouths on it, by character. */
  readonly talks?: Readonly<Record<string, Talk>> | undefined;
  /** Optional dynamic foe compositing slot authored on this picture clip (#1410). */
  readonly foeSlot?: FoeSlot | undefined;
};

export type CastSound = { readonly id: string; readonly url: string; readonly media: StageMedia };

export type CastLine = {
  /** The caption asset the line drew. A host that draws captions itself reads its text by this. */
  readonly captionId?: string | undefined;
  readonly caption?: string | undefined;
  readonly voice?: CastSound | undefined;
};

export type CastIssue = {
  readonly clipId: string;
  readonly code: "STAGE_ASSET" | "STAGE_CHARACTER" | "STAGE_VOICE_NO_FILE";
  readonly message: string;
};

/** The pictures on show at any time while a line plays. */
export const picturesDuring = (
  timeline: Timeline,
  line: ClipOf<"dialogue">,
): ClipOf<"picture">[] => {
  const pictures = clipsOn(timeline, "picture");
  const end = line.startMs + line.durationMs;
  return pictures.filter(
    (clip, index) =>
      clip.startMs < end &&
      (pictures[index + 1]?.startMs ?? Number.POSITIVE_INFINITY) > line.startMs,
  );
};

/** What every clip plays, by clip id. A clip that cannot play is left out and has an issue. */
export type Cast = {
  readonly pictures: ReadonlyMap<string, CastPicture>;
  readonly sounds: ReadonlyMap<string, CastSound>;
  readonly lines: ReadonlyMap<string, CastLine>;
  /** The portrait of each mouth clip. One whose character has a place in the picture has none. */
  readonly speakers: ReadonlyMap<string, ResolvedSpeaker>;
  /** Mouths in a scene: picture clip, then character. */
  readonly faces: ReadonlyMap<string, ReadonlyMap<string, PlacedMouth>>;
  readonly cues: ReadonlyMap<string, string>;
  readonly issues: readonly CastIssue[];
};

export type CastOptions = PlanOptions & {
  /** A mood for every speaker, for a preview: `""` is the default, `undefined` the clip's own. */
  readonly mood?: string | undefined;
};

export function castTimeline(
  timeline: Timeline,
  library: StageLibrary,
  options: CastOptions = {},
): Cast {
  const pictures = new Map<string, CastPicture>();
  const sounds = new Map<string, CastSound>();
  const lines = new Map<string, CastLine>();
  const speakers = new Map<string, ResolvedSpeaker>();
  const faces = new Map<string, Map<string, PlacedMouth>>();
  const cues = new Map<string, string>();
  const issues: CastIssue[] = [];
  const urlOf = (file: string): string => library.resolveUrl?.(file) ?? file;

  /** The one asset a ref plays, when it suits its track. */
  const atomic = (clipId: string, ref: string, kinds: readonly string[]) => {
    const problems: string[] = [];
    const found = resolveAsset(library, ref, options, problems);
    for (const message of problems) issues.push({ clipId, code: "STAGE_ASSET", message });
    if (found === undefined) return undefined;
    const { id, asset } = found;
    if (asset.type !== "atomic" || !kinds.includes(asset.kind)) {
      const what = asset.type === "atomic" ? asset.kind : asset.type;
      issues.push({
        clipId,
        code: "STAGE_ASSET",
        message: `stage-player: \`${id}\` is a ${what}, not ${kinds.join(" or ")}.`,
      });
      return undefined;
    }
    return { id, asset };
  };
  const playable = (clipId: string, ref: string, kinds: readonly string[]) => {
    const found = atomic(clipId, ref, kinds);
    if (found === undefined) return undefined;
    const { id, asset } = found;
    if (asset.file === undefined) {
      issues.push({
        clipId,
        code: asset.kind === "voice" ? "STAGE_VOICE_NO_FILE" : "STAGE_ASSET",
        message: `stage-player: ${asset.kind} \`${id}\` has no file to play.`,
      });
      return undefined;
    }
    return { id, asset, url: urlOf(asset.file), media: { id, file: asset.file } };
  };

  const line = (clip: ClipOf<"dialogue">): CastLine => {
    const caption =
      clip.caption === undefined ? undefined : atomic(clip.id, clip.caption, TRACK_KINDS.caption);
    const voice =
      clip.voice === undefined ? undefined : playable(clip.id, clip.voice, TRACK_KINDS.voice);
    return {
      captionId: caption?.id,
      caption: caption?.asset.text,
      voice: voice && { id: voice.id, url: voice.url, media: voiceMedia(voice.id, voice.asset) },
    };
  };

  /** The effects on one picture. One whose mask or fire is missing is left out, and told. */
  const visualsOf = (picture: string): LivingVisual[] =>
    timeline.clips.flatMap((clip) => {
      if (clip.track !== "visual" || clip.picture !== picture) return [];
      const urls = [clip.mask, clip.art].map((ref) =>
        ref === undefined ? undefined : playable(clip.id, ref, TRACK_KINDS.picture)?.url,
      );
      const [mask, art] = urls;
      if (
        (clip.mask !== undefined && mask === undefined) ||
        (clip.art !== undefined && art === undefined)
      )
        return [];
      return [{ clip, mask, art }];
    });

  for (const clip of timeline.clips) {
    switch (clip.track) {
      case "picture": {
        const found = playable(clip.id, clip.ref, TRACK_KINDS.picture);
        if (found === undefined) break;
        const { id, url, media, asset } = found;
        const layers = asset.stack?.map((layer) => ({ ...layer, url: urlOf(layer.file) }));
        pictures.set(clip.id, {
          id,
          url,
          media: layers === undefined ? media : { ...media, stack: asset.stack },
          layers,
          camera: asset.camera,
          visuals: visualsOf(clip.id),
          living:
            timeline.clips.some((one) => one.track === "visual" && one.picture === clip.id) ||
            asset.stack?.some((layer) => layer.ground !== undefined) === true,
          talks: asset.talks,
          foeSlot: clip.foeSlot,
        });
        break;
      }
      case "ambience":
      case "music":
      case "effects": {
        const found = playable(clip.id, clip.ref, TRACK_KINDS[clip.track]);
        if (found !== undefined) {
          sounds.set(clip.id, { id: found.id, url: found.url, media: found.media });
        }
        break;
      }
      case "dialogue":
        lines.set(clip.id, line(clip));
        break;
      case "tower": {
        // A piece with no older word goes by its asset's id.
        const found = atomic(clip.id, clip.ref, TRACK_KINDS.tower);
        if (found !== undefined) cues.set(clip.id, found.asset.cue ?? found.id);
        break;
      }
      case "mouth": {
        const mood = options.mood === undefined ? clip.mood : options.mood || undefined;
        const found = resolveSpeaker(library, { character: clip.character, mood }, options);
        for (const message of found.issues) {
          issues.push({ clipId: clip.id, code: "STAGE_CHARACTER", message });
        }
        if (found.speaker !== undefined) speakers.set(clip.id, found.speaker);
        break;
      }
      case "camera":
      case "visual":
        break;
    }
  }
  // The portrait comes over the scene only for somebody who is not in it (decision 0006).
  for (const clip of clipsOn(timeline, "mouth")) {
    const spoken = clipsOn(timeline, "dialogue").find((other) => other.id === clip.follows);
    if (spoken === undefined) continue;
    for (const picture of picturesDuring(timeline, spoken)) {
      const found = placedMouth(library, pictures.get(picture.id)?.talks, clip.character);
      if (found === undefined) continue;
      speakers.delete(clip.id);
      faces.set(picture.id, (faces.get(picture.id) ?? new Map()).set(clip.character, found));
    }
  }
  return { pictures, sounds, lines, speakers, faces, cues, issues };
}

/** Resolves an optional runtime foe independently of `castTimeline` so mid-beat swaps never restart audio or clocks. */
export function castFoe(
  foe: StageFoe | undefined,
  library: StageLibrary,
  options: PlanOptions = {},
): { readonly foe?: ResolvedFoe | undefined; readonly issues: readonly CastIssue[] } {
  if (foe === undefined) return { issues: [] };
  const issues: CastIssue[] = [];
  const problems: string[] = [];
  const found = resolveAsset(library, foe.ref, options, problems);
  for (const message of problems) issues.push({ clipId: foe.id, code: "STAGE_ASSET", message });
  if (found === undefined) return { issues };
  const { id, asset } = found;
  if (asset.type !== "atomic" || asset.kind !== "image") {
    const what = asset.type === "atomic" ? asset.kind : asset.type;
    issues.push({
      clipId: foe.id,
      code: "STAGE_ASSET",
      message: `stage-player: foe \`${id}\` is a ${what}, not image.`,
    });
    return { issues };
  }
  if (asset.file === undefined) {
    issues.push({
      clipId: foe.id,
      code: "STAGE_ASSET",
      message: `stage-player: foe image \`${id}\` has no file to play.`,
    });
    return { issues };
  }
  const url = library.resolveUrl?.(asset.file) ?? asset.file;
  return {
    foe: {
      id: foe.id,
      assetId: id,
      url,
      file: asset.file,
      effects: asset.foeEffects ?? [],
    },
    issues,
  };
}

/** The stage channel a track's bed belongs to. */
export const BED_CHANNEL = { ambience: "ambient", music: "music" } as const satisfies Partial<
  Record<Track, string>
>;
