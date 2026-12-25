import {
  type BeatContext,
  beatsFrom,
  clipsOn,
  type RuntimeAsset,
  type RuntimePack,
  resolveBeat,
  resolveCharacterPresentation,
  selectFromPool,
  timelineRefs,
} from "@dark-tower/pack-core";
import type { StageBeatView } from "bloodtower-protocols";

type StageTransition = StageBeatView["transitions"][number];

/*
 * The Story board's Beat payload (#952). The engine emits `beat` effects with their runtime
 * context; this resolves each against the bound story's runtime pack (story bindings, then base,
 * `resolveBeat`) and flattens the chosen asset into what the board shows: the persistent
 * `backdrop`, `ambient` and `music` channels, and the `stage` (speaker with mood, portrait, mouths
 * and anchor; voice; sound; captions; tower cue), plus the transitions in order. Pool draws are the
 * presentation layer's (decision 0005): the seed, the pool and how many times this session drew
 * it, never a shared generator. URLs only; the board fetches the files from `/packs/<id>/media/`.
 */

const SEP = "\u001f";
const MAX_DEPTH = 8;
/** What `stageBeatSchema` allows. Past it the board would refuse the whole view, so it is cut here. */
const POOL_PICKS_MAX = 64;
const SPEAKERS_MAX = 8;
const MOODS_MAX = 8;

export type BeatInput = { beat: string; context: BeatContext };

export const mediaUrl = (packId: string, file: string): string =>
  `/packs/${encodeURIComponent(packId)}/media/${file.split("/").map(encodeURIComponent).join("/")}`;

type Flat = {
  backdrop: string | null;
  ambient: string | null;
  music: string | null;
  voice: string | null;
  sfx: string | null;
  towerCue: string | null;
  portrait: string | null;
  speaker: { character: string; mood?: string } | null;
  /** Every speaker in play order, one per character (the last mood wins). A timeline's have one
   * for each mood they speak in. */
  speakers: { character: string; mood?: string }[];
  captions: string[];
  transitions: StageTransition[];
  issues: string[];
  /** The timeline the beat is, once its pools are drawn. */
  timeline: string | null;
};

/** Walks one asset in play order; the last visual, bed and speaker win, captions add up. */
const flatten = (
  manifest: RuntimePack,
  ref: string,
  draw: (
    poolId: string,
    refs: readonly string[],
    mode?: "shuffle-bag" | "random",
  ) => string | undefined,
  out: Flat,
  depth = 0,
  seen: readonly string[] = [],
): void => {
  if (depth > MAX_DEPTH || seen.includes(ref)) {
    out.issues.push(`asset ${ref} nests too deep or loops`);
    return;
  }
  const asset: RuntimeAsset | undefined = Object.hasOwn(manifest.assets, ref)
    ? manifest.assets[ref]
    : undefined;
  if (!asset) {
    out.issues.push(`asset ${ref} is not in the pack`);
    return;
  }
  /** A layer's atomic: pools on the way are drawn (and so recorded), like the StagePlayer does. */
  const atomicOf = (id: string): string | null => {
    let current = id;
    for (let hop = 0; hop <= MAX_DEPTH; hop += 1) {
      const target = Object.hasOwn(manifest.assets, current) ? manifest.assets[current] : undefined;
      if (!target) {
        out.issues.push(`asset ${current} is not in the pack`);
        return null;
      }
      if (target.type !== "pool") return current;
      const picked = draw(`asset:${current}`, target.refs, target.mode);
      if (!picked) return null;
      current = picked;
    }
    out.issues.push(`asset ${id} nests too deep or loops`);
    return null;
  };
  const url = (id: string) => {
    const atomic = atomicOf(id);
    const target =
      atomic && Object.hasOwn(manifest.assets, atomic) ? manifest.assets[atomic] : undefined;
    return target?.type === "atomic" && target.file ? mediaUrl(manifest.id, target.file) : null;
  };
  const next = [...seen, ref];
  switch (asset.type) {
    case "atomic": {
      const file = asset.file ? mediaUrl(manifest.id, asset.file) : null;
      if (asset.kind === "image") out.backdrop = file;
      else if (asset.kind === "ambient") out.ambient = file;
      else if (asset.kind === "music") out.music = file;
      else if (asset.kind === "voice") out.voice = file;
      else if (asset.kind === "sfx") out.sfx = file;
      else if (asset.kind === "portrait") out.portrait = file;
      else if (asset.kind === "caption" && asset.text) out.captions.push(asset.text);
      else if (asset.kind === "tower_cue" && asset.cue) out.towerCue = asset.cue;
      return;
    }
    case "composite": {
      const { backdrop, speaker, voice, sfx, tower_cue } = asset.layers;
      if (backdrop) flatten(manifest, backdrop, draw, out, depth + 1, next);
      if (speaker) {
        out.speaker = speaker.mood
          ? { character: speaker.character, mood: speaker.mood }
          : { character: speaker.character };
        out.speakers = [
          ...out.speakers.filter((row) => row.character !== speaker.character),
          out.speaker,
        ];
      }
      if (voice) {
        const line = atomicOf(voice);
        const target =
          line && Object.hasOwn(manifest.assets, line) ? manifest.assets[line] : undefined;
        out.voice =
          target?.type === "atomic" && target.file ? mediaUrl(manifest.id, target.file) : null;
        // A voice's caption rides beside it (`<id>.caption`).
        const caption =
          line && Object.hasOwn(manifest.assets, `${line}.caption`)
            ? manifest.assets[`${line}.caption`]
            : undefined;
        if (caption?.type === "atomic" && caption.kind === "caption" && caption.text) {
          out.captions.push(caption.text);
        }
      }
      if (sfx) out.sfx = url(sfx);
      if (tower_cue) flatten(manifest, tower_cue, draw, out, depth + 1, next);
      return;
    }
    case "chain": {
      if (asset.ambient) out.ambient = url(asset.ambient);
      if (asset.music) out.music = url(asset.music);
      for (const step of asset.steps) {
        out.transitions.push(step.transition);
        flatten(manifest, step.ref, draw, out, depth + 1, next);
      }
      return;
    }
    case "pool": {
      const picked = draw(`asset:${ref}`, asset.refs, asset.mode);
      if (picked) flatten(manifest, picked, draw, out, depth + 1, next);
      return;
    }
    case "timeline": {
      // Only its draws and its missing pieces. The board plays the clips by their times, so what
      // shows at once on the view (captions, pictures, beds, the Tower cue) stays empty.
      if (depth > 0 && seen.some((id) => manifest.assets[id]?.type !== "pool")) {
        out.issues.push(`${ref} is a timeline inside another asset`);
        return;
      }
      out.timeline = ref;
      const lookup = (id: string) =>
        Object.hasOwn(manifest.assets, id) ? manifest.assets[id] : undefined;
      // Every beat its ending leads to plays without asking again, so all are drawn now.
      for (const beat of beatsFrom(lookup, ref)) {
        const each = lookup(beat);
        if (each?.type !== "timeline") continue;
        const { ending } = each;
        if (ending?.kind === "go-to" && lookup(ending.beat)?.type !== "timeline") {
          out.issues.push(`${beat} ends in ${ending.beat}, which is no beat of this pack`);
        }
        for (const id of timelineRefs(each)) atomicOf(id);
        for (const clip of clipsOn(each, "mouth")) {
          const known = out.speakers.some(
            (row) => row.character === clip.character && row.mood === clip.mood,
          );
          if (!known) out.speakers.push({ character: clip.character, mood: clip.mood });
        }
      }
      return;
    }
  }
};

/** The speaker's portrait, mouth set and anchor for their mood: story layer, then base. */
const speakerView = (
  manifest: RuntimePack,
  speaker: { character: string; mood?: string },
  draw: (
    poolId: string,
    refs: readonly string[],
    mode?: "shuffle-bag" | "random",
  ) => string | undefined,
  issues: string[],
  /** Not the first mood of this speaker in the beat, so it draws for itself. */
  further = false,
): {
  view: NonNullable<StageBeatView["stage"]["speaker"]>;
  refs: { portrait: string | null; mouths: string | null; anchor: string | null };
} | null => {
  const character = Object.hasOwn(manifest.characters, speaker.character)
    ? manifest.characters[speaker.character]
    : undefined;
  if (!character) {
    issues.push(`character ${speaker.character} is not in the pack`);
    return null;
  }
  const presentation = resolveCharacterPresentation(
    { story: character.presentation },
    speaker.mood,
  );
  if (!presentation) {
    issues.push(`character ${speaker.character} has no portrait, mouths or anchor`);
    return null;
  }
  const pick = (name: "portrait" | "mouths" | "anchor") => {
    const pool = presentation.slots[name];
    const own = further ? `:${speaker.mood ?? ""}` : "";
    return draw(`character:${speaker.character}:${name}${own}`, pool.refs, pool.mode) ?? null;
  };
  const refs = { portrait: pick("portrait"), mouths: pick("mouths"), anchor: pick("anchor") };
  const url = (id: string | null) => {
    if (!id) return null;
    const asset = Object.hasOwn(manifest.assets, id) ? manifest.assets[id] : undefined;
    return asset?.type === "atomic" && asset.file ? mediaUrl(manifest.id, asset.file) : null;
  };
  return {
    view: {
      character: speaker.character,
      name: character.name,
      mood: speaker.mood ?? null,
      portrait: url(refs.portrait),
      mouths: url(refs.mouths),
      anchor: url(refs.anchor),
    },
    refs,
  };
};

/** Context keys the board view may carry; flags stay on the host. */
const viewContext = (context: BeatContext): StageBeatView["context"] => {
  const { flags: _flags, ...rest } = context;
  return rest;
};

/**
 * Resolves beats for one session. `seed` is the game seed. Draw counts are per pool and live with
 * the resolver (the presentation layer), so the same pool does not repeat until it has cycled.
 */
export const createBeatResolver = (seed: string) => {
  const draws = new Map<string, number>();
  let serial = 0;
  const drawFrom = (poolId: string, refs: readonly string[], mode?: "shuffle-bag" | "random") => {
    const count = draws.get(poolId) ?? 0;
    draws.set(poolId, count + 1);
    return selectFromPool(
      { refs, ...(mode ? { mode } : {}) },
      { seed: `${seed}${SEP}stage`, poolId, drawCount: count },
    );
  };
  return {
    /**
     * The board payload for one beat, or a payload with `ref: null` when no binding matches (the
     * board keeps what it shows). `issues` lists assets that could not be shown; the caller logs
     * them (decision 0003).
     */
    resolve(
      manifest: RuntimePack,
      input: BeatInput,
    ): {
      view: StageBeatView;
      issues: string[];
      /** The timeline that plays, or null for a beat that is none. */
      timeline: string | null;
    } {
      serial += 1;
      const bindingKey = `${manifest.id}${SEP}${input.beat}`;
      const resolution = resolveBeat(manifest.beats, input.beat, input.context, {
        seed: `${seed}${SEP}beat`,
        drawCount: draws.get(bindingKey) ?? 0,
      });
      draws.set(bindingKey, (draws.get(bindingKey) ?? 0) + 1);
      // One draw per pool per beat, recorded: the board pins these picks so the StagePlayer plays
      // exactly what was drawn here, and never draws again from a fresh bag (ADR 0005).
      const drawn = new Map<string, string | undefined>();
      const draw = (poolId: string, refs: readonly string[], mode?: "shuffle-bag" | "random") => {
        if (!drawn.has(poolId)) drawn.set(poolId, drawFrom(poolId, refs, mode));
        return drawn.get(poolId);
      };
      const flat: Flat = {
        backdrop: null,
        ambient: null,
        music: null,
        voice: null,
        sfx: null,
        towerCue: null,
        portrait: null,
        speaker: null,
        speakers: [],
        captions: [],
        transitions: [],
        issues: [],
        timeline: null,
      };
      if (resolution?.ref) flatten(manifest, resolution.ref, draw, flat);
      const characters: StageBeatView["picks"]["characters"] = {};
      let speaker: StageBeatView["stage"]["speaker"] = null;
      for (const row of flat.speakers) {
        const before = characters[row.character];
        const seen = speakerView(manifest, row, draw, flat.issues, before !== undefined);
        if (!seen) continue;
        if (before) {
          const moods = [...(before.moods ?? []), { mood: row.mood ?? null, ...seen.refs }];
          if (moods.length <= MOODS_MAX) characters[row.character] = { ...before, moods };
          else flat.issues.push(`${row.character} speaks in more than ${MOODS_MAX + 1} moods`);
          continue;
        }
        if (Object.keys(characters).length >= SPEAKERS_MAX) {
          flat.issues.push(
            `more than ${SPEAKERS_MAX} speakers, so the board draws ${row.character}`,
          );
          continue;
        }
        characters[row.character] = { mood: row.mood ?? null, ...seen.refs };
        if (row.character === flat.speaker?.character) speaker = seen.view;
      }
      const assets: Record<string, string> = {};
      for (const [poolId, ref] of drawn) {
        if (!ref || !poolId.startsWith("asset:")) continue;
        if (Object.keys(assets).length < POOL_PICKS_MAX) {
          assets[poolId.slice("asset:".length)] = ref;
        } else {
          flat.issues.push(`more than ${POOL_PICKS_MAX} pools, so the board draws ${poolId}`);
        }
      }
      return {
        view: {
          seq: serial,
          packId: manifest.id,
          beat: input.beat,
          ref: resolution?.ref ?? null,
          layer: resolution?.layer ?? null,
          binding: resolution?.binding.id ?? null,
          context: viewContext(input.context),
          backdrop: flat.backdrop,
          ambient: flat.ambient,
          music: flat.music,
          stage: {
            speaker,
            portrait: flat.portrait,
            voice: flat.voice,
            sfx: flat.sfx,
            captions: flat.captions.slice(0, 8),
            towerCue: flat.towerCue,
          },
          transitions: flat.transitions.slice(0, 16),
          picks: { assets, characters },
        },
        issues: flat.issues,
        timeline: flat.timeline,
      };
    },
  };
};
