import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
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
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const boot = async (atVolume = false, realHold = atVolume) => {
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
  let pending: Promise<"ok" | "failed"> | undefined;
  const hold = () => {
    let answer!: () => void;
    pending = new Promise((resolve) => {
      answer = () => resolve("ok");
    });
    return () => {
      pending = undefined;
      answer();
    };
  };
  const told: string[] = [];
  const session = createCoreSession({
    previewHoldMs: realHold ? 4000 : 0,
    sessionId: "session-1",
    seed: "game-start",
    stories: [TEST_STORY],
    playContent: PROVING_GROUNDS_PLAY,
    packVersion: "0.1.0",
    store: createEventStore(opened.db),
    tower: {
      ...base,
      runCapability: (capabilityId, params, towerLog) => {
        if (capabilityId === "sound.play-stateful") {
          sounds.push(params.soundIndex);
          if (pending) return pending;
        }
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
  const second = await seat();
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
  const table = { session, mock, pad, second, act, sounds, logged, told, hold };
  if (atVolume) return table;
  await act("volume-1", "volume-play");
  if (realHold) await vi.advanceTimersByTimeAsync(4000);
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
  return table;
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

it("a live unanswered #95 leaves the opening clock and Skip usable before 30s", async () => {
  vi.useFakeTimers();
  const { session, act, hold, sounds, told } = await boot();
  const answer = hold();
  await act(...LAST);
  await vi.advanceTimersByTimeAsync(12000);
  await session.whenIdle();
  expect(session.state().openingIndex).toBeGreaterThan(0);
  expect(session.state().pause).toBeNull();
  expect(told).toEqual([
    expect.stringContaining("tower-command-failed: The Tower did not confirm"),
  ]);
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  expect(session.state().play).not.toBeNull();
  expect(sounds).toEqual([95]);
  answer();
  await vi.advanceTimersByTimeAsync(30000);
  expect(told).toHaveLength(1);
});

it.each(["reconnect", "go-on-without"])(
  "a real drop during #95 offers manual %s and never replays it",
  async (choice) => {
    const { session, act, hold, sounds, mock, pad, told } = await boot();
    const answer = hold();
    await act(...LAST);
    mock.loseConnection();
    session.syncTowerSnapshot();
    await session.whenIdle();
    expect(session.state().pause?.cause).toBe("tower-lost");
    expect(told[0]).toContain("tower-command-failed");
    const offers = session.projectDevice(pad).actions;
    const recovery = offers.find((a) => a.actionId === choice);
    expect(recovery?.open).toBe(true);
    answer();
    await act(recovery?.promptId ?? "", choice);
    if (choice === "reconnect") {
      expect(session.state().reconnect?.step).toBe("calibrate");
      await act("tower-calibrate", "tower-calibrate");
      session.syncTowerSnapshot();
      await session.whenIdle();
      expect(session.state().reconnect?.step).toBe("facing");
      await act("tower-facing-same", "tower-facing-same");
    }
    expect(session.state().pause).toBeNull();
    expect(session.state().openingIndex).toBe(0);
    expect(sounds).toEqual([95]);
  },
);

it.each(["before the answer", "during the playback hold"])(
  "a drop %s unlocks both iPads for a fresh startup preview after manual recovery",
  async (timing) => {
    vi.useFakeTimers();
    const { session, act, hold, sounds, mock, pad, second, told } = await boot(true);
    const answer = timing === "before the answer" ? hold() : undefined;
    await act("volume-1", "volume-play");
    await vi.advanceTimersByTimeAsync(1000);
    expect(session.projectDevice(second).gear?.volumeBusy).toBe(true);
    mock.loseConnection();
    session.syncTowerSnapshot();
    await session.whenIdle();
    expect(session.state().pause?.cause).toBe("tower-lost");
    expect(told).toEqual([expect.stringContaining("tower-command-failed")]);

    const reconnect = session.projectDevice(pad).actions.find((a) => a.actionId === "reconnect");
    expect(reconnect?.open).toBe(true);
    await act(reconnect?.promptId ?? "", "reconnect");
    await act("tower-calibrate", "tower-calibrate");
    session.syncTowerSnapshot();
    await session.whenIdle();
    await act("tower-facing-same", "tower-facing-same");
    expect(session.state().screen).toBe("pick-story");
    expect(session.projectDevice(pad).actions.find((a) => a.promptId === "volume-2")?.open).toBe(
      true,
    );
    // Neither a late answer nor the cancelled timer can reopen Keep or retry the sample.
    answer?.();
    await vi.advanceTimersByTimeAsync(60000);
    await session.whenIdle();
    expect(sounds).toEqual([58]);
    for (const device of [pad, second]) {
      const actions = session.projectDevice(device).actions;
      expect(actions.filter((a) => a.actionId === "volume-play" && a.open)).toHaveLength(3);
      expect(actions.find((a) => a.actionId === "volume-keep")?.open).toBe(false);
    }

    await act("volume-2", "volume-play");
    await vi.advanceTimersByTimeAsync(4000);
    await act("volume-keep", "volume-keep");
    expect(session.state().keptVolume).toBe(2);
    await act("continue-pick-story-test", "continue");
    expect(session.state().screen).toBe("game-settings");
    expect(sounds).toEqual([58, 58]);
  },
);

it("holds both iPads through acknowledgment and the estimated tail, including a queued story press", async () => {
  vi.useFakeTimers();
  const { session, pad, second, act, sounds } = await boot(true);
  const before = session.ackedFor(pad);
  session.act(pad, "volume-0", "volume-play", {});
  session.act(second, "volume-2", "volume-play", {});
  await session.whenIdle();
  expect(session.ackedFor(pad)).toBe(before + 1);
  await vi.advanceTimersByTimeAsync(3999);
  await act("volume-keep", "volume-keep");
  await act("continue-pick-story-test", "continue");
  expect(session.state().screen).toBe("pick-story");
  expect(session.state().keptVolume).toBeNull();
  expect(session.projectDevice(second).gear?.volumeBusy).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  await act("volume-keep", "volume-keep");
  expect(session.state().keptVolume).toBe(0);
  await act("continue-pick-story-test", "continue");
  expect(session.state().screen).toBe("game-settings");
  expect(sounds).toEqual([58]);
});

it("a missing response releases an explicit way out at 5s, and a late confirmation never enables Keep", async () => {
  vi.useFakeTimers();
  const { session, pad, second, act, hold, sounds, told } = await boot(true);
  const answer = hold();
  await act("volume-1", "volume-play");
  await vi.advanceTimersByTimeAsync(5000);
  expect(session.projectDevice(pad).gear).toMatchObject({ volumeFailed: true, volumeBusy: true });
  expect(told).toEqual([expect.stringContaining("tower-command-failed")]);
  session.act(second, "volume-0", "volume-play", {});
  await act("volume-keep", "volume-keep");
  expect(session.state().keptVolume).toBeNull();
  await act("volume-without", "go-on-without");
  expect(session.state().towerChoice).toBe("without");
  await act("continue-pick-story-test", "continue");
  expect(session.state().screen).toBe("game-settings");
  answer();
  await vi.advanceTimersByTimeAsync(10000);
  expect(session.state().keptVolume).toBeNull();
  expect(sounds).toEqual([58]);
});

it("settings failures clear the pick and only an owner can keep a confirmed matching level", async () => {
  vi.useFakeTimers();
  const { session, act, mock, sounds, second, told, pad, hold } = await boot(false, true);
  await act("gear", "open", { item: "volume" });
  mock.failNextSound();
  await act("gear", "pick", { volume: 0 });
  expect(session.state().gearPreviewVolume).toBeNull();
  expect(told[0]).toContain("tower-command-failed");
  const answer = hold();
  await act("gear", "pick", { volume: 0 });
  await vi.advanceTimersByTimeAsync(5000);
  expect(session.projectDevice(pad).gear?.previewVolume).toBeUndefined();
  await act("gear", "done");
  expect(session.state().gearPanel).toBeNull();
  answer();
  await vi.advanceTimersByTimeAsync(3999);
  await act("gear", "open", { item: "volume" });
  expect(session.state().gearPanel).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  await act("gear", "open", { item: "volume" });
  await act("gear", "pick", { volume: 0 });
  await vi.advanceTimersByTimeAsync(4000);
  session.act(second, "gear", "keep-volume", { volume: 0 });
  await act("gear", "keep-volume", { volume: 2 });
  expect(session.state().keptVolume).toBe(1);
  await act("gear", "keep-volume", { volume: 0 });
  expect(session.state().keptVolume).toBe(0);
  expect(session.projectDevice(pad).gear?.previewVolume).toBeUndefined();
  expect(sounds).toEqual([58, 58, 58]);
});

it("releases a dropped settings owner but holds the speaker until the sample ends", async () => {
  vi.useFakeTimers();
  const { session, act, sounds, second, pad } = await boot(false, true);
  await act("gear", "open", { item: "volume" });
  await act("gear", "pick", { volume: 2 });
  session.disconnect(pad);
  await vi.advanceTimersByTimeAsync(15);
  await session.whenIdle();
  expect(session.state().gearPanel).toBeNull();
  session.act(second, "gear", "open", { item: "volume" });
  await session.whenIdle();
  expect(session.state().gearPanel).toBeNull();
  await vi.advanceTimersByTimeAsync(4000);
  session.act(second, "gear", "open", { item: "volume" });
  await session.whenIdle();
  expect(session.state().gearOwner).toBe(second);
  expect(session.projectDevice(second).gear?.previewVolume).toBeUndefined();
  expect(sounds).toEqual([58]);
});
