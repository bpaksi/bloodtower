// What a beat lights, and how that goes back (#1325, shared by the game and ArtDesign in #1339). It
// knows lights and nothing else: whoever plays the beat says whether something may still be sent.
import type { TowerCommand, TowerLights } from "@dark-tower/pack-core";
import type { ClipLane, ClipOutcome, PlayClip, TowerLog } from "./clipLane.ts";
import {
  type LightName,
  type LightStyle,
  type LightsNow,
  lightsParams,
  namedLights,
} from "./lights.ts";

/** A clip that is later than this is left out: it would no longer fit its picture. */
export const CLIP_LATE_MS = 1_000;

/** Why a clip was not sent: the caller's word, or lights that show what it wanted already. */
export type ClipRefusal = "ended" | "not-now" | "late";
type Refusal = ClipRefusal | "same" | "changed";

export type BeatLights = {
  /** Runs `job` after everything asked for before it. What it throws is logged. */
  inTurn: (job: () => Promise<void>) => Promise<void>;
  /** Sends one clip. `refuse` is asked as its command would start. Call it within `inTurn`. */
  sendClip: (
    command: TowerCommand,
    refuse: () => ClipRefusal | undefined,
  ) => Promise<ClipOutcome<Refusal>>;
  /** Puts back what the beats lit, as far as it still shows what they set. Within `inTurn`. */
  putBack: (allowed: () => boolean) => Promise<void>;
  /** Drops what was lit and sends nothing, as when the Tower is gone. */
  forget: () => void;
  /** Something a beat lit has not gone back yet. */
  lit: () => boolean;
  /** Something of a beat is with the Tower, or waits for it. */
  busy: () => boolean;
  settled: () => Promise<void>;
};

export const createBeatLights = <Log extends TowerLog>(options: {
  tower: { lights: ClipLane["lights"]; playClip: PlayClip<Log> };
  log: Log;
}): BeatLights => {
  const { tower, log } = options;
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

  const sendClip: BeatLights["sendClip"] = async (command, refuse) => {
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
        const why = refuse();
        if (why !== undefined) return why;
        return wanted && lights !== undefined && shows(lights, next) ? "same" : undefined;
      },
      log,
    );
    if (end !== "ok" && end !== "failed" && end !== "same") return end;
    if (command.capabilityId === "lighting.sequence") {
      // It ends by itself. The `rotation*` ones do not.
      if (String(command.params.sequence).startsWith("rotation")) {
        // What a beat lit itself is not from before it, and a second one keeps the first one's.
        glow ??= new Map([
          ...(before ?? []),
          ...[...held].map(([name, light]) => [name, light.was ?? "off"] as const),
        ]);
      }
      return end;
    }
    if (!wanted) return end;
    // A command that failed may have been written all the same, so its lights are kept too.
    const after = new Map<LightName, { was: LightStyle | undefined; set: LightStyle }>();
    for (const [name, style] of wanted) {
      const first = held.get(name);
      const was = first ? first.was : before?.get(name);
      if (was !== style) after.set(name, { was, set: style });
    }
    held = after;
    return end;
  };

  return {
    inTurn,
    sendClip,
    putBack,
    forget: () => {
      held = new Map();
      glow = null;
    },
    lit: () => held.size > 0 || glow !== null,
    busy: () => working > 0,
    settled: () => tail,
  };
};
