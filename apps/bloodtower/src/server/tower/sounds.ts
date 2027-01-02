import { GAME_START_SOUND, VOLUME_TEST_SOUND } from "../../engine/loops/session/sound.ts";
import type { HostLogger } from "../log/hostLog.ts";
import type { BloodtowerTower } from "./host.ts";
import { LEVEL_SPACING_MS } from "./volumeTest.ts";

type PressedSound = {
  source: "startup" | "settings" | "opening";
  volume: number;
  deviceId: string;
};
type SoundResult = "ok" | "failed" | "unanswered";
const RESPONSE_MS = 5_000;

/**
 * One physical speaker. A press can finish for the player before the executor has
 * given up on the write. Keep the physical lock until its terminal result, including
 * the possible tail of a late sample. Never schedule a second write.
 */
export const createPressedSounds = (options: {
  tower: BloodtowerTower;
  log: HostLogger;
  beforeTower: () => Promise<void> | undefined;
  allowed: (press: PressedSound) => boolean;
  queue: (task: () => void) => void;
  finish: (press: PressedSound, result: SoundResult) => void;
  refresh: () => void;
  holdMs?: number;
}) => {
  const { tower, log, queue } = options;
  let active: PressedSound | null = null;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const start = (press: PressedSound, stillHere: () => boolean = () => true) => {
    const { deviceId, volume, source } = press;
    const preview = source !== "opening";
    const soundIndex = preview ? VOLUME_TEST_SOUND : GAME_START_SOUND;
    const current = () => active === press && !expired && !closed;
    active = press;
    expired = false;
    log.info("tower-sound-press", `${source} #${soundIndex}@${volume}`, { device: deviceId });
    timer = setTimeout(
      () =>
        queue(() => {
          if (!current()) return;
          expired = true;
          log.error(
            "tower-command-failed",
            `No response to #${soundIndex} after ${RESPONSE_MS}ms. Nothing was retried.`,
          );
          options.finish(press, "unanswered");
        }),
      RESPONSE_MS,
    );
    const send = async (): Promise<SoundResult> => {
      const wait = options.beforeTower();
      if (wait) await wait;
      const allowed = () => current() && stillHere() && options.allowed(press);
      if (!allowed()) {
        log.warn("tower-sound-stale", `Skipped #${soundIndex} after its press expired.`);
        return "failed";
      }
      if (tower.runSound) return tower.runSound(soundIndex, volume, allowed, log);
      return tower.runCapability("sound.play-stateful", { soundIndex, volume }, log);
    };
    const terminal = (result: SoundResult) =>
      queue(() => {
        if (closed || active !== press) return;
        clearTimeout(timer);
        const hold = preview && result === "ok" ? (options.holdMs ?? LEVEL_SPACING_MS) : 0;
        log.info(
          "tower-sound-result",
          `#${soundIndex} ${result}, late=${expired}, estimated hold=${hold}ms`,
        );
        const release = () => {
          if (closed || active !== press) return;
          log.info(
            "tower-sound-release",
            `Released #${soundIndex} after ${hold}ms estimated hold.`,
          );
          active = null;
          if (expired) options.refresh();
          else {
            if (result === "unanswered")
              log.error("tower-command-failed", `The Tower did not confirm #${soundIndex}.`);
            options.finish(press, result);
          }
        };
        if (hold > 0) timer = setTimeout(() => queue(release), hold);
        else release();
      });
    void send().then(terminal, (error: unknown) => {
      log.error("tower-command-failed", `Sound #${soundIndex} failed: ${String(error)}`);
      terminal("failed");
    });
  };

  return {
    start,
    active: () => active,
    waiting: () => active !== null && !expired,
    cancel: () => {
      clearTimeout(timer);
      active = null;
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      active = null;
    },
  };
};
