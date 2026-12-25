// Issue #1307, the measure of the plan: a beat goes from empty to approved on the desk, with a picture
// taken apart, a line, a transition and a movement, and never an ID, a file path or JSON on screen. Once
// with GameFoundry and once without. It is simulated, and every file is made by the test.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { dock, onStory, picture, takes, tone, tool } from "./support/takes.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const { storyDir } = workspace();
const pack = join(storyDir, "pack.json");
test.use({ actionTimeout: 8000 });

const MACHINE = [
  /\b(?:bd|vo|assets|place|por|snd|mus|amb)[.:][a-z]/,
  /\S+\/\S+\.(?:png|jpe?g|webp|wav|ogg|mp3|m4a|json)\b/i,
  /[{[]\s*"/,
  /\b(?:GF|AS|A1|DEC)[_-][A-Z0-9]/,
  /[0-9a-f]{8}-[0-9a-f]{4}-/,
];

/** Nothing the author can read or hear named is an ID, a path, a code or JSON. */
async function plain(page: Page) {
  const lines = await page.evaluate(() => {
    const shown = [...document.querySelectorAll<HTMLElement>("body *")].filter((item) =>
      item.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    );
    return shown.flatMap((item) => [
      ...["aria-label", "title", "placeholder"].map((name) => item.getAttribute(name) ?? ""),
      ...[...item.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent ?? ""),
      item instanceof HTMLTextAreaElement || item instanceof HTMLInputElement ? item.value : "",
    ]);
  });
  expect(lines.filter((line) => MACHINE.some((kind) => kind.test(line)))).toEqual([]);
}

/** `count` with the new one: the takes can open a moment before it is in the list. */
const useLast = async (page: Page, count: number) => {
  await dock(page).getByRole("button", { name: "See the takes" }).click();
  await expect(takes(page)).toHaveCount(count);
  await takes(page).last().click();
  await plain(page);
  await dock(page).getByRole("button", { name: "Use as draft" }).click();
};
const approve = async (page: Page) => {
  await dock(page).getByRole("button", { name: "Approve as final" }).click();
  await expect(dock(page).getByRole("button", { name: "Approve as final" })).toHaveCount(0);
  await expect(dock(page).locator(".piece-name em")).toHaveText("Final");
  await plain(page);
};
/** One image of a stack: a square of colour on nothing. */
const cut = (left: number) =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width: 1920, height: 1080, channels: 4, background: "#0000" } })
    .composite([
      {
        input: { create: { width: 600, height: 600, channels: 4, background: "#642" } },
        left,
        top: 200,
      },
    ])
    .png()
    .toBuffer();

for (const running of [true, false]) {
  test(`a beat from empty to approved, GameFoundry ${running ? "running" : "stopped"}`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    // Takes stay on this computer, so each try has a beat of its own.
    const turn = `${running ? "on" : "off"}-${info.repeatEachIndex}-${info.retry}`;
    const beat = `old-mill-${turn}`;
    const stop = running ? await startGamefoundry(newGamefoundry()) : async () => {};
    const body = await picture("#466", 640, 400);
    await page.route("https://opengameart.org/**", (route) =>
      route.fulfill({ contentType: "image/png", body }),
    );
    page.on("dialog", (dialog) => dialog.accept());
    try {
      await onStory(async () => {
        const data = readPack(storyDir);
        data.assets[`list.${beat}`] = { type: "pool", mode: "random", refs: [] };
        data.assets[`line.${beat}.caption`] = {
          type: "atomic",
          kind: "caption",
          text: "It was the wind, I swear.",
          status: "final",
        };
        data.beats.push({
          id: beat,
          beat: "dungeon.enter",
          scope: {},
          pool: { refs: [`list.${beat}`] },
          context: "The mill burned at dusk.",
        });
        writeFileSync(pack, JSON.stringify(data));
        const mine = () => readPack(storyDir).assets;
        const save = page.getByRole("button", { name: "Save the beat" }).first();
        const saved = async () => {
          await save.click();
          await expect(page.locator(".desk")).toHaveAttribute("data-dirty", "false");
        };

        await page.goto(`/?pack=${STORY_ID}`);
        await plain(page);
        await page.locator(".beat-card", { hasText: "The mill burned" }).click();
        const timeline = page.getByRole("region", { name: "Timeline" });
        await expect(timeline).toBeVisible();
        await plain(page);

        // The picture, and references for it.
        await timeline.getByRole("button", { name: /Add layer/ }).click();
        await page.getByRole("button", { name: /^Picture/ }).click();
        await saved();
        await tool(page, "Research");
        if (running) {
          await dock(page).getByRole("searchbox", { name: "Search" }).fill("tower");
          await page.keyboard.press("Enter");
          await dock(page).getByRole("button", { name: "Pin Open piece 1" }).click();
          await expect(dock(page).getByRole("region", { name: "Pinned" })).toContainText(
            "Open piece 1",
          );
        } else {
          await dock(page).getByRole("button", { name: "Your packs", exact: true }).click();
          await dock(page).getByRole("button", { name: /^Pin / }).first().click();
          await expect(
            dock(page).getByRole("region", { name: "Pinned" }).getByRole("listitem"),
          ).toHaveCount(1);
        }
        await plain(page);
        await tool(page, "Make");
        await dock(page).getByRole("textbox", { name: "What to make" }).fill("A burnt mill.");
        await dock(page).getByRole("button", { name: "Save these words" }).click();
        await expect(dock(page).getByRole("button", { name: "Save these words" })).toHaveCount(0);
        await plain(page);
        await dock(page)
          .getByLabel("Choose the picture")
          .setInputFiles({
            name: "a.png",
            mimeType: "image/png",
            buffer: await picture("#543", 1920, 1080),
          });
        await useLast(page, 1);

        // Depth: the picture as three images.
        await expect(dock(page).getByRole("button", { name: "Approve as final" })).toBeEnabled();
        await tool(page, "Make");
        await dock(page).getByRole("button", { name: "Stack of 3" }).click();
        await dock(page)
          .getByRole("radio", { name: /by hand/i })
          .click();
        for (const [name, buffer] of [
          ["Back", await picture("#235", 1920, 1080)],
          ["Middle", await cut(100)],
          ["Front", await cut(800)],
        ] as const)
          await dock(page)
            .getByLabel(`Choose the file for ${name}`)
            .setInputFiles({ name: `${name}.png`, mimeType: "image/png", buffer });
        await dock(page)
          .getByRole("button", { name: /Keep the stack/ })
          .click();
        await useLast(page, 2);
        await approve(page);

        // The line.
        await timeline.getByRole("button", { name: /Add layer/ }).click();
        await page.getByRole("button", { name: /^Dialogue/ }).click();
        await page.getByRole("button", { name: "It was the wind, I swear." }).click();
        await saved();
        await tool(page, "Make");
        await dock(page)
          .getByRole("radio", { name: /by hand/ })
          .click();
        await plain(page);
        await dock(page)
          .getByLabel("Choose the recording", { exact: true })
          .setInputFiles({ name: "a.wav", mimeType: "audio/wav", buffer: tone(2, 0.4) });
        await useLast(page, 1);
        await approve(page);

        // The transition, the movement, and how far each image goes.
        await timeline.locator('[data-track="picture"]').first().click();
        await tool(page, "Edit");
        await page.getByRole("button", { name: "Transition into this picture" }).click();
        await page.getByRole("radio", { name: /^Through black/ }).click();
        await timeline.locator('[data-track="picture"]').first().click();
        await dock(page).getByRole("button", { name: "Add a movement" }).click();
        await page.getByRole("radio", { name: "Push in" }).click();
        await dock(page).getByRole("button", { name: "More Front" }).click();
        await plain(page);
        await saved();

        await page.getByRole("button", { name: /^Ready/ }).click();
        await expect(page.getByText("Nothing. Every piece is final.")).toBeVisible();
        await plain(page);
        const ref = readPack(storyDir).assets[`list.${beat}`].refs[0];
        const { clips } = mine()[ref];
        const [shown] = clips.filter((clip: { track: string }) => clip.track === "picture");
        expect(shown.in.kind).toBe("through-black");
        expect(clips.find((clip: { track: string }) => clip.track === "camera")).toMatchObject({
          move: "push-in",
          travel: expect.any(Array),
        });
        expect(mine()[shown.ref]).toMatchObject({ status: "final", prompt: "A burnt mill." });
        expect(mine()[shown.ref].stack).toHaveLength(3);
        const line = clips.find((clip: { track: string }) => clip.track === "dialogue");
        expect(mine()[line.voice].status).toBe("final");
        expect(readFileSync(join(storyDir, mine()[line.voice].file))).toEqual(tone(2, 0.4));
        await page.goBack();
        await expect(page.locator(".beat-card").first()).toBeVisible();
      });
    } finally {
      await stop();
    }
  });
}
