import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createBeatResolver } from "../../server/core/stageBeat.ts";
import { closeAll, startGame, WAIT_MS } from "./support/battle.ts";
import { e2ePacksDir } from "./support/packs.ts";

/**
 * A beat that is a timeline, on the TV (#1295, #1300): the fixture story's `tl.crossroads`. Two
 * pictures with a crossfade, a stack in a movement, a pool, a voiced line and a caption alone.
 */

const SEQ = 900;

type Pack = Parameters<ReturnType<typeof createBeatResolver>["resolve"]>[0];

/**
 * Puts the crossroads on the board's view frames, as the host's own resolver gives it. The game is
 * left alone: no move is made and nothing is sent back.
 */
const stageCrossroads = async (board: Page) => {
  const manifest = JSON.parse(
    readFileSync(join(e2ePacksDir(), "test", "manifest.json"), "utf8"),
  ) as Pack;
  const { view, issues } = createBeatResolver("e2e").resolve(manifest, {
    beat: "space.arrive",
    context: { space: "N-fivepint", first_visit: true },
  });
  expect(issues).toEqual([]);
  await board.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      const frame = typeof message === "string" ? JSON.parse(message) : null;
      const group = frame?.payload?.table?.groups?.[0];
      if (!group || !frame.payload.stage) return socket.send(message);
      // The party stands wherever the seed put it, so the beat is about that place.
      const context = { ...view.context, space: group.spaceId };
      frame.payload.stage = { ...view, seq: SEQ, context };
      socket.send(JSON.stringify(frame));
    });
  });
  return view;
};

const shift = (board: Page) =>
  board.locator('.stage-picture[data-clip="post"] img').evaluateAll((images) =>
    images.map((image) => {
      const { e, a } = new DOMMatrix(getComputedStyle(image).transform);
      return { x: e / image.clientWidth, zoom: a };
    }),
  );

test(
  "a timeline plays on the TV, and again after a reload halfway (#1295)",
  {
    tag: "@desktop-only",
  },
  async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const game = await startGame(browser, testInfo, { seed: "v4-road~test-event:none" });
    const { board } = game;
    const band = board.locator("[data-caption-line]");
    const picture = (clip: string) => board.locator(`.stage-picture[data-clip="${clip}"]`);
    try {
      await expect(board.locator("[data-travel-plate]")).toBeVisible({ timeout: WAIT_MS });
      const view = await stageCrossroads(board);
      await board.reload();

      // The first picture is the host's own pick, and no painting of the road covers it.
      await expect(picture("road")).toHaveAttribute(
        "data-asset-id",
        view.picks.assets["pool.crossroads-road"] ?? "",
        { timeout: WAIT_MS },
      );
      await expect(band).toHaveText("Hear the herald in Greyford. Then open the forest road.");
      await expect(board.locator("[data-travel-plate]")).toBeVisible();
      await expect(board.locator(".bt-travel img")).toHaveCount(0);
      await expect(board.locator('.stage-speaker[data-character="warden"]')).toBeVisible();

      // A picture on its way in lies over the other pictures and under the speaker.
      const order = await board.evaluate(() => {
        const speaker = document.querySelector<HTMLElement>(".stage-speaker");
        const picture = document.querySelector<HTMLElement>(".stage-picture");
        if (!speaker || !picture) return null;
        picture.style.zIndex = "1";
        for (const el of [speaker, picture]) el.style.pointerEvents = "auto";
        const { left, top, width, height } = speaker.getBoundingClientRect();
        const at = document.elementsFromPoint(left + width / 2, top + height / 2);
        return [at.indexOf(speaker), at.indexOf(picture)];
      });
      expect(order?.[0]).toBeGreaterThanOrEqual(0);
      expect(order?.[1]).toBeGreaterThan(order?.[0] ?? 0);

      // Halfway, the TV page loads again and the beat starts over.
      await board.reload();
      await expect(band).toHaveText("Hear the herald in Greyford. Then open the forest road.", {
        timeout: WAIT_MS,
      });
      // Nobody speaks from 2.5 to 5 seconds.
      await expect(band).toHaveCount(0);

      await expect(picture("post").locator("img")).toHaveCount(3);
      const before = await shift(board);
      await expect(band).toHaveText("The signpost points three ways.");
      await expect(picture("road")).toHaveCount(0);
      const after = await shift(board);
      const moved = before.map((one, index) => one.x - (after[index]?.x ?? 0));
      // `drift-right`: the images go left, the front one the furthest.
      expect(moved[2]).toBeGreaterThan(moved[0] ?? 0);
      expect(moved[0]).toBeGreaterThan(0);

      // After its end the last picture stays and the band is empty.
      await expect(band).toHaveCount(0);
      await expect(picture("post")).toBeVisible();

      await board.emulateMedia({ reducedMotion: "reduce" });
      await board.reload();
      await expect(picture("post").locator("img")).toHaveCount(3, { timeout: WAIT_MS });
      for (const { x, zoom } of await shift(board)) {
        expect(x).toBe(0);
        expect(zoom).toBe(1);
      }
      // The browser here refuses sound without a tap, which the TV says as it always does.
      const codes = await board
        .locator("[data-error-code]")
        .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-error-code")));
      expect(codes.filter((code) => code !== "audio-start-refused")).toEqual([]);
    } finally {
      await closeAll(game);
    }
  },
);
