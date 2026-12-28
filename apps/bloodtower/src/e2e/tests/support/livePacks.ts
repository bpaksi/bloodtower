import type { Page } from "@playwright/test";
import { editedPacks } from "./packs.ts";

/*
 * The fixture with living rooms (#1409, #1411, #1412): each Tomb and Tower moment bound to a
 * timeline with a picture, a sound and a place for a foe, and a transparent foe for every level.
 * No pack has these yet, so a spec that wants them compiles its own copy.
 */

const LONG_MS = 60_000;

const room = (painting: string, ambience: string) => ({
  type: "timeline",
  durationMs: LONG_MS,
  clips: [
    {
      id: "p1",
      track: "picture",
      ref: painting,
      startMs: 0,
      durationMs: LONG_MS,
      foeSlot: { anchor: { x: 0.5, y: 0.9 }, scale: 0.7 },
    },
    { id: "move", track: "camera", picture: "p1", fit: true, move: "push-in" },
    { id: "mist", track: "visual", picture: "p1", kind: "mist" },
    { id: "bed", track: "ambience", ref: ambience, startMs: 0, durationMs: LONG_MS },
  ],
  ending: { kind: "loop" },
});

/** It opens on a wide picture, and the tall Warden comes after. */
const arrival = {
  type: "timeline",
  durationMs: LONG_MS,
  clips: [
    { id: "p1", track: "picture", ref: "painting.ch2-the-keep", startMs: 0, durationMs: 1_000 },
    { id: "p2", track: "picture", ref: "live.tall-warden", startMs: 1_000, durationMs: 59_000 },
    { id: "bed", track: "ambience", ref: "amb.wild", startMs: 0, durationMs: LONG_MS },
  ],
  ending: { kind: "loop" },
};

const ROOMS = {
  "live.corridor": room("painting.ch2-the-keep", "amb.wild"),
  "live.trap": room("painting.trap-pit", "amb.wild"),
  "live.basement": room("painting.keep-crypt~ahead-corridor", "amb.forest"),
  "live.main": room("painting.ch2-the-keep", "amb.mountains"),
  "live.arrival": arrival,
  "live.warden-1": room("foe.warden~phase-1", "amb.wild"),
  "live.warden-2": room("foe.warden~phase-2", "amb.forest"),
  // Its own bed comes so late that the room's is all there is to hear.
  "live.victory": {
    type: "timeline",
    durationMs: LONG_MS,
    clips: [{ id: "bed", track: "ambience", ref: "amb.wild", startMs: 50_000, durationMs: 10_000 }],
  },
  // Steps, the last of which brings the very sound the basement has.
  "live.victory-steps": {
    type: "chain",
    steps: [
      { ref: "bd.wild", transition: "cut", durationMs: 10_000 },
      { ref: "amb.forest", transition: "cut" },
    ],
  },
} as const;

const BOUND: readonly { beat: string; scope?: Record<string, string>; ref: keyof typeof ROOMS }[] =
  [
    { beat: "dungeon.enter", ref: "live.corridor" },
    { beat: "dungeon.corridor", ref: "live.corridor" },
    { beat: "dungeon.trap", ref: "live.trap" },
    { beat: "tower.door", scope: { phase: "basement" }, ref: "live.basement" },
    { beat: "tower.door", scope: { phase: "main" }, ref: "live.main" },
    { beat: "battle.victory", ref: "live.victory" },
    { beat: "tower.warden.arrive", ref: "live.arrival" },
    { beat: "boss.reveal", scope: { boss: "warden" }, ref: "live.warden-1" },
    { beat: "boss.phase_change", scope: { boss: "warden", phase: "2" }, ref: "live.warden-2" },
  ];

/** The chapter opens as a timeline, and the Tomb after it has steps with the same sound (`seq.dungeon`). */
const INTO_STEPS: typeof BOUND = [{ beat: "chapter.start", ref: "live.corridor" }];

export const livePacks = (bound = BOUND, unbound: readonly string[] = []) =>
  editedPacks(({ base, test: story }) => {
    const pack = story as unknown as {
      assets: Record<string, unknown>;
      beats: { id: string; beat: string; scope: object; pool: { refs: string[] } }[];
    };
    Object.assign(pack.assets, ROOMS);
    // As wide as it is high: taller than the TV's frame, so something of it must be cut.
    pack.assets["live.tall-warden"] = {
      type: "atomic",
      kind: "image",
      file: "assets/anchor.warden.png",
    };
    for (const level of [1, 2, 3, 4]) {
      pack.assets[`foe.level-${level}~cutout`] = {
        type: "atomic",
        kind: "image",
        file: "assets/anchor.warden.png",
      };
    }
    // The base pack binds these for every story.
    const shared = base as unknown as { beats: { beat: string }[] };
    shared.beats = shared.beats.filter((row) => !unbound.includes(row.beat));
    const own = new Set(bound.map((row) => row.beat));
    pack.beats = [
      ...pack.beats.filter((row) => !own.has(row.beat)),
      ...bound.map(({ beat, scope = {}, ref }, at) => ({
        id: `live-${at}`,
        beat,
        scope,
        pool: { refs: [ref] },
      })),
    ];
  });

/** A fight in the basement with no music of its own, which ends in steps. */
export const victoryOfStepsPacks = () =>
  livePacks(
    BOUND.map((row) =>
      row.beat === "battle.victory" ? { ...row, ref: "live.victory-steps" } : row,
    ),
    ["battle.start"],
  );

export const intoStepsPacks = () => livePacks(INTO_STEPS);

/**
 * A test browser has no graphics card, so a page must ask for its living pictures. It may refuse
 * every sound too: here a looping one plays silently, so the page can tell which beds sound.
 */
export const drawWithoutCard = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    Object.assign(window, { __btDrawWithoutCard: true });
    const { play, pause } = HTMLMediaElement.prototype;
    const on = new WeakSet<HTMLMediaElement>();
    const paused = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "paused");
    Object.defineProperty(HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get(this: HTMLMediaElement) {
        return this.loop ? !on.has(this) : paused?.get?.call(this);
      },
    });
    HTMLMediaElement.prototype.play = function () {
      if (!this.loop) return play.call(this);
      on.add(this);
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function () {
      if (!this.loop) pause.call(this);
      else if (on.delete(this)) this.dispatchEvent(new Event("pause"));
    };
  });
};

/**
 * The beds that sound on the board: the stage's by asset, and the TV's own signature bed, which plays
 * outside the page's elements. One at a time is the rule.
 */
export const beds = (board: Page) =>
  board.evaluate(() => [
    ...[
      ...document.querySelectorAll<HTMLAudioElement>(
        'audio:is([data-channel="ambient"], [data-channel="ambience"])',
      ),
    ]
      .filter((node) => node.dataset.status !== "fading-out" && !node.paused)
      .map((node) => node.dataset.assetId),
    ...(window.__btAudio?.bed ? ["signature"] : []),
  ]);

export const canvases = (board: Page) => board.locator(".bt-v4-art canvas").count();
