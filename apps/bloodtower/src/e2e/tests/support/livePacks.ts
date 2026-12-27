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

const ROOMS = {
  "live.corridor": room("painting.ch2-the-keep", "amb.wild"),
  "live.trap": room("painting.trap-pit", "amb.wild"),
  "live.basement": room("painting.keep-crypt~ahead-corridor", "amb.forest"),
  "live.main": room("painting.ch2-the-keep", "amb.mountains"),
  "live.arrival": room("live.tall-warden", "amb.wild"),
  "live.warden-1": room("foe.warden~phase-1", "amb.wild"),
  "live.warden-2": room("foe.warden~phase-2", "amb.forest"),
} as const;

const BOUND: readonly { beat: string; scope?: Record<string, string>; ref: keyof typeof ROOMS }[] =
  [
    { beat: "dungeon.enter", ref: "live.corridor" },
    { beat: "dungeon.corridor", ref: "live.corridor" },
    { beat: "dungeon.trap", ref: "live.trap" },
    { beat: "tower.door", scope: { phase: "basement" }, ref: "live.basement" },
    { beat: "tower.door", scope: { phase: "main" }, ref: "live.main" },
    { beat: "tower.warden.arrive", ref: "live.arrival" },
    { beat: "boss.reveal", scope: { boss: "warden" }, ref: "live.warden-1" },
    { beat: "boss.phase_change", scope: { boss: "warden", phase: "2" }, ref: "live.warden-2" },
  ];

export const livePacks = () =>
  editedPacks(({ test: story }) => {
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
    const own = new Set(BOUND.map((row) => row.beat));
    pack.beats = [
      ...pack.beats.filter((row) => !own.has(row.beat)),
      ...BOUND.map(({ beat, scope = {}, ref }, at) => ({
        id: `live-${at}`,
        beat,
        scope,
        pool: { refs: [ref] },
      })),
    ];
  });

/** A test browser has no graphics card, so a page must ask for its living pictures. */
export const drawWithoutCard = async (page: Page): Promise<void> => {
  await page.addInitScript(() => Object.assign(window, { __btDrawWithoutCard: true }));
};

/**
 * The beds the board asks for now: the stage's looping sounds by asset, and the TV's own signature
 * bed, which plays outside the page's elements. Asked, since a test machine may have no sound to play. One at a time is the rule.
 */
export const beds = (board: Page) =>
  board.evaluate(() => [
    ...[
      ...document.querySelectorAll<HTMLAudioElement>(
        'audio:is([data-channel="ambient"], [data-channel="ambience"])',
      ),
    ]
      .filter((node) => node.dataset.status !== "fading-out")
      .map((node) => node.dataset.assetId),
    ...(window.__btAudio?.bed ? ["signature"] : []),
  ]);

export const canvases = (board: Page) => board.locator(".bt-v4-art canvas").count();
