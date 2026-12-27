import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Browser, Page, TestInfo } from "@playwright/test";
import { waitForBoardAnimationsSettled } from "./acceptance.ts";
import { settlePageAnimations } from "./animations.ts";

/**
 * The screenshot comparison with an approved mockup, shared by the screen evals. It measures and
 * records; it does not fail the test. A screen over the evals' 1% names each difference on its PR,
 * with these two pictures, and Bob approves there (Bob, 2026-12-05).
 */

const briefsFile = (brief: string) =>
  fileURLToPath(new URL(`../../../../plans/briefs/${brief}/mockup.html`, import.meta.url));

/**
 * Percent of pixels that differ (any channel by more than 24 of 255) between a mockup element and
 * a screen. Both are drawn at the screen's size.
 */
const pixelDiff = async (page: Page, mockup: Buffer, screen: Buffer): Promise<number> =>
  page.evaluate(
    async ([a, b]) => {
      const load = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        return image;
      };
      const [left, right] = [await load(a ?? ""), await load(b ?? "")];
      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = right.width;
        canvas.height = right.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("No canvas.");
        context.drawImage(image, 0, 0, right.width, right.height);
        return context.getImageData(0, 0, right.width, right.height).data;
      };
      const [one, two] = [pixels(left), pixels(right)];
      let differing = 0;
      for (let i = 0; i < one.length; i += 4) {
        if ([0, 1, 2].some((c) => Math.abs((one[i + c] ?? 0) - (two[i + c] ?? 0)) > 24)) {
          differing += 1;
        }
      }
      return (100 * differing) / (one.length / 4);
    },
    [mockup.toString("base64"), screen.toString("base64")],
  );

/** The mockup (left) beside the screen (right) at half size, small enough to keep with a brief. */
const sideBySide = async (page: Page, mockup: Buffer, screen: Buffer): Promise<Buffer> => {
  const data = await page.evaluate(
    async ([a, b]) => {
      const load = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        return image;
      };
      const [left, right] = [await load(a ?? ""), await load(b ?? "")];
      const [width, height] = [right.width / 2, right.height / 2];
      const canvas = document.createElement("canvas");
      canvas.width = width * 2 + 12;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas.");
      context.fillStyle = "#ff00ff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(left, 0, 0, width, height);
      context.drawImage(right, width + 12, 0, width, height);
      return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
    },
    [mockup.toString("base64"), screen.toString("base64")],
  );
  return Buffer.from(data, "base64");
};

export type MockupShot = {
  /** The brief folder under `plans/briefs`, such as `C4/09-battle-board`. */
  brief: string;
  /** The mockup's hash: a state id, or `s=N` where the mockup only counts its tabs. */
  tab: string;
  device: "board" | "ipad";
  /** Names the two pictures and the recorded line. */
  name: string;
};

/** Measures a live screen against a mockup state, and attaches both pictures. */
export const measureMockup = async (
  browser: Browser,
  testInfo: TestInfo,
  page: Page,
  { brief, tab, device, name }: MockupShot,
): Promise<number> => {
  // Informational only (never fails a test), and CI discards passing HTML reports.
  // Set BT_MEASURE_MOCKUPS=1 to run it in CI when explicitly auditing mockups.
  if (process.env.CI && process.env.BT_MEASURE_MOCKUPS !== "1") return 0;
  if (device === "board") await waitForBoardAnimationsSettled(page);
  await settlePageAnimations(page);
  const context = await browser.newContext({ viewport: { width: 2900, height: 1400 } });
  try {
    const mock = await context.newPage();
    await mock.goto(`${pathToFileURL(briefsFile(brief)).href}#${tab}`);
    // The mockup draws the iPad beside the board; at full size it would lie over the board's shot.
    const other = device === "board" ? ".mk-ipad-wrap" : ".mk-board-wrap";
    await mock.addStyleTag({
      content:
        ".mk-state{zoom:1!important}.bt-board{width:1920px!important;height:1080px!important}" +
        `.bt-device{width:768px!important;height:1024px!important}${other}{display:none!important}`,
    });
    await mock.evaluate(() => document.fonts.ready);
    // A tab that draws several iPads is measured against its first.
    const drawn = await mock
      .locator(`.mk-state.on ${device === "board" ? ".bt-board" : ".bt-device"}`)
      .first()
      .screenshot({ animations: "disabled", path: testInfo.outputPath(`${name}-mockup.png`) });
    const screen = await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(`${name}-screen.png`),
    });
    await testInfo.attach(`${name}-mockup.png`, { body: drawn, contentType: "image/png" });
    await testInfo.attach(`${name}-screen.png`, { body: screen, contentType: "image/png" });
    writeFileSync(testInfo.outputPath(`${name}-pair.jpg`), await sideBySide(mock, drawn, screen));
    const percent = await pixelDiff(mock, drawn, screen);
    const line = `screenshot diff ${brief}#${tab} ${name}: ${percent.toFixed(2)}%`;
    testInfo.annotations.push({ type: "screenshot-diff", description: line });
    console.log(line);
    return percent;
  } finally {
    await context.close();
  }
};
