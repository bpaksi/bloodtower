import { reportPageLog } from "../pageLog.ts";
import { reportAudioStartRefused } from "./audioError.ts";
import { readLevels } from "./levels.ts";
import { storyBoardAudio } from "./storyAudio.tsx";

/*
 * The blow of a battle round (#1403, Bob's ruling 7a): a recorded clash of swords, on the TV only.
 * The file is the web app's own (`public/sounds/`, CC0), so every story has it. It plays through the
 * board's sound switch, at the voice level the rest of the battle has.
 */

export const HIT_SOUND = "/sounds/battle-hit.wav";
/** The sound could not be fetched or read. The battle goes on without it. */
export const HIT_SOUND_LOST = "battle-hit-sound";
/** A clash later than this is not the blow on the TV any more. */
export const HIT_LATE_MS = 400;

export type HitKind = "won" | "lost";

/** The party's blow rings. The foe's is slower and duller, as a hit taken. */
const VOICES: Record<HitKind, { rate: number; gain: number; lowpassHz: number | null }> = {
  won: { rate: 0.86, gain: 0.9, lowpassHz: null },
  lost: { rate: 0.68, gain: 0.95, lowpassHz: 2_400 },
};
/** Narration speaks over the blow, so the blow steps back. */
const UNDER_VOICE = 0.35;

/** How loud a blow is: `volume` is the board's voice level, 0 to 1. */
export const hitGain = (kind: HitKind, volume: number, spoken: boolean): number =>
  VOICES[kind].gain * Math.min(1, Math.max(0, volume)) * (spoken ? UNDER_VOICE : 1);

let bytes: Promise<ArrayBuffer> | null = null;

const load = (): Promise<ArrayBuffer> => {
  bytes ??= fetch(HIT_SOUND).then((response) => {
    if (!response.ok) throw new Error(`${HIT_SOUND} answered ${response.status}`);
    return response.arrayBuffer();
  });
  return bytes;
};

const lost = (error: unknown): void => {
  // The next blow asks for it again.
  bytes = null;
  void reportPageLog({
    level: "error",
    code: HIT_SOUND_LOST,
    message: `The battle's hit sound did not play: ${error instanceof Error ? error.message : String(error)}`,
    source: "board",
  });
};

/** Fetches the sound as a battle opens, so the first blow has it. */
export const readyHitCue = (): void => {
  load().catch(lost);
};

/** Starts one blow on `context`, into `out`. */
export const scheduleHit = (
  context: BaseAudioContext,
  out: AudioNode,
  sound: AudioBuffer,
  kind: HitKind,
  level: number,
): void => {
  const { rate, lowpassHz } = VOICES[kind];
  const source = context.createBufferSource();
  source.buffer = sound;
  source.playbackRate.value = rate;
  const gain = context.createGain();
  gain.gain.value = level;
  if (lowpassHz === null) source.connect(gain);
  else {
    const dull = context.createBiquadFilter();
    dull.type = "lowpass";
    dull.frequency.value = lowpassHz;
    source.connect(dull);
    dull.connect(gain);
  }
  gain.connect(out);
  source.start();
};

/** A round's blow lands. A muted board has none. */
export const playHitCue = (kind: HitKind, volume: number, spoken: boolean): void => {
  const level = hitGain(kind, volume, spoken);
  if (level === 0) return;
  const asked = performance.now();
  const audio = storyBoardAudio(readLevels(window.localStorage));
  const played = audio.playCue((context, out) => {
    load()
      // Reading a sound uses its bytes up, so each blow reads a copy.
      .then((file) => context.decodeAudioData(file.slice(0)))
      .then((sound) => {
        const late = Math.round(performance.now() - asked);
        if (late <= HIT_LATE_MS) {
          scheduleHit(context, out, sound, kind, level);
          return;
        }
        void reportPageLog({
          level: "debug",
          code: "cue-dropped",
          message: `The battle's hit sound was dropped: it was ready ${late} ms after the blow.`,
          source: "board",
        });
      })
      .catch(lost);
  });
  if (!played) {
    reportAudioStartRefused(new Error("The hit sound could not play: this browser has no audio."));
  }
};
