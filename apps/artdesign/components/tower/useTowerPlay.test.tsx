// @vitest-environment jsdom
// A beat's Tower clips from the player's clock (#1339): when each is asked for, in which order, and
// that a rest goes out whenever the beat stops.
import type { RuntimeAsset, Timeline } from "@dark-tower/pack-core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PAGE } from "../../lib/recovery.ts";
import { TOWER_SETTINGS, type TowerView } from "../../lib/tower-view.ts";
import { type TowerPlay, towerNote, useTowerPlay } from "./useTowerPlay.ts";

const cue = (tower: unknown) => ({ type: "atomic", kind: "tower_cue", tower }) as RuntimeAsset;
const assets: Record<string, RuntimeAsset> = {
  wolves: cue({ kind: "sound", sound: 74 }),
  doors: cue({
    kind: "lights",
    lights: { doorway: [{ position: "north", level: "top", style: "flicker" }] },
  }),
};
const timeline = {
  type: "timeline",
  durationMs: 5000,
  clips: [
    { id: "a", track: "tower", ref: "wolves", startMs: 1000, durationMs: 1000 },
    { id: "b", track: "tower", ref: "doors", startMs: 2000, durationMs: 3000 },
  ],
} as unknown as Timeline;

class Stream {
  static last: Stream;
  onmessage: ((event: { data: string }) => void) | null = null;
  close() {}
  constructor(readonly url: string) {
    Stream.last = this;
  }
}
let asked: { at: number; body: Record<string, unknown> }[];
let refuse: boolean;
let play: TowerPlay;
const notice = vi.fn();
function Player() {
  play = useTowerPlay({ timeline, lookup: (id) => assets[id], onNotice: notice });
  return null;
}
const view = (change: Partial<TowerView> = {}): TowerView => ({
  step: "ready",
  since: 0,
  settings: TOWER_SETTINGS,
  practice: true,
  playing: null,
  ...change,
});
const say = (change: Partial<TowerView> = {}) =>
  act(async () => Stream.last.onmessage?.({ data: JSON.stringify(view(change)) }));
let from: number;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  from = Date.now();
  asked = [];
  refuse = false;
  notice.mockReset();
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      asked.push({ at: Date.now() - from, body: JSON.parse(String(init.body)) });
      return refuse
        ? Response.json({ error: { code: "GF_TOWER", message: "No." } }, { status: 409 })
        : Response.json({});
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The player reports 20 times a second, from `ms` for `long`. */
const run = async (ms: number, long: number) => {
  for (let at = 0; at <= long; at += 50) {
    play.time(ms + at);
    await vi.advanceTimersByTimeAsync(50);
  }
};
const said = () =>
  asked.flatMap(({ at, body }) =>
    body.action === "alive" ? [] : [`${body.action}${body.clip ? ` ${body.clip}` : ""} ${at}`],
  );

it("sends each clip at its time, and rests after the end", async () => {
  render(<Player />);
  await say();
  play.begin(0);
  await run(0, 5000);
  play.end(5000);
  await vi.advanceTimersByTimeAsync(500);
  expect(said()).toEqual(["play 0", "send a 1000", "send b 2000", "restore 5000", "finish 5050"]);
  expect(asked.every(({ body }) => body.window === PAGE)).toBe(true);
  expect(asked.filter(({ body }) => body.action === "alive").length).toBeGreaterThanOrEqual(4);
  // The due time is on the server's own clock, as both are on one Mac.
  expect(asked.find(({ body }) => body.clip === "a")?.body.dueAt).toBe(from + 1000);
});

it("adds the delay once, and goes on for as long after the end", async () => {
  render(<Player />);
  await say({ settings: { delayMs: 500, volume: 1 } });
  play.begin(0);
  await run(0, 4950);
  play.end(5000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(said()).toEqual(["play 0", "send a 1500", "send b 2500", "restore 5500", "finish 5500"]);
  expect(asked.find(({ body }) => body.clip === "a")?.body.command).toMatchObject({
    params: { soundIndex: 74, volume: 1 },
  });
});

it("ends with a beat that was made shorter while it played", async () => {
  render(<Player />);
  await say({ settings: { delayMs: 200, volume: 1 } });
  play.begin(0);
  await run(0, 2450);
  play.end(2500);
  await vi.advanceTimersByTimeAsync(5000);
  expect(said()).toEqual(["play 0", "send a 1200", "send b 2200", "finish 2700"]);
});

it("rests at once on Stop, and sends nothing more", async () => {
  render(<Player />);
  await say();
  play.begin(0);
  await run(0, 1900);
  play.rest();
  await run(1950, 2000);
  play.end(5000);
  await vi.advanceTimersByTimeAsync(3000);
  expect(said()).toEqual(["play 0", "send a 1000", "rest 1950"]);
});

it("lights at once what should be on where Play begins, and takes no older time for it", async () => {
  render(<Player />);
  await say();
  play.begin(3000);
  // The player's last word from before the jump.
  play.time(400);
  await run(3000, 100);
  expect(said()).toEqual(["play 0", "send b 0"]);
  expect(asked.find(({ body }) => body.clip === "b")?.body.dueAt).toBe(from);
});

it("plays on a slow computer, whose first word comes late", async () => {
  render(<Player />);
  await say();
  play.begin(0);
  // The last word from before the jump, and then one picture a second.
  play.time(4000);
  for (let at = 900; at < 3000; at += 1000) {
    await vi.advanceTimersByTimeAsync(at === 900 ? 900 : 1000);
    play.time(at);
  }
  await vi.advanceTimersByTimeAsync(500);
  expect(said()).toEqual(["play 0", "send a 1000", "send b 2000"]);
});

it("asks nothing without a Tower, and leaves one that comes during the beat for the next Play", async () => {
  render(<Player />);
  await say({ step: "off" });
  play.begin(0);
  await run(0, 1500);
  await say();
  await run(1550, 1000);
  expect(asked).toEqual([]);
});

it("stops when the server says another window plays", async () => {
  render(<Player />);
  await say();
  play.begin(0);
  const mine = Number(asked[0]?.body.run ?? 0);
  await run(0, 200);
  const number = mine || Number(asked[0]?.body.run);
  await say({ playing: { window: PAGE, run: number, kind: "beat" } });
  await run(250, 500);
  await say({ playing: { window: "other", run: 1, kind: "beat" } });
  await run(800, 2000);
  expect(said()).toEqual(["play 0"]);
  expect(towerNote(view({ playing: { window: "other", run: 1, kind: "beat" } }))).toBe(
    "Playing in another window",
  );
  expect(towerNote(view({ step: "off" }))).toBe("Skipped: no Tower connected");
  expect(towerNote(view())).toBeUndefined();
});

it("tells a failure once for each Play, and rests when it goes away", async () => {
  const shown = render(<Player />);
  await say();
  refuse = true;
  play.begin(0);
  await run(0, 2500);
  expect(notice).toHaveBeenCalledTimes(1);
  shown.unmount();
  await vi.advanceTimersByTimeAsync(3000);
  expect(said().at(-1)).toMatch(/^rest/);
});
