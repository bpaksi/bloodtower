import {
  type BeatLookup,
  beatsFrom,
  positionAt,
  type RuntimePack,
  type TowerCommand,
  type TowerLights,
  type TowerStep,
  towerPlan,
} from "@dark-tower/pack-core";
import { DEFAULT_TOWER_VOLUME } from "../../engine/loops/session/sound.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { towerLost, towerReady } from "../../engine/loops/session/tower.ts";
import type { HostLogger } from "../log/hostLog.ts";
import type { BloodtowerTower } from "../tower/host.ts";
import {
  type LightName,
  type LightStyle,
  type LightsNow,
  lightsParams,
  namedLights,
} from "../tower/lights.ts";

/*
 * The Tower during a beat (#1325). The host resolves a beat and holds the list of what its Tower
 * clips do; the TV only says when the beat began. Each clip is sent once, at its time, and only
 * while the Tower may play: never after a restart, never twice, never late, and never tried again.
 * What a clip lit goes back to what it was.
 *
 * The list lives here, in memory. It is no part of the game's state or its log, so a Continue or a
 * replay sends nothing.
 */

/** A clip that is later than this is left out: it would no longer fit its picture. */
export const CLIP_LATE_MS = 1_000;
/** The TV may wait for its pictures. After this the clock starts without its word. */
export const START_WAIT_MS = 5_000;

/** Runs `fire` after `ms`. Returns a function that cancels it. */
export type StageTimer = (fire: () => void, ms: number) => () => void;

export type StageOn = {
  readonly seq: number;
  readonly beat: string;
  /** The timeline it is, or null. */
  readonly timeline: string | null;
  readonly manifest: RuntimePack;
  /** The variant each pool gave, by the pool's id. */
  readonly picks: Readonly<Record<string, string>>;
};

type Stage = StageOn & {
  readonly lookup: BeatLookup;
  /** When it began on the TV, by the host's clock. */
  beganAt: number | null;
  /** The TV said that it came to its end. */
  ended: boolean;
};

type List = {
  readonly seq: number;
  readonly beat: string;
  readonly gameId: string | null;
  readonly steps: readonly TowerStep[];
  next: number;
  over: boolean;
  /** One of its clips went out, so the moment was heard or seen. */
  sent: boolean;
  cancel?: (() => void) | undefined;
};

/** One moment has its own voice: its beat has a Tower clip that plays (Bob, 2026-12-24). */
type Note = { readonly seq: number; readonly used: Set<string> };

type Refusal = "ended" | "not-now" | "late" | "same" | "changed";

/** The screens a game is under way on. On any other one its beat's list is over. */
const GAME_SCREENS: readonly string[] = ["setup", "play", "pause", "piece-check", "tower-wake"];

/** The Tower is linked and ready, the table plays with it, and nothing is asked of it now. */
export const towerMayPlay = (state: ShellState, tower: Pick<BloodtowerTower, "snapshot">) =>
  state.towerLinked &&
  !state.towerWithout &&
  state.towerChoice !== "without" &&
  state.enter === null &&
  state.reconnect === null &&
  state.pause?.cause !== "tower-lost" &&
  state.facing.confirmed &&
  towerReady(state.tower) &&
  // The state follows the Tower a moment later.
  towerReady(tower.snapshot());

const towerGone = (state: ShellState): boolean =>
  !state.towerLinked ||
  state.towerWithout ||
  state.towerChoice === "without" ||
  towerLost(state.tower);

export type StageTowerOptions = {
  tower: Pick<BloodtowerTower, "snapshot" | "lights" | "playClip">;
  state: () => ShellState;
  gameId: () => string | null;
  /** How long the TV shows a picture after it should (the table's TV delay). */
  delayMs: () => number;
  now: () => number;
  log: HostLogger;
  timer?: StageTimer | undefined;
};

const plainTimer: StageTimer = (fire, ms) => {
  const handle = setTimeout(fire, ms);
  handle.unref?.();
  return () => clearTimeout(handle);
};

export const createStageTower = (options: StageTowerOptions) => {
  const { tower, log, now } = options;
  const timer = options.timer ?? plainTimer;
  let stage: Stage | null = null;
  let list: List | null = null;
  let startWait: (() => void) | undefined;
  /** The night is over, or the host closes: nothing goes to the Tower any more. */
  let closed = false;
  const notes = new Map<string, Note>();
  /** The lights beats changed: what each showed before, and what it was given. */
  let held = new Map<LightName, { was: LightStyle | undefined; set: LightStyle }>();
  /** A `rotation*` sequence stays lit until all is put out. These are the lights from before it. */
  let glow: LightsNow | null = null;

  // One command of a beat at a time, so what the lights were is always known before the next.
  let tail: Promise<void> = Promise.resolve();
  let working = 0;
  const inTurn = (job: () => Promise<void>): Promise<void> => {
    working += 1;
    tail = tail
      .then(job)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        log.error("stage-tower", message.trim() === "" ? "A beat's Tower clip failed." : message);
      })
      .finally(() => {
        working -= 1;
      });
    return tail;
  };

  const mayPlay = () => !closed && towerMayPlay(options.state(), tower);

  const shows = (lights: LightsNow, wanted: ReadonlyMap<LightName, LightStyle>) =>
    [...wanted].every(([name, style]) => lights.get(name) === style);

  /** Puts back what the beats lit, as far as it still shows what they set. */
  const putBack = async (allowed: () => boolean): Promise<void> => {
    if (glow !== null) {
      const before = glow;
      const end = await tower.playClip<Refusal>(
        "lighting.all-off",
        {},
        () => (allowed() ? undefined : "not-now"),
        log,
      );
      glow = null;
      if (end !== "ok") {
        held = new Map();
        return;
      }
      const lit = new Map<LightName, LightStyle>();
      for (const [name, style] of before) {
        const was = held.has(name) ? held.get(name)?.was : style;
        if (was !== undefined && was !== "off") lit.set(name, was);
      }
      held = new Map();
      if (lit.size === 0) return;
      await tower.playClip<Refusal>(
        "lighting.set",
        lightsParams(lit),
        (lights) =>
          !allowed() ? "not-now" : lights !== undefined && shows(lights, lit) ? "same" : undefined,
        log,
      );
      return;
    }
    // Another command can change the lights while this one waits. Then it is worked out again.
    for (let look = 0; look < 3 && held.size > 0; look += 1) {
      const current = tower.lights();
      const back = new Map<LightName, LightStyle>();
      const set = new Map<LightName, LightStyle>();
      for (const [name, light] of held) {
        if (current !== undefined && current.get(name) !== light.set) continue;
        back.set(name, light.was ?? "off");
        set.set(name, light.set);
      }
      if (back.size === 0) break;
      const end = await tower.playClip<Refusal>(
        "lighting.set",
        lightsParams(back),
        (lights) => {
          if (!allowed()) return "not-now";
          if (lights === undefined) return undefined;
          if (!shows(lights, set)) return "changed";
          return shows(lights, back) ? "same" : undefined;
        },
        log,
      );
      if (end !== "changed") break;
    }
    held = new Map();
  };

  const sendClip = async (own: List, step: TowerStep & { do: "send" }, dueAt: number) => {
    const command: TowerCommand = step.command;
    const wanted =
      command.capabilityId === "lighting.set"
        ? namedLights(command.params as TowerLights)
        : undefined;
    // The lights of the clip before this one go back in the same command.
    const next = new Map<LightName, LightStyle>();
    if (wanted) {
      for (const [name, light] of held) next.set(name, light.was ?? "off");
      for (const [name, style] of wanted) next.set(name, style);
    }
    let before: LightsNow | undefined;
    const end = await tower.playClip<Refusal>(
      command.capabilityId,
      wanted ? lightsParams(next) : { ...command.params },
      (lights) => {
        before = lights;
        if (own.over) return "ended";
        if (!mayPlay()) return "not-now";
        if (now() > dueAt + CLIP_LATE_MS) return "late";
        return wanted && lights !== undefined && shows(lights, next) ? "same" : undefined;
      },
      log,
    );
    if (end === "late") {
      log.warn(
        "stage-tower-late",
        `Beat ${own.beat}: the Tower was busy, so clip ${step.clip} was left out.`,
      );
      return;
    }
    if (end === "ended" || end === "not-now" || end === "not-ready" || end === "changed") {
      log.debug("stage-tower-skip", `Beat ${own.beat}: clip ${step.clip} was not sent (${end}).`);
      return;
    }
    if (end === "same") {
      log.debug("stage-tower-same", `Beat ${own.beat}: clip ${step.clip} changes no light.`);
    }
    if (end === "ok") own.sent = true;
    if (command.capabilityId === "lighting.sequence") {
      // It ends by itself. The `rotation*` ones do not.
      if (String(command.params.sequence).startsWith("rotation")) glow = before ?? new Map();
      return;
    }
    if (!wanted) return;
    // A command that failed may have been written all the same, so its lights are kept too.
    const after = new Map<LightName, { was: LightStyle | undefined; set: LightStyle }>();
    for (const [name, style] of wanted) {
      const first = held.get(name);
      const was = first ? first.was : before?.get(name);
      if (was !== style) after.set(name, { was, set: style });
    }
    held = after;
  };

  const stopList = () => {
    if (!list) return;
    list.over = true;
    list.cancel?.();
    list.cancel = undefined;
    // Nothing of it was heard, so the moment has no voice of its own after all.
    if (!list.sent && notes.get(list.beat)?.seq === list.seq) notes.delete(list.beat);
    list = null;
  };

  /** The list is over. `allowed` says whether the lights may still come back. */
  const end = (allowed: () => boolean): Promise<void> => {
    stopList();
    if (working === 0 && held.size === 0 && glow === null) return tail;
    return inTurn(async () => {
      if (allowed()) return putBack(allowed);
      held = new Map();
      glow = null;
    });
  };

  const playNext = (own: List): void => {
    const beganAt = stage?.beganAt;
    if (own.over || beganAt === null || beganAt === undefined) return;
    const step = own.steps[own.next];
    if (!step) {
      stopList();
      return;
    }
    own.next += 1;
    const dueAt = beganAt + step.atMs;
    own.cancel = timer(
      () => {
        own.cancel = undefined;
        void inTurn(async () => {
          if (own.over) return;
          if (own.gameId !== options.gameId()) {
            stopList();
            return;
          }
          if (step.do === "restore") await putBack(mayPlay);
          else if (!mayPlay()) {
            log.debug("stage-tower-skip", `Beat ${own.beat}: clip ${step.clip}, no Tower to play.`);
          } else if (now() > dueAt + CLIP_LATE_MS) {
            log.warn(
              "stage-tower-late",
              `Beat ${own.beat}: the Tower was busy, so clip ${step.clip} was left out.`,
            );
          } else await sendClip(own, step, dueAt);
        }).then(() => playNext(own));
      },
      Math.max(0, dueAt - now()),
    );
  };

  const began = () => {
    startWait?.();
    startWait = undefined;
    if (!stage || stage.beganAt !== null) return;
    stage.beganAt = now();
    if (list) playNext(list);
  };

  /** Everything the beat and the ones its endings lead to send, each once, in order. */
  const stepsOf = (on: Stage): TowerStep[] => {
    if (on.timeline === null) return [];
    const drawn: BeatLookup = (id) => {
      let asset = on.lookup(id);
      for (let hop = 0; hop < 8 && asset?.type === "pool"; hop += 1) {
        const pick = on.picks[id];
        if (pick === undefined) return undefined;
        id = pick;
        asset = on.lookup(id);
      }
      return asset;
    };
    const { keptVolume } = options.state();
    const steps: TowerStep[] = [];
    let beganMs = 0;
    for (const ref of beatsFrom(on.lookup, on.timeline)) {
      const timeline = on.lookup(ref);
      if (timeline?.type !== "timeline") continue;
      const plan = towerPlan(timeline, drawn, {
        volume: keptVolume ?? DEFAULT_TOWER_VOLUME,
        delayMs: options.delayMs(),
      });
      for (const step of plan.steps) steps.push({ ...step, atMs: step.atMs + beganMs });
      for (const skip of plan.skipped) {
        if (skip.why === "drums") {
          log.debug("stage-tower-drums", `Beat ${on.beat}: ${skip.ref} moves drums, not played.`);
        } else {
          log.warn("stage-tower-cue", `Beat ${on.beat}: ${skip.ref} is nothing the Tower does.`);
        }
      }
      beganMs += timeline.durationMs;
    }
    return steps.sort((a, b) => a.atMs - b.atMs);
  };

  return {
    /**
     * A new beat went to the TV. `made` names every beat of the step it came from. What the beat
     * before it lit comes back first; `settled` waits for that.
     */
    begin: (on: StageOn, made: readonly string[]): void => {
      void end(mayPlay);
      startWait?.();
      startWait = undefined;
      for (const beat of made) notes.delete(beat);
      const { assets } = on.manifest;
      const next: Stage = {
        ...on,
        lookup: (id) => (Object.hasOwn(assets, id) ? assets[id] : undefined),
        beganAt: null,
        ended: false,
      };
      stage = next;
      if (closed || on.timeline === null) return;
      // A page that takes no word of its start, or no TV at all, must not hold the Tower back.
      startWait = timer(began, START_WAIT_MS);
      const steps = stepsOf(next);
      if (!steps.some((step) => step.do === "send")) return;
      list = {
        seq: on.seq,
        beat: on.beat,
        gameId: options.gameId(),
        steps,
        next: 0,
        over: false,
        sent: false,
      };
      notes.set(on.beat, { seq: on.seq, used: new Set() });
    },

    /** The TV says that the beat `seq` began. Only the first word for the beat on now counts. */
    started: (seq: number): void => {
      if (stage?.seq !== seq || stage.beganAt !== null) return;
      began();
    },

    /** The TV says that the beat `seq` came to its end. */
    ended: (seq: number): void => {
      if (stage?.seq === seq) stage.ended = true;
    },

    /** No beat is on: the stories changed, or another game takes the stage. */
    clear: (): void => {
      startWait?.();
      startWait = undefined;
      stage = null;
      notes.clear();
      void end(mayPlay);
    },

    /**
     * After every step, before anything is sent for it. Ends the list when the game it belongs to
     * does, or when the Tower goes. `calls` says that a connect or a calibration is about to go out.
     */
    afterStep: (before: ShellState, after: ShellState, calls: boolean): void => {
      if (after.sessionEnded) {
        closed = true;
        startWait?.();
        startWait = undefined;
        notes.clear();
        void end(() => false);
        return;
      }
      if (towerGone(after)) {
        void end(() => false);
        return;
      }
      if (calls) {
        // The step itself says that the Tower is asked for something, so the state before it counts.
        const might = towerMayPlay(before, tower);
        void end(() => !closed && might && towerReady(tower.snapshot()));
        return;
      }
      if (list && (list.gameId !== options.gameId() || !GAME_SCREENS.includes(after.screen))) {
        void end(mayPlay);
      }
      if (!GAME_SCREENS.includes(after.screen)) notes.clear();
    },

    /** This engine cue is left out: its moment's beat plays its own Tower clip. */
    leavesOut: (cue: { capabilityId: string; beats?: readonly string[] | undefined }): boolean => {
      if (!cue.beats || !mayPlay()) return false;
      const key = `${cue.capabilityId} ${cue.beats.join(" ")}`;
      for (const beat of cue.beats) {
        const note = notes.get(beat);
        if (!note || note.used.has(key)) continue;
        note.used.add(key);
        return true;
      }
      return false;
    },

    /** Something of a beat is with the Tower, or about to be put back. */
    busy: () => working > 0,
    settled: () => tail,

    /** Where the beat on the TV is, or null with none. `elapsedMs` is null before it began. */
    now: (): {
      seq: number;
      beat: string;
      /** The timeline the endings have led to, or null for a beat that is none. */
      ref: string | null;
      elapsedMs: number | null;
      /** How far into `ref`. */
      ms: number | null;
      ended: boolean;
    } | null => {
      if (!stage) return null;
      const { seq, beat, timeline, beganAt, ended, lookup } = stage;
      const elapsedMs = beganAt === null ? null : Math.max(0, now() - beganAt);
      const at =
        timeline === null || elapsedMs === null
          ? undefined
          : positionAt(lookup, timeline, elapsedMs);
      return {
        seq,
        beat,
        ref: at?.ref ?? timeline,
        elapsedMs,
        ms: at?.ms ?? null,
        ended: at?.ended ?? ended,
      };
    },

    /** The host closes, or the next night starts. Nothing more is sent. */
    close: (): Promise<void> => {
      closed = true;
      startWait?.();
      startWait = undefined;
      stopList();
      return tail;
    },
  };
};
export type StageTower = ReturnType<typeof createStageTower>;
