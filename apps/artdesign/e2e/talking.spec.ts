// Issue #1031: the talking avatar. A mood's portrait and mouth set get draft takes in the
// character editor, a voice line's file brings its `line.json`, and the stage auditions the line with
// timed mouth frames in the Character, Audio and Beat editors.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { idle, openRow, openTab, stage } from "./support/app.ts";
import { png, readPack } from "./support/packs.ts";
import { openPiece, view } from "./support/takes.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const rowKey = "characters:narrator";
const line = "vo.narrator.battle-fall";
const asset = (assetId: string) => readPack(ws.baseDir).assets[assetId];

/** Two seconds of silence (8 kHz, 16-bit mono): long enough to watch it lip-sync. */
function silence(): Buffer {
  const buf = Buffer.alloc(44 + 32000);
  buf.write("RIFF", 0, "latin1");
  buf.writeUInt32LE(36 + 32000, 4);
  buf.write("WAVEfmt ", 8, "latin1");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1");
  buf.writeUInt32LE(32000, 40);
  return buf;
}

/** The speaking character's mouth, held on the timing's "AH": the widest frame. */
async function expectTimedMouth(editor: Locator): Promise<void> {
  const mouth = editor.locator("[data-lipsync]");
  await expect(mouth).toHaveAttribute("data-lipsync", "timed");
  await editor.getByRole("button", { name: "Replay" }).click();
  await expect(mouth).toHaveAttribute("data-mouth-shape", "AH");
}

test.describe.configure({ mode: "serial" });

test("the character editor adds portrait and mouth set takes as drafts", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, rowKey, "narrator");
  await openTab(editor, "Media & Takes");
  const avatar = editor.getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Avatar mood").selectOption("grim");
  const add = async (what: string, id: string) => {
    const item = avatar.getByRole("listitem").filter({ hasText: id });
    const picker = item.getByLabel(`Add a ${what} take of ${id}`);
    // A final take is not replaced unless the author says so.
    if ((asset(id)?.status ?? "final") === "final") {
      await expect(picker).toBeDisabled();
      await item.getByLabel("Replace a final asset").check();
    }
    await picker.setInputFiles({ name: "take.png", mimeType: "image/png", buffer: png() });
    await expect.poll(() => asset(id)?.status).toBe("draft");
    await idle(page);
  };
  await add("portrait", "por.narrator~grim");
  await add("mouth set", "mouth.narrator");
});

test("a voice line's file brings its line.json and the audio editor lip-syncs it", async ({
  page,
}) => {
  await openPiece(page, `assets:${line}`, BASE_ID);
  await view(page, "Create");
  await page.getByText("Put a file straight in the pack").click();
  await page.getByLabel("Replace a final asset").check();
  await page.getByLabel(/^Lip-sync timing/).setInputFiles({
    name: "fall.line.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        lineId: line,
        text: "Fall.",
        audio: "fall.wav",
        cues: [{ time: 0, shape: "AH" }],
        words: [],
        captionTiming: "fallback",
      }),
    ),
  });
  await page
    .getByLabel("Use a recording as the draft")
    .setInputFiles({ name: "fall.wav", mimeType: "audio/wav", buffer: silence() });
  await expect.poll(() => asset(line)?.status).toBe("draft");
  const file = asset(line).file as string;
  expect(existsSync(join(ws.baseDir, file.replace(/\.wav$/, ".line.json")))).toBe(true);
  await openRow(page, BASE_ID, `assets:${line}`, line);
  const avatar = stage(page).getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Speaker").selectOption("narrator");
  await expect(avatar).toContainText("Lip-sync timing: 1 cues.");
  await expectTimedMouth(stage(page));
});

test("the character editor auditions the line with its talking avatar", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, rowKey, "narrator");
  await openTab(editor, "Media & Takes");
  const avatar = editor.getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Voice line").selectOption(line);
  await expect(avatar).toContainText("Lip-sync timing: 1 cues.");
  await expectTimedMouth(stage(page));
});

test("the beat editor auditions a bound talking line", async ({ page }) => {
  // The fixture binds the bare voice line; have the narrator speak it, as a composite does.
  const manifest = join(ws.baseDir, "pack.json");
  const pack = readPack(ws.baseDir);
  pack.assets["talk.fall"] = {
    type: "composite",
    layers: { speaker: { character: "narrator" }, voice: line },
  };
  const binding = (pack.beats as { id: string; pool: { refs: string[] } }[]).find(
    (b) => b.id === "battle-defeat",
  );
  if (binding === undefined) throw new Error("the fixture has no battle-defeat binding");
  binding.pool.refs = ["talk.fall"];
  writeFileSync(manifest, `${JSON.stringify(pack, null, 2)}\n`);

  await openRow(page, BASE_ID, "beats:battle.defeat", "battle.defeat");
  await expectTimedMouth(stage(page));
});

test("a story pack can't add takes to its read-only base", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}&row=${encodeURIComponent(rowKey)}&details=1`);
  const editor = page.getByRole("complementary", { name: "Editor: narrator" });
  await openTab(editor, "Media & Takes");
  const avatar = editor.getByRole("region", { name: "Talking avatar" });
  await expect(avatar).toContainText("read-only here");
  await expect(avatar.getByLabel(/^Add a .* take of/)).toHaveCount(0);
  // The route refuses it too.
  const refused = await page.request.post("/api/studio/take", {
    multipart: {
      pack: STORY_ID,
      id: "por.narrator",
      file: { name: "take.png", mimeType: "image/png", buffer: png() },
    },
  });
  expect(refused.ok()).toBe(false);
  expect((await refused.json()).error.code).toBe("GF_BASE_READONLY");
});
