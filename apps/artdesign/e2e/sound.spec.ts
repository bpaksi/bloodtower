// Issue #1252: takes of a sound are compared at the same moment and the same loudness, and no file
// changes. A recording joins the takes by the same door as a picture.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readPack } from "./support/packs.ts";
import { addTake, alone, dock, onStory, openPiece, takes, tone, tool } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const { storyDir } = workspace();
const pack = join(storyDir, "pack.json");

/** Hear what the page plays: each start's offset, and the gain it starts with. */
const listen = (page: Page) =>
  page.addInitScript(() => {
    const heard: { from: number; gain: () => number }[] = [];
    Object.assign(window, { heard });
    let last: GainNode | null = null;
    const gain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () {
      last = gain.call(this);
      return last;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, from) {
      const node = last;
      heard.push({ from: from ?? 0, gain: () => node?.gain.value ?? 1 });
      return start.call(this, when, from);
    };
  });
const heard = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { heard: { from: number; gain: () => number }[] }).heard.map((one) => ({
      from: one.from,
      gain: one.gain(),
    })),
  );

test("takes switch at the same moment and loudness, and one that cannot be measured still plays", async ({
  page,
}, info) => {
  // Takes stay on this computer, so each try has a piece of its own.
  const id = `vo.sound-spec-${info.repeatEachIndex}-${info.retry}`;
  await listen(page);
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets[id] = { type: "atomic", kind: "voice", text: "The gate is shut." };
    writeFileSync(pack, JSON.stringify(data));
    const before = readFileSync(pack);
    await openPiece(page, `assets:${id}`);
    await expect(alone(page).locator(".alone-words")).toHaveText("The gate is shut.");
    await dock(page)
      .getByRole("radio", { name: /by hand/ })
      .click();
    const bring = async (name: string, buffer: Buffer) => {
      await dock(page)
        .getByLabel("Choose the recording", { exact: true })
        .setInputFiles({ name, mimeType: "audio/wav", buffer });
    };
    await bring("broken.wav", Buffer.from("RIFF"));
    await expect(dock(page).getByRole("alert")).toBeVisible();
    for (const [name, buffer] of [
      ["loud.wav", tone(8, 0.5)],
      ["quiet.wav", tone(8, 0.125)],
      ["short.wav", tone(0.2, 0.5)],
    ] as const) {
      await bring(name, buffer);
      await dock(page).getByRole("button", { name: "See the takes" }).click();
      if (name !== "short.wav") await tool(page, "Make");
    }
    await expect(takes(page)).toHaveCount(3);
    expect(readFileSync(pack)).toEqual(before);

    const match = page.getByRole("checkbox", { name: "Play every take equally loud" });
    const play = page.getByRole("button", { name: "Play", exact: true });
    const position = page.getByRole("slider", { name: "Position" });
    await takes(page).nth(1).click();
    await expect(page.getByText(/^Loudness -\d/)).toBeVisible();
    await match.check();
    await position.fill("3");
    await play.click();
    await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(3.1);
    await takes(page).nth(0).click();
    await expect(page.getByText(/^Played 12\.\d dB quieter, to match/)).toBeVisible();
    await expect.poll(async () => (await heard(page)).length).toBe(2);
    const [quiet, loud] = await heard(page);
    expect(quiet?.from).toBeCloseTo(3, 1);
    expect(quiet?.gain).toBeCloseTo(1, 2);
    // It went on from where the other had reached, not from the start.
    expect(loud?.from).toBeGreaterThan(3);
    expect(loud?.from).toBeLessThan(8);
    expect(loud?.gain).toBeCloseTo(0.25, 1);
    await match.uncheck();
    await expect.poll(async () => (await heard(page)).at(-1)?.gain).toBeCloseTo(1, 2);
    await page.getByRole("button", { name: "Pause" }).click();

    await takes(page).nth(2).click();
    await expect(page.getByText(/^Too short or too quiet to measure/)).toBeVisible();
    await expect(page.getByText("Loudness not measured")).toBeVisible();
    const count = (await heard(page)).length;
    await play.click();
    await expect.poll(async () => (await heard(page)).length).toBe(count + 1);
    // It ends by itself and is ready again.
    await expect(play).toBeEnabled();
    expect(readFileSync(pack)).toEqual(before);

    // An approval is for the file, and it is heard at its own level.
    await takes(page).nth(0).click();
    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Use as draft" }).click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("draft");
    expect(readFileSync(join(storyDir, readPack(storyDir).assets[id].file))).toEqual(tone(8, 0.5));
    const approve = page.getByRole("button", { name: "Approve as final" });
    await expect(approve).toBeEnabled();
    await play.click();
    await expect.poll(async () => (await heard(page)).at(-1)?.gain).toBe(1);
    await approve.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("final");
  });
});

test("a take that does not open stops the player and says why", async ({ page }, info) => {
  const id = `vo.sound-stop-${info.repeatEachIndex}-${info.retry}`;
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets[id] = { type: "atomic", kind: "voice", text: "The gate is shut." };
    writeFileSync(pack, JSON.stringify(data));
    const row = `assets:${id}`;
    await openPiece(page, row);
    await addTake(page, row, "one.wav", tone(8, 0.5));
    await addTake(page, row, "two.wav", tone(8, 0.25));
    // Only the take opened first can be read.
    let readable: string | null = null;
    await page.route(/\/api\/workbench\?/, (route) => {
      const url = new URL(route.request().url());
      const take = url.searchParams.get("id") ?? "";
      readable ??= take;
      return take === readable ? route.continue() : route.fulfill({ status: 500, body: "" });
    });
    await page.reload();
    await tool(page, "Takes");
    const chosen = takes(page).and(page.locator('[aria-pressed="true"]'));
    const first = (await chosen.textContent()) ?? "";
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await takes(page).and(page.locator('[aria-pressed="false"]')).click();
    await expect(dock(page).getByRole("alert").first()).toBeVisible();
    await page.getByRole("button", { name: first, exact: true }).click();
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  });
});
