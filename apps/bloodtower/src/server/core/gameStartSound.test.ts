import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { GAME_START_SOUND } from "../../engine/loops/session/sound.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { movesAtOnce } from "./movesKit.ts";
import { createCoreSession } from "./session.ts";

// CUE-001 (#1183): the Tower's Game Start sound is asked for once. When it fails, the iPad that
// pressed hears of it, nothing is sent again, and the opening plays.

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const boot = async () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-game-start-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const opened = openDatabase(join(dir, "session.sqlite"));
  cleanups.push(() => opened.close());
  createSessionStore(opened.db).saveRoster({
    sessionId: "session-1",
    packId: "test",
    packVersion: "0.1.0",
    startedWall: "2026-12-24T00:00:00.000Z",
    joinCode: "000000",
    devices: [],
    holdings: [],
  });
  const log = createHostLogger({ dataDir: dir, mirror: false });
  const logged: string[] = [];
  const spied = {
    ...log,
    error: (...args: Parameters<typeof log.error>) => {
      logged.push(`${args[0]}: ${args[1]}`);
      log.error(...args);
    },
  };
  const mock = createMockTower({ log: spied });
  const base = bloodtowerTowerFromMock(mock);
  const sounds: unknown[] = [];
  const told: string[] = [];
  const session = createCoreSession({
    sessionId: "session-1",
    seed: "game-start",
    stories: [TEST_STORY],
    playContent: PROVING_GROUNDS_PLAY,
    packVersion: "0.1.0",
    store: createEventStore(opened.db),
    tower: {
      ...base,
      runCapability: (capabilityId, params, towerLog) => {
        if (capabilityId === "sound.play-stateful") sounds.push(params.soundIndex);
        return base.runCapability(capabilityId, params, towerLog);
      },
    },
    clock: stepClock(),
    log: spied,
    onChange: () => {},
    onDeviceError: (device, code, message) => told.push(`${device} ${code}: ${message}`),
    graceMs: 10,
    waitTimer: movesAtOnce(),
    purseRevealMs: 0,
  });
  cleanups.push(() => session.cancelDisconnects());
  await session.whenIdle();
  const seat = async () => {
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    await session.whenIdle();
    if (!joined.ok) throw new Error("join refused");
    return joined.deviceId;
  };
  const pad = await seat();
  await seat();
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(pad, promptId, actionId, args);
    await session.whenIdle();
  };
  await act("base-board-done", "board-set-up");
  await act("tower-connect", "confirm");
  await act("tower-connect", "tower-connect");
  await act("tower-calibrate", "tower-calibrate");
  await act("tower-facing-light", "tower-light-side");
  await act("tower-facing-N", "tower-facing");
  await act("tower-list-done", "confirm");
  session.syncTowerSnapshot();
  await session.whenIdle();
  await act("volume-1", "volume-play");
  await act("volume-keep", "volume-keep");
  await act("continue-pick-story-test", "continue");
  await act("set-setting", "set", { settingId: "party-size", optionId: "n-1" });
  await act("continue-game-settings", "continue");
  await act("hero-hold", "take", { heroId: "hero-a" });
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act("spin-setup-starting-purse", "spin");
    else await act(`continue-setup-${step.id}`, "continue");
  }
  expect(session.state().setupSteps.at(-1)?.id).toBe("starting-purse");
  sounds.length = 0;
  logged.length = 0;
  told.length = 0;
  return { session, mock, pad, act, sounds, logged, told };
};

const LAST = ["continue-setup-starting-purse", "continue"] as const;

it("sounds the Tower once as the story starts, and tells nobody anything", async () => {
  const { session, act, sounds, logged, told } = await boot();
  await act(...LAST);
  await act(...LAST);
  expect(sounds).toEqual([GAME_START_SOUND]);
  expect(session.state().openingIndex).toBe(0);
  expect([logged, told]).toEqual([[], []]);
});

it("a failed sound is logged once, told to the iPad that pressed, and never sent again", async () => {
  const { session, mock, pad, act, sounds, logged, told } = await boot();
  mock.failNextSound();
  await act(...LAST);
  expect(sounds).toEqual([GAME_START_SOUND]);
  expect(logged.filter((line) => line.includes("sound.play-stateful failed"))).toHaveLength(1);
  expect(told).toEqual([
    `${pad} tower-command-failed: The Tower did not play its opening sound. Nothing was retried.`,
  ]);
  // The opening is on its first line, and the table can still end it.
  expect(session.state().openingIndex).toBe(0);
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  expect(session.state().play).not.toBeNull();
  // Day 1 has a sound of its own; the Game Start is not among what follows.
  expect(sounds.filter((sound) => sound === GAME_START_SOUND)).toHaveLength(1);
});
