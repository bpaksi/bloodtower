"use client";

import {
  beatsFrom,
  type Pool,
  type Presentation,
  positionAt,
  type RuntimeAsset,
  type RuntimePack,
  type Timeline,
} from "@dark-tower/pack-core";
import {
  planAsset,
  type StageErrorCode,
  type StageLibrary,
  StagePlayer,
} from "@dark-tower/stage-player";
import type { StageBeatView } from "bloodtower-protocols";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { reportAudioStartRefused } from "../../lib/audio/audioError.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";
import {
  type StageTimelineNow,
  setRoomBed,
  setStageLine,
  setStageTimeline,
} from "./stageTimeline.ts";

/*
 * The Story board's StagePlayer (#956): the host resolves each engine beat against the bound
 * story's compiled pack and puts it on the board view (`stage`); this plays it on the persistent
 * backdrop, ambient, music and stage channels, with transitions, bed ducking and lip-sync. The
 * pack's manifest is fetched once per pack from the host's pack route, and media resolve to
 * `/packs/<id>/media/<file>`.
 *
 * The board draws narration captions itself, so the stage's library carries no caption text (no
 * second copy on screen). A beat that is a timeline (#1295) says which line is on, and the board
 * draws that one (`stageTimeline.ts`). A tower cue is not sent: the board is display only and nothing physical
 * happens on its own (Tower safety); the host plays tower effects from the engine. Every error is
 * logged with its code, and the host's echo toasts it (decision 0003).
 */

/** Default base-pack URL for the ink bats' flight paths (`data.bats`, #1364). */
const BASE_BATS_CONFIG_URL = "/packs/base/media/media/base/assets/bats/bats.json";

export const STAGE_MANIFEST_LOAD = "stage-manifest-load";

/**
 * Active v4.1 art-frame slot registered by `BoardFrame` (#1056). When present, `StageLayer`
 * portals its `StagePlayer` directly inside the 1312x738 bronze frame instead of behind the full
 * viewport, without mounting a second `StagePlayer` or interrupting audio.
 */
let stageSlot: HTMLElement | null = null;
const slotListeners = new Set<() => void>();

export function registerStageSlot(element: HTMLElement | null): void {
  if (stageSlot === element) return;
  stageSlot = element;
  for (const listener of slotListeners) listener();
}

export function unregisterStageSlot(element: HTMLElement | null): void {
  if (!element || stageSlot !== element) return;
  stageSlot = null;
  for (const listener of slotListeners) listener();
}

const subscribeStageSlot = (listener: () => void) => {
  slotListeners.add(listener);
  return () => {
    slotListeners.delete(listener);
  };
};
const getStageSlot = () => stageSlot;
const getServerStageSlot = () => null;

/** Compiled pack manifest + library currently loaded by `StageLayer`, shared with `BoardBackdropV4` (#1365). */
export type LoadedStagePack = {
  readonly packId: string;
  readonly manifest: RuntimePack;
  readonly library: StageLibrary;
};

let loadedStagePack: LoadedStagePack | null = null;
const loadedPackListeners = new Set<() => void>();

export function setLoadedStagePack(next: LoadedStagePack | null): void {
  if (loadedStagePack === next) return;
  loadedStagePack = next;
  for (const listener of loadedPackListeners) listener();
}

const subscribeLoadedStagePack = (listener: () => void) => {
  loadedPackListeners.add(listener);
  return () => {
    loadedPackListeners.delete(listener);
  };
};

/** Returns the story pack already loaded by `StageLayer` when it matches `packId`. */
export function useLoadedStagePack(packId: string | null): LoadedStagePack | null {
  const current = useSyncExternalStore(
    subscribeLoadedStagePack,
    () => loadedStagePack,
    () => null,
  );
  return packId !== null && current?.packId === packId ? current : null;
}

/**
 * What plays inside the bronze frame now (#1365): the stage's beat, and each living picture a panel
 * draws (#1403). The backdrop behind the frame rests while there is one.
 */
const playingNow = new Set<symbol>();
const STAGE_BEAT = Symbol("stage beat");
const stagePlayingListeners = new Set<() => void>();

const changePlaying = (change: () => void): void => {
  const before = playingNow.size > 0;
  change();
  if (playingNow.size > 0 === before) return;
  for (const listener of stagePlayingListeners) listener();
};

export function setStagePlaying(playing: boolean): void {
  changePlaying(() => {
    if (playing) playingNow.add(STAGE_BEAT);
    else playingNow.delete(STAGE_BEAT);
  });
}

/** One more picture plays inside the frame. The answer ends it. */
export function holdStagePlaying(): () => void {
  const own = Symbol("living picture");
  changePlaying(() => playingNow.add(own));
  return () => changePlaying(() => playingNow.delete(own));
}

export const isStagePlaying = (): boolean => playingNow.size > 0;

export const subscribeStagePlaying = (listener: () => void) => {
  stagePlayingListeners.add(listener);
  return () => {
    stagePlayingListeners.delete(listener);
  };
};

export function useStagePlaying(): boolean {
  return useSyncExternalStore(subscribeStagePlaying, isStagePlaying, () => false);
}

type Loaded = { packId: string; manifest: RuntimePack } | null;

const withoutCaptionText = (
  assets: Readonly<Record<string, RuntimeAsset>>,
): Record<string, RuntimeAsset> =>
  Object.fromEntries(
    Object.entries(assets).map(([id, asset]) => [
      id,
      asset.type === "atomic" && asset.kind === "caption" ? { ...asset, text: undefined } : asset,
    ]),
  );

/**
 * One black dot over the whole stage: a held picture of the beat before would be drawn for nobody.
 * Every library has it, because it is still on the stage as the beat after it comes on. No pack can
 * have an asset of this name: `#` is not in the grammar of an id.
 */
export const PANEL_COVER = "#panel-cover";
/** The cover alone, for a beat the story binds nothing to. */
const COVER_BEAT = "#panel-beat";
const BLACK =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9'/%3E%3C/svg%3E";

/** The library a compiled pack gives the StagePlayer, with its media on the host's pack route. */
export const stageLibraryFor = (
  packId: string,
  manifest: RuntimePack,
  origin: string = pageServerOrigin(),
): StageLibrary => {
  const resolveUrl = (file: string) =>
    file === BLACK
      ? file
      : `${origin}/packs/${encodeURIComponent(packId)}/media/${file
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`;
  const batsAsset = manifest.assets["data.bats"];
  const batsUrl =
    batsAsset?.type === "atomic" && batsAsset.file !== undefined
      ? resolveUrl(batsAsset.file)
      : `${origin}${BASE_BATS_CONFIG_URL}`;
  return {
    assets: {
      ...withoutCaptionText(manifest.assets),
      [PANEL_COVER]: { type: "atomic", kind: "image", file: BLACK },
    },
    characters: manifest.characters,
    batsUrl,
    resolveUrl,
  };
};

/** A pool that can only give `ref` (or nothing, for an empty draw). */
const onlyPool = (ref: string | null, base?: Pool): Pool => ({
  type: "pool",
  refs: ref ? [ref] : [],
  mode: base?.mode ?? "shuffle-bag",
  replace: base?.replace ?? false,
});

/**
 * The library with the host's draws pinned (ADR 0005): each pool the host drew for this beat
 * holds only the variant it gave, and each speaker's portrait, mouth set and anchor only the ones
 * it chose for their mood. The StagePlayer then plays exactly the host's picks; it never draws
 * from a fresh bag, so a pool cycles on screen as it does on the host.
 */
export const pinnedStageLibrary = (
  library: StageLibrary,
  picks: StageBeatView["picks"],
): StageLibrary => {
  const assets: Record<string, RuntimeAsset> = { ...library.assets };
  for (const [poolId, ref] of Object.entries(picks.assets)) {
    const pool = Object.hasOwn(assets, poolId) ? assets[poolId] : undefined;
    if (pool?.type === "pool") assets[poolId] = onlyPool(ref, pool);
  }
  const characters: Record<string, { presentation: Presentation }> = {
    ...(library.characters ?? {}),
  };
  for (const [id, chosen] of Object.entries(picks.characters)) {
    const character = Object.hasOwn(characters, id) ? characters[id] : undefined;
    if (!character) continue;
    const original = character.presentation;
    const slots = {
      portrait: onlyPool(chosen.portrait, original.default.portrait),
      mouths: onlyPool(chosen.mouths, original.default.mouths),
      anchor: onlyPool(chosen.anchor, original.default.anchor),
    };
    const moods: Record<string, typeof slots> = {};
    for (const more of [chosen, ...(chosen.moods ?? [])]) {
      if (more.mood === null) continue;
      moods[more.mood] = {
        portrait: onlyPool(more.portrait, original.default.portrait),
        mouths: onlyPool(more.mouths, original.default.mouths),
        anchor: onlyPool(more.anchor, original.default.anchor),
      };
    }
    const unmoody = chosen.moods?.find((more) => more.mood === null);
    // A mood with its own portrait stays a mood (so the player does not mark it fallen back).
    const ownMood =
      chosen.mood !== null &&
      Object.hasOwn(original.moods, chosen.mood) &&
      original.moods[chosen.mood]?.portrait !== undefined;
    characters[id] = {
      ...character,
      presentation:
        chosen.moods === undefined
          ? {
              default: slots,
              moods: ownMood && chosen.mood !== null ? { [chosen.mood]: slots } : {},
            }
          : {
              // Several moods in one timeline: each has the picks the host made for it.
              default:
                unmoody === undefined
                  ? slots
                  : {
                      portrait: onlyPool(unmoody.portrait, original.default.portrait),
                      mouths: onlyPool(unmoody.mouths, original.default.mouths),
                      anchor: onlyPool(unmoody.anchor, original.default.anchor),
                    },
              moods,
            },
    };
  }
  return { ...library, assets, characters };
};

const lookupIn =
  (library: StageLibrary) =>
  (id: string): RuntimeAsset | undefined =>
    Object.hasOwn(library.assets, id) ? library.assets[id] : undefined;

/** The assets an asset plays, itself among them. */
const hasVoice = (assets: Readonly<Record<string, RuntimeAsset>>, ref: string): boolean => {
  const asset = Object.hasOwn(assets, ref) ? assets[ref] : undefined;
  if (asset?.type === "atomic") return asset.kind === "voice";
  return asset?.type === "composite" && (asset.layers.voice ?? asset.layers.speaker) !== undefined;
};

/**
 * The library for the heroes' first arrival as day 1 opens (#1183): the scene without the steps that
 * speak, because the opening has just said them. A scene that only speaks is left as it is. A
 * timeline loses its lines and their mouths in the same way, and so does every one its ending leads to.
 */
export const silentArrivalLibrary = (library: StageLibrary, ref: string | null): StageLibrary => {
  const chain =
    ref !== null && Object.hasOwn(library.assets, ref) ? library.assets[ref] : undefined;
  if (ref !== null && chain?.type === "timeline") {
    const assets: Record<string, RuntimeAsset> = { ...library.assets };
    let changed = false;
    for (const id of beatsFrom(lookupIn(library), ref)) {
      const beat = assets[id];
      if (beat?.type !== "timeline") continue;
      const clips = beat.clips.filter(
        (clip) => clip.track !== "dialogue" && clip.track !== "mouth",
      );
      if (clips.length === 0 || clips.length === beat.clips.length) continue;
      assets[id] = { ...beat, clips };
      changed = true;
    }
    return changed ? { ...library, assets } : library;
  }
  if (ref === null || chain?.type !== "chain") return library;
  const steps = chain.steps.filter((step) => !hasVoice(library.assets, step.ref));
  if (steps.length === 0) return library;
  return { ...library, assets: { ...library.assets, [ref]: { ...chain, steps } } };
};

/**
 * The beats whose pictures a panel draws in its own place: the Tomb's view, the Tower's, or a
 * battle (`roomPicture.ts`). The stage plays their sound and lines only, so no scene is drawn twice.
 */
export const drawnByPanel = (beat: string): boolean =>
  /^(dungeon|tower)\./.test(beat) ||
  ["finale.approach", "battle.start", "boss.reveal", "boss.phase_change"].includes(beat);

/**
 * A panel's beat as the stage plays it: black in place of the pictures of a timeline, and of every one
 * its endings lead to. The black lies behind the panel that draws them, and lets the picture before it
 * go. A beat of steps, or one with nothing bound, begins with a step of black that takes no time.
 */
export const soundOnlyBeat = (
  library: StageLibrary,
  ref: string | null,
): { library: StageLibrary; ref: string } => {
  const assets: Record<string, RuntimeAsset> = { ...library.assets };
  const start = ref === null ? undefined : planAsset(library, ref).timeline?.id;
  if (ref === null || start === undefined) {
    const asset = ref !== null && Object.hasOwn(assets, ref) ? assets[ref] : undefined;
    const cover = { ref: PANEL_COVER, transition: "cut" as const, durationMs: 0 };
    assets[COVER_BEAT] =
      asset?.type === "chain"
        ? { ...asset, steps: [cover, ...asset.steps] }
        : {
            type: "chain",
            steps: ref === null ? [cover] : [cover, { ref, transition: "cut" as const }],
          };
    return { library: { ...library, assets }, ref: COVER_BEAT };
  }
  for (const id of beatsFrom(lookupIn(library), start)) {
    const beat = assets[id];
    if (beat?.type !== "timeline") continue;
    assets[id] = {
      ...beat,
      clips: [
        {
          id: PANEL_COVER,
          track: "picture",
          ref: PANEL_COVER,
          startMs: 0,
          durationMs: beat.durationMs,
        },
        ...beat.clips.filter(
          ({ track }) =>
            track !== "picture" && track !== "camera" && track !== "visual" && track !== "mouth",
        ),
      ],
    };
  }
  return { library: { ...library, assets }, ref };
};

/** What the board needs to know of the timeline that plays now. */
const nowOf = (seq: number, timeline: Timeline): StageTimelineNow => {
  const { clips } = timeline;
  return {
    seq,
    lines: clips.some((clip) => clip.track === "dialogue"),
    picture: clips.some((clip) => clip.track === "picture" && clip.ref !== PANEL_COVER),
    line: null,
  };
};

/**
 * What the board needs to know of the beat on stage, when it is a timeline. A page that opens late
 * asks for the one the endings have led to by then.
 */
export const timelineNow = (
  library: StageLibrary,
  stage: Pick<StageBeatView, "seq" | "ref">,
  elapsedMs = 0,
): StageTimelineNow | null => {
  const plan = stage.ref === null ? undefined : planAsset(library, stage.ref);
  if (plan?.timeline === undefined) return null;
  const at = positionAt(lookupIn(library), plan.timeline.id, elapsedMs);
  return nowOf(stage.seq, at?.timeline ?? plan.timeline.timeline);
};

/** An ambience or a music on the stage. */
export type StageBed = {
  readonly id: string;
  /** It goes on from a beat before, or belongs to steps: the player keeps it from beat to beat. */
  readonly kept: boolean;
  /** Heard now: not one that is still to come, that ended, or that fades out. */
  readonly sounds: boolean;
};

/**
 * The ambiences and musics each step of a beat brings, in order. A timeline has no steps: its beds play
 * in elements of their own.
 */
export const stepBedsOf = (
  library: StageLibrary,
  ref: string | null,
): readonly (readonly string[])[] =>
  ref === null
    ? []
    : planAsset(library, ref).steps.map(({ ambient, music }) =>
        [ambient, music].flatMap((media) => media?.id ?? []),
      );

/**
 * Whether a room's bed sounds now, and which of the beds on the stage are a room's. A bed is a room's
 * when a panel's beat brought it, and it stays so under every later beat that lets it sound on. A beat
 * whose own steps have brought the same sound by now (`brought`) takes it over: a road's becomes the
 * Tomb's.
 */
export const roomBedsNow = (
  held: ReadonlyMap<string, boolean>,
  beat: string,
  beds: readonly StageBed[],
  brought: readonly string[] = [],
): { held: ReadonlyMap<string, boolean>; sounds: boolean } => {
  const now = new Map<string, boolean>();
  let sounds = false;
  for (const bed of beds) {
    const before = brought.includes(bed.id) ? undefined : held.get(bed.id);
    const room = (bed.kept ? before : undefined) ?? drawnByPanel(beat);
    // One that fades out has no say over one of the same sound that is heard.
    if (bed.sounds || (bed.kept && !now.has(bed.id))) now.set(bed.id, room);
    else if (!now.has(bed.id) && before !== undefined) now.set(bed.id, before);
    if (bed.sounds && room) sounds = true;
  }
  return { held: now, sounds };
};

const BEDS = ["ambient", "ambience", "music"]
  .map((channel) => `audio[data-channel="${channel}"]`)
  .join(", ");
/** From one beat to the next a bed changes its element, which takes a moment to start. */
const BED_GAP_MS = 300;

/** Rests the TV's own bed while one of a room sounds on `layer`, by what its elements really do. */
const watchRoomBeds = (
  layer: HTMLElement,
  /** The beat last given to the player, which may still be on the one before it. */
  given: () => { readonly beat: string; readonly steps: readonly (readonly string[])[] } | null,
): (() => void) => {
  let held: ReadonlyMap<string, boolean> = new Map();
  let gap: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    const player = layer.querySelector<HTMLElement>("[data-stage-player]")?.dataset;
    const beat = player?.beat ?? "";
    const beds = [...layer.querySelectorAll<HTMLAudioElement>(BEDS)].map((audio) => ({
      id: audio.dataset.assetId ?? "",
      kept: audio.dataset.status !== undefined,
      sounds: audio.dataset.status !== "fading-out" && !audio.paused && audio.error === null,
    }));
    const latest = given();
    // Only the steps up to the one that plays: a sound still to come is not this beat's yet.
    const brought =
      latest?.beat === beat ? latest.steps.slice(0, Number(player?.step ?? -1) + 1).flat() : [];
    const next = roomBedsNow(held, beat, beds, brought);
    held = next.held;
    if (next.sounds) {
      clearTimeout(gap);
      gap = undefined;
      setRoomBed(true);
    } else gap ??= setTimeout(() => setRoomBed(false), BED_GAP_MS);
  };
  const seen = new MutationObserver(look);
  seen.observe(layer, {
    childList: true,
    subtree: true,
    attributeFilter: ["data-status", "data-beat", "data-step"],
  });
  // These do not bubble, but they can be caught on the way down.
  const events = ["play", "pause", "ended", "error"] as const;
  for (const event of events) layer.addEventListener(event, look, true);
  look();
  return () => {
    seen.disconnect();
    for (const event of events) layer.removeEventListener(event, look, true);
    clearTimeout(gap);
    setRoomBed(false);
  };
};

export const logStageError = (
  message: string,
  code: StageErrorCode | typeof STAGE_MANIFEST_LOAD,
) => {
  // The next beat took a sound off the stage before it started: the player already moved on, so
  // nothing is lost (decision 0003: an expected, fully recovered outcome is a debug line).
  if (code === "STAGE_MEDIA_PLAY" && /removed from the document/i.test(message)) {
    void reportPageLog({ level: "debug", code: "stage-media-replaced", message, source: "board" });
    return;
  }
  // A blocked autoplay is the board's audio-start refusal: one code, one toast, one log line.
  if (code === "STAGE_MEDIA_PLAY") {
    reportAudioStartRefused(new Error(message));
    return;
  }
  void reportPageLog({
    // A TV that cannot keep up draws less sharp. That is worth a line, not a toast.
    level: code === "STAGE_SLOW" ? "warn" : "error",
    code: code.toLowerCase().replaceAll("_", "-"),
    message,
    source: "board",
  });
};

export function StageLayer({
  stage,
  muted,
  onMoment,
}: {
  stage: StageBeatView | null;
  muted?: boolean;
  /** The beat `seq` began to show, or came to its end. A page that joins it late says no start. */
  onMoment?: (moment: "started" | "ended", seq: number) => void;
}) {
  const packId = stage?.packId ?? null;
  const [loaded, setLoaded] = useState<Loaded>(null);

  useEffect(() => {
    if (!packId || loaded?.packId === packId) return;
    let live = true;
    const url = `${pageServerOrigin()}/packs/${encodeURIComponent(packId)}/manifest.json`;
    fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        const manifest = (await response.json()) as RuntimePack;
        if (live) setLoaded({ packId, manifest });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        logStageError(`The stage could not load pack ${packId}: ${message}`, STAGE_MANIFEST_LOAD);
      });
    return () => {
      live = false;
    };
  }, [packId, loaded?.packId]);

  const library = useMemo(
    () => (loaded ? stageLibraryFor(loaded.packId, loaded.manifest) : null),
    [loaded],
  );

  useEffect(() => {
    if (!loaded || !library) return;
    setLoadedStagePack({ packId: loaded.packId, manifest: loaded.manifest, library });
  }, [loaded, library]);

  // One library per beat, stable while that beat shows (a new library replays the beat).
  const seq = stage?.seq ?? null;
  const picks = stage?.picks ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seq` names the beat; `picks` is its data.
  const pinned = useMemo(() => {
    if (!library || !stage || !picks) return null;
    const own = stage.context.game_start ? silentArrivalLibrary(library, stage.ref) : library;
    const mine = pinnedStageLibrary(own, picks);
    return drawnByPanel(stage.beat)
      ? soundOnlyBeat(mine, stage.ref)
      : { library: mine, ref: stage.ref };
  }, [library, seq]);

  const activeStageBeat =
    stage !== null && stage.ref !== null && pinned !== null && loaded?.packId === stage.packId;
  useEffect(() => {
    if (!activeStageBeat || seq === null) {
      setStagePlaying(false);
      return;
    }
    setStagePlaying(true);
    return () => setStagePlaying(false);
  }, [activeStageBeat, seq]);

  // Only the first view of a beat says whether it is already under way. This page plays it from
  // there, plus what it spends loading; on a page that has the beat, a later clock changes nothing.
  const met = useRef<{ seq: number; atMs: number; elapsedMs: number | undefined } | null>(null);
  if (!stage) met.current = null;
  else if (met.current?.seq !== stage.seq) {
    met.current = {
      seq: stage.seq,
      atMs: performance.now(),
      elapsedMs: stage.clock?.elapsedMs,
    };
  }
  const elapsedNow = () => {
    const { elapsedMs, atMs } = met.current ?? {};
    return elapsedMs === undefined || atMs === undefined
      ? undefined
      : elapsedMs + performance.now() - atMs;
  };

  // Before the browser draws, so nothing of the beat before shows under this one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `elapsedNow` is read as the beat comes on, and not again.
  useLayoutEffect(() => {
    if (!pinned || seq === null) return;
    setStageTimeline(timelineNow(pinned.library, { seq, ref: pinned.ref }, elapsedNow()));
    return () => setStageTimeline(null);
  }, [pinned, seq]);

  const [layerNode, setLayerNode] = useState<HTMLElement | null>(null);
  const given = useRef<{ beat: string; steps: readonly (readonly string[])[] } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `pinned` is made anew for each beat.
  useLayoutEffect(() => {
    given.current =
      stage && pinned ? { beat: stage.beat, steps: stepBedsOf(pinned.library, pinned.ref) } : null;
  }, [pinned]);
  useEffect(
    () => (layerNode ? watchRoomBeds(layerNode, () => given.current) : undefined),
    [layerNode],
  );

  const slot = useSyncExternalStore(subscribeStageSlot, getStageSlot, getServerStageSlot);

  if (!stage || !pinned || loaded?.packId !== stage.packId) return null;
  const layer = (
    <div
      ref={setLayerNode}
      className={slot ? "bt-stage-layer bt-stage-layer--framed" : "bt-stage-layer"}
      data-beat={stage.beat}
      data-binding={stage.binding ?? ""}
    >
      <StagePlayer
        library={pinned.library}
        beat={{
          id: stage.beat,
          ref: pinned.ref ?? undefined,
          key: stage.seq,
          elapsedMs: elapsedNow(),
        }}
        seed={`${stage.packId}:${stage.seq}`}
        variant={0}
        muted={muted}
        cameraMoves
        onError={logStageError}
        onBeatStart={() => onMoment?.("started", stage.seq)}
        onBeatEnd={() => {
          setStagePlaying(false);
          onMoment?.("ended", stage.seq);
        }}
        onTimeline={(now) => {
          setStageTimeline(now === undefined ? null : nowOf(stage.seq, now.timeline));
        }}
        onLine={(line) => {
          const caption = line?.captionId && loaded.manifest.assets[line.captionId];
          setStageLine(
            stage.seq,
            caption && caption.type === "atomic" ? (caption.text ?? null) : null,
          );
        }}
        onTowerCue={(cue) => {
          void reportPageLog({
            level: "debug",
            code: "stage-tower-cue",
            message: `Beat ${stage.beat} asked for tower cue ${cue}; the board does not drive the tower.`,
            source: "board",
          });
        }}
      />
    </div>
  );
  return slot ? createPortal(layer, slot) : layer;
}
