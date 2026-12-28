import { expect, test } from "@playwright/test";
import { OPENING_HOLD_MS } from "../../protocols/opening.ts";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actOn } from "./support/device.ts";

/**
 * A second of silence, eight times over. Playwright's Chromium has no AAC, so it cannot play his
 * recordings; his timing files are the real ones.
 */
const silence = (): Buffer => {
  const rate = 8_000;
  const wav = Buffer.alloc(44 + rate * 8, 128);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
};

/** #1336: the Keeper talks, and what his face cannot use is logged while his line stays on the TV. */
for (const [title, missing, says] of [
  ["the Keeper's mouth moves with his voice", undefined, undefined],
  ["a missing recording is logged and toasted, and the line stays", "m4a", "audio could not be"],
  [
    "a missing timing is logged and toasted, and the line stays",
    "json",
    "timing for ts-keeper-001",
  ],
  [
    "a missing mouth set is logged and toasted, and the portrait stands",
    "webp",
    "mouth set could not be loaded",
  ],
] as const) {
  test(title, { tag: "@desktop-only" }, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const session = await startAcceptanceHost(testInfo, {
      seed: `keeper-${missing ?? "talks"}`,
      fakeWait: true,
    });
    const { baseURL } = session;
    const tv = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 } });
    const pad = await browser.newContext({
      baseURL,
      viewport: { width: 820, height: 1180 },
      hasTouch: true,
    });
    try {
      const board = await tv.newPage();
      const device = await pad.newPage();
      await board.route("**/assets/keeper/lines/*.m4a", (route) =>
        route.fulfill({ contentType: "audio/wav", body: silence() }),
      );
      if (missing !== undefined) {
        const gone = missing === "webp" ? "mouths.webp" : `lines/ts-keeper-001.${missing}`;
        await board.route(`**/assets/keeper/${gone}`, (route) =>
          route.fulfill({ status: 404, body: "Not found." }),
        );
      }
      await board.goto("/board");
      await installSessionSocketHook(device);
      await device.goto(`/join?code=${session.host.joinCode}`);
      await enterWithoutTower(device);
      await act(device, "continue-pick-story-test", "continue");
      await act(device, "continue-game-settings", "continue");
      await holdHeroesFromTest(device, ["hero-a", "hero-b", "hero-c", "hero-d"]);
      await act(device, "continue-claim-heroes", "continue");
      const main = device.locator("main.bt-device");
      for (let guard = 0; guard < 12; guard += 1) {
        await expect
          .poll(() => main.getAttribute("data-screen"), { timeout: 30_000 })
          .toMatch(/^(setup|begin|play)$/);
        const screen = await main.getAttribute("data-screen");
        if (screen === "play") break;
        const spin = device.locator('button[data-action-id="spin"]');
        if (screen === "setup" && (await spin.count()) > 0) await actOn(device, spin);
        await actOn(
          device,
          device.locator(
            screen === "setup"
              ? 'button[data-prompt-id^="continue-setup-"][data-action-id="continue"]'
              : 'button[data-action-id="begin"]',
          ),
        );
      }
      for (const id of ["grey-stair.01", "grey-stair.02"] as const) {
        await expect(board.locator("main")).toHaveAttribute("data-moment", id);
        session.waitClock?.advance(OPENING_HOLD_MS[id]);
      }
      await expect(board.locator("main")).toHaveAttribute("data-moment", "grey-stair.03");
      const face = board.locator('[data-talking-avatar="keeper"]');
      if (missing === undefined) {
        // Every mouth he shows from here on, however short.
        await face.evaluate((figure) => {
          const seen = new Set<string>();
          Object.assign(window, { mouths: seen });
          new MutationObserver(() =>
            seen.add((figure as HTMLElement).dataset.letter ?? ""),
          ).observe(figure, { attributes: true, attributeFilter: ["data-letter"] });
        });
        // A browser that wants a tap for sound shows a button for it. This one does not.
        await expect
          .poll(() =>
            board.evaluate(() => (window as unknown as { mouths: Set<string> }).mouths.size),
          )
          .toBeGreaterThan(4);
        // Drawn on the TV while he speaks, with its picture loaded, and gone once he has stopped.
        const mouth = face.locator("[data-mouth]");
        await expect(face.locator("[data-mouth][data-mouth-frame]")).toBeVisible();
        expect(
          await mouth.locator("img").evaluate((img) => (img as HTMLImageElement).naturalWidth),
        ).toBeGreaterThan(0);
        await expect(mouth).toBeHidden({ timeout: 15_000 });
        await expect(board.locator("[data-error-code]")).toHaveCount(0);
      } else {
        // The toast comes from the host's log: it is on the board because the error was logged.
        const code = missing === "webp" ? "keeper-mouth" : "keeper-face";
        const toast = board.locator(`[data-error-code="${code}"]`);
        await expect(toast).toBeVisible();
        await expect(toast).toHaveText(code);
        const log = await fetch(`http://127.0.0.1:${session.host.port}/errors`);
        expect(await log.text()).toContain(says);
        // A lost mouth set costs the mouth alone. A lost line costs the whole face.
        if (missing === "webp") {
          await expect(face.getByRole("img", { name: "The Keeper" })).toBeVisible();
          await expect(face.locator("[data-mouth]")).toHaveCount(0);
        } else await expect(face).toHaveCount(0);
      }
      await expect(board.locator("[data-board-caption]")).toHaveText(
        "The Keeper: Light them if you can. The key is at the bottom. It always is.",
      );
    } finally {
      await tv.close();
      await pad.close();
      await session.host.close();
    }
  });
}
