import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { indexPackAssets } from "../../server/pack/assets.ts";
import { loadPackV2Dir } from "../../server/pack/v2/load.ts";
import { runPack } from "../pack/index.ts";
import { runRender } from "../render/cli.ts";
import { buildJob, DASHBOARD, DEFAULT_PROFILES, LOREMASTER_DEFAULT, VIEW_HALF } from "./build.ts";
import { tempDir, writeStoryPack } from "./fixtures.ts";
import { computeRows, workPathsFor } from "./job.ts";

const REPO_PACKS = resolve(import.meta.dirname, "../../../../../packs");
const LINE_ID = "seal-break.01~vo-01";
const LINE_TEXT =
  "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep.";

const manifest = (file: string) => parseYaml(readFileSync(file, "utf8")) as Record<string, unknown>;

describe("A1-8b-1 Done when 1: packs/test is The Ruined Keep, id test", () => {
  it("differs from the baseline manifest only in the title and the appended rows", () => {
    const before = manifest(join(import.meta.dirname, "fixtures/test-pack.before.yaml"));
    const after = manifest(join(REPO_PACKS, "test/pack.yaml"));
    // C3-03 replaced the day slice's tagline and chapters, and added scenes, items and endings.
    // Everything else in the manifest is still pinned to the baseline.
    const {
      title: oldTitle,
      cover: oldCover,
      assets: oldAssets,
      tagline: oldTagline,
      chapters: _oldChapters,
      ...restBefore
    } = before;
    const {
      title: newTitle,
      cover: newCover,
      assets: newAssets,
      tagline: newTagline,
      chapters: _newChapters,
      scenes: _scenes,
      items: _items,
      endings: _endings,
      seals: _seals,
      // #459: the Tower's unlock trigger (DEC-645).
      tower: _tower,
      ...restAfter
    } = after;
    expect(oldTitle).toBe("Proving Grounds");
    expect(newTitle).toBe("The Ruined Keep");
    // Gamewright ruling 9 (2026-11-26): `cover:` names the painting.cover file, not cover.png.
    expect(oldCover).toBe("assets/cover.png");
    expect(newCover).toBe("assets/painting.cover.webp");
    expect(oldTagline).toBe("AREA-077 day slice — Enter and Leave only.");
    expect(newTagline).toBe(
      "Raiders have closed the roads around Greyford. The herald asks for help.",
    );
    expect(restAfter).toEqual(restBefore);
    expect(after.pack_id).toBe("test");
    const rows = newAssets as unknown[];
    expect(rows.slice(0, (oldAssets as unknown[]).length)).toEqual(oldAssets);
    expect(rows.slice((oldAssets as unknown[]).length)).toEqual([
      // Ruling 9 (#650 item 4): the cover and its glow mask are declared rows, `cover:` unchanged.
      {
        id: "painting.cover",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.cover.webp",
      },
      {
        id: "glow.cover",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/glow.cover.webp",
      },
      {
        id: "painting.ch1-the-roads",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.ch1-the-roads.webp",
      },
      {
        id: "painting.ch2-the-keep",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.ch2-the-keep.webp",
      },
      {
        id: "painting.ch3-the-tower",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.ch3-the-tower.webp",
      },
      {
        id: "painting.keep-sealed-door",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-sealed-door.webp",
      },
      {
        id: "painting.finale-win",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.finale-win.webp",
      },
      {
        id: "painting.finale-loss",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.finale-loss.webp",
      },
      {
        id: "painting.seal-break-final",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.seal-break-final.webp",
      },
      {
        id: "painting.quest-herald",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.quest-herald.webp",
      },
      {
        id: "painting.quest-ambush",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.quest-ambush.webp",
      },
      {
        id: "painting.quest-shrine",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.quest-shrine.webp",
      },
      {
        id: "painting.quest-last-stand",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.quest-last-stand.webp",
      },
      {
        id: "item.tomas-map",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/item.tomas-map.webp",
      },
      {
        id: "item.signet",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/item.signet.webp",
      },
      {
        id: "item.oath-blade",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/item.oath-blade.webp",
      },
      {
        id: "foe.level-1",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.level-1.webp",
      },
      {
        id: "foe.level-2",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.level-2.webp",
      },
      {
        id: "foe.level-3",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.level-3.webp",
      },
      {
        id: "foe.level-4",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.level-4.webp",
      },
      {
        id: "foe.warden~phase-1",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.warden~phase-1.webp",
      },
      {
        id: "foe.warden~phase-2",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.warden~phase-2.webp",
      },
      {
        id: "foe.warden~phase-3",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.warden~phase-3.webp",
      },
      {
        id: "foe.keep-garrison",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/foe.keep-garrison.webp",
      },
      {
        id: "painting.keep-crypt~left-corridor",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~left-corridor.webp",
      },
      {
        id: "painting.keep-crypt~left-wall",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~left-wall.webp",
      },
      {
        id: "painting.keep-crypt~ahead-corridor",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~ahead-corridor.webp",
      },
      {
        id: "painting.keep-crypt~ahead-wall",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~ahead-wall.webp",
      },
      {
        id: "painting.keep-crypt~right-corridor",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~right-corridor.webp",
      },
      {
        id: "painting.keep-crypt~right-wall",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.keep-crypt~right-wall.webp",
      },
      {
        id: "painting.trap-pit",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.trap-pit.webp",
      },
      {
        id: "painting.trap-falling-rocks",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.trap-falling-rocks.webp",
      },
      {
        id: "painting.tower-basement-map",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.tower-basement-map.webp",
      },
      {
        id: "painting.tower-main-map",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.tower-main-map.webp",
      },
      {
        id: "painting.tower-top-map",
        type: "still",
        target: "storyboard",
        status: "final",
        path: "assets/painting.tower-top-map.webp",
      },
      {
        id: LINE_ID,
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: LINE_TEXT,
        path: "assets/seal-break.01~vo-01.m4a",
      },
      {
        id: "chapter-card.01~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "Hear the herald in Greyford. Then open the forest road.",
        path: "assets/chapter-card.01~vo-01.m4a",
      },
      {
        id: "chapter-card.02~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "Go down into the barrow under the old keep. Find the shrine on the road beside it.",
        path: "assets/chapter-card.02~vo-01.m4a",
      },
      {
        id: "chapter-card.03~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "Open the sealed gate on the Tower road. Break his guard on the Grass Sea. Then climb.",
        path: "assets/chapter-card.03~vo-01.m4a",
      },
      {
        id: "chapter-win.01~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The roads are open. On the far hill, a fire burns in the old keep, where no one has lived for forty years.",
        path: "assets/chapter-win.01~vo-01.m4a",
      },
      {
        id: "chapter-win.03~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The gate is open and the last stand held. The Warden's door is open, for now.",
        path: "assets/chapter-win.03~vo-01.m4a",
      },
      {
        id: "seal-break.02~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The Keep gives up its dead, and a second seal cracks. The Tower waits.",
        path: "assets/seal-break.02~vo-01.m4a",
      },
      {
        id: "seal-break.03~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The last stand holds, and the third seal breaks. Only the Warden remains.",
        path: "assets/seal-break.03~vo-01.m4a",
      },
      {
        id: "finale-win.shattered~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The shard shatters. The Tower's call goes quiet, and the roads are yours.",
        path: "assets/finale-win.shattered~vo-01.m4a",
      },
      {
        id: "finale-win.oath~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "You swear his oath and take up his watch. The Tower called to him once. It will call to you.",
        path: "assets/finale-win.oath~vo-01.m4a",
      },
      {
        id: "finale-loss.skulls~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The last skull falls. The Tower's shadow covers the land, and the roads are his for good.",
        path: "assets/finale-loss.skulls~vo-01.m4a",
      },
      {
        id: "finale-loss.corruption~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "One of you hears the Tower call, and goes to it. Without them, the hunt is over.",
        path: "assets/finale-loss.corruption~vo-01.m4a",
      },
      {
        id: "finale-loss.fallen-buildings~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "Four strongholds have fallen. There is nowhere left to hold, and his raiders own the land.",
        path: "assets/finale-loss.fallen-buildings~vo-01.m4a",
      },
      {
        id: "lock.opening~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring.",
        path: "assets/lock.opening~vo-01.m4a",
      },
      {
        id: "lock.walked-away~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The gate stays shut. Whatever fits that hollow, you don't have it yet.",
        path: "assets/lock.walked-away~vo-01.m4a",
      },
      {
        id: "last-stand.opening~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now.",
        path: "assets/last-stand.opening~vo-01.m4a",
      },
      {
        id: "last-stand.fight-won~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The last of his guard goes down in the grass. Nothing stands between you and the Tower.",
        path: "assets/last-stand.fight-won~vo-01.m4a",
      },
      {
        id: "ambush.fight-won~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The last raider runs. Every scratched crest on their shields was the same shape.",
        path: "assets/ambush.fight-won~vo-01.m4a",
      },
      {
        id: "boss.opening~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: 'The Warden waits at the top, in what is left of his armour. "I kept it forty years," he says. "Then it spoke."',
        path: "assets/boss.opening~vo-01.m4a",
      },
      {
        id: "board.phase~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The Warden changes.",
        path: "assets/board.phase~vo-01.m4a",
      },
      {
        id: "board.falls~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The Warden falls.",
        path: "assets/board.falls~vo-01.m4a",
      },
      {
        id: "finale-tie.again~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "Tied again. The draw decides.",
        path: "assets/finale-tie.again~vo-01.m4a",
      },
      {
        id: "last-choice.line~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "The Warden falls. Beneath the keep lies the shard he swore to guard. Shatter it for good, or swear his oath and guard it in his place.",
        path: "assets/last-choice.line~vo-01.m4a",
      },
      {
        id: "tie.line~vo-01",
        type: "line",
        target: "storyboard",
        status: "final",
        speaker: "narrator",
        text: "A tie. Vote once more.",
        path: "assets/tie.line~vo-01.m4a",
      },
      {
        id: "snd.warden-phase",
        type: "sfx",
        target: "storyboard",
        status: "final",
        path: "assets/snd.warden-phase.m4a",
      },
    ]);
  });

  it("loads with no assets/index.json: the packed draft line is available", () => {
    expect(existsSync(join(REPO_PACKS, "test/assets/index.json"))).toBe(false);
    expect(existsSync(join(REPO_PACKS, "test/assets", `${LINE_ID}.m4a`))).toBe(true);
    const loaded = loadPackV2Dir(join(REPO_PACKS, "test"), REPO_PACKS);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok || loaded.kind !== "story") throw new Error("packs/test is a story pack");
    expect(loaded.pack.title).toBe("The Ruined Keep");
    const index = indexPackAssets(join(REPO_PACKS, "test"), loaded.pack);
    // Audio without assets/index.json is served from pack.yaml path via declaredSounds, not indexed/byId.
    expect(index.indexed.has(LINE_ID)).toBe(false);
    expect(index.byId.has(LINE_ID)).toBe(false);
    expect(index.declaredSounds.has(LINE_ID)).toBe(true);
    expect(index.declaredSounds.get(LINE_ID)?.endsWith(`${LINE_ID}.m4a`)).toBe(true);
    expect(loaded.warnings.some((w) => w.message.includes(LINE_ID))).toBe(false);
  });
});

describe("A1-8b-1 Done when 2: assets:needs lists the demo ids", () => {
  it("lists the line (Loremaster), painting.cover, one glow.cover and the four places; no portrait", () => {
    const { job } = buildJob("test", { packsDir: REPO_PACKS });
    const rows = computeRows(job, workPathsFor(tempDir("wf"), "test"));
    expect(rows.map((r) => r.id)).toEqual([
      "ambush.fight-won~vo-01",
      "board.falls~vo-01",
      "board.phase~vo-01",
      "boss.opening~vo-01",
      "chapter-card.01~vo-01",
      "chapter-card.02~vo-01",
      "chapter-card.03~vo-01",
      "chapter-win.01~vo-01",
      "chapter-win.03~vo-01",
      "finale-loss.corruption~vo-01",
      "finale-loss.fallen-buildings~vo-01",
      "finale-loss.skulls~vo-01",
      "finale-tie.again~vo-01",
      "finale-win.oath~vo-01",
      "finale-win.shattered~vo-01",
      "foe.keep-garrison",
      "foe.level-1",
      "foe.level-2",
      "foe.level-3",
      "foe.level-4",
      "foe.warden~phase-1",
      "foe.warden~phase-2",
      "foe.warden~phase-3",
      "glow.cover",
      "item.oath-blade",
      "item.signet",
      "item.tomas-map",
      "last-choice.line~vo-01",
      "last-stand.fight-won~vo-01",
      "last-stand.opening~vo-01",
      "lock.opening~vo-01",
      "lock.walked-away~vo-01",
      "painting.ch1-the-roads",
      "painting.ch2-the-keep",
      "painting.ch3-the-tower",
      "painting.cover",
      "painting.finale-loss",
      "painting.finale-win",
      "painting.keep-crypt~ahead-corridor",
      "painting.keep-crypt~ahead-wall",
      "painting.keep-crypt~left-corridor",
      "painting.keep-crypt~left-wall",
      "painting.keep-crypt~right-corridor",
      "painting.keep-crypt~right-wall",
      "painting.keep-sealed-door",
      "painting.quest-ambush",
      "painting.quest-herald",
      "painting.quest-last-stand",
      "painting.quest-shrine",
      "painting.seal-break-final",
      "painting.tower-basement-map",
      "painting.tower-main-map",
      "painting.tower-top-map",
      "painting.trap-falling-rocks",
      "painting.trap-pit",
      "place.bazaar",
      "place.citadel",
      "place.sanctuary",
      "place.village",
      LINE_ID,
      "seal-break.02~vo-01",
      "seal-break.03~vo-01",
      "snd.warden-phase",
      "tie.line~vo-01",
    ]);
    expect(rows.find((r) => r.id === LINE_ID)?.kind).toBe("line");
    expect(rows.filter((r) => r.id.startsWith("glow.")).length).toBe(1);
    expect(job.lines).toEqual([
      { id: LINE_ID, speaker: "narrator", text: LINE_TEXT },
      {
        id: "chapter-card.01~vo-01",
        speaker: "narrator",
        text: "Hear the herald in Greyford. Then open the forest road.",
      },
      {
        id: "chapter-card.02~vo-01",
        speaker: "narrator",
        text: "Go down into the barrow under the old keep. Find the shrine on the road beside it.",
      },
      {
        id: "chapter-card.03~vo-01",
        speaker: "narrator",
        text: "Open the sealed gate on the Tower road. Break his guard on the Grass Sea. Then climb.",
      },
      {
        id: "chapter-win.01~vo-01",
        speaker: "narrator",
        text: "The roads are open. On the far hill, a fire burns in the old keep, where no one has lived for forty years.",
      },
      {
        id: "chapter-win.03~vo-01",
        speaker: "narrator",
        text: "The gate is open and the last stand held. The Warden's door is open, for now.",
      },
      {
        id: "seal-break.02~vo-01",
        speaker: "narrator",
        text: "The Keep gives up its dead, and a second seal cracks. The Tower waits.",
      },
      {
        id: "seal-break.03~vo-01",
        speaker: "narrator",
        text: "The last stand holds, and the third seal breaks. Only the Warden remains.",
      },
      {
        id: "finale-win.shattered~vo-01",
        speaker: "narrator",
        text: "The shard shatters. The Tower's call goes quiet, and the roads are yours.",
      },
      {
        id: "finale-win.oath~vo-01",
        speaker: "narrator",
        text: "You swear his oath and take up his watch. The Tower called to him once. It will call to you.",
      },
      {
        id: "finale-loss.skulls~vo-01",
        speaker: "narrator",
        text: "The last skull falls. The Tower's shadow covers the land, and the roads are his for good.",
      },
      {
        id: "finale-loss.corruption~vo-01",
        speaker: "narrator",
        text: "One of you hears the Tower call, and goes to it. Without them, the hunt is over.",
      },
      {
        id: "finale-loss.fallen-buildings~vo-01",
        speaker: "narrator",
        text: "Four strongholds have fallen. There is nowhere left to hold, and his raiders own the land.",
      },
      {
        id: "lock.opening~vo-01",
        speaker: "narrator",
        text: "The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring.",
      },
      {
        id: "lock.walked-away~vo-01",
        speaker: "narrator",
        text: "The gate stays shut. Whatever fits that hollow, you don't have it yet.",
      },
      {
        id: "last-stand.opening~vo-01",
        speaker: "narrator",
        text: "On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now.",
      },
      {
        id: "last-stand.fight-won~vo-01",
        speaker: "narrator",
        text: "The last of his guard goes down in the grass. Nothing stands between you and the Tower.",
      },
      {
        id: "ambush.fight-won~vo-01",
        speaker: "narrator",
        text: "The last raider runs. Every scratched crest on their shields was the same shape.",
      },
      {
        id: "boss.opening~vo-01",
        speaker: "narrator",
        text: 'The Warden waits at the top, in what is left of his armour. "I kept it forty years," he says. "Then it spoke."',
      },
      {
        id: "board.phase~vo-01",
        speaker: "narrator",
        text: "The Warden changes.",
      },
      {
        id: "board.falls~vo-01",
        speaker: "narrator",
        text: "The Warden falls.",
      },
      {
        id: "finale-tie.again~vo-01",
        speaker: "narrator",
        text: "Tied again. The draw decides.",
      },
      {
        id: "last-choice.line~vo-01",
        speaker: "narrator",
        text: "The Warden falls. Beneath the keep lies the shard he swore to guard. Shatter it for good, or swear his oath and guard it in his place.",
      },
      {
        id: "tie.line~vo-01",
        speaker: "narrator",
        text: "A tie. Vote once more.",
      },
    ]);
    // The provisional Charon voice, and no moods: audio and caption only (D48, D8).
    expect(job.cast).toEqual([
      {
        id: "narrator",
        name: "Loremaster",
        voice: {
          provider: "gemini-tts",
          voiceId: LOREMASTER_DEFAULT.voice?.voiceId,
          style: expect.any(String),
        },
        moods: [],
      },
    ]);
    expect(job.cast[0]?.voice?.voiceId).toBe("Charon");
    expect(rows.some((r) => r.id.startsWith("portrait."))).toBe(false);
  });

  it("without a line row there is no narrator in the job; inline narration stays silent", () => {
    const packs = tempDir("packs");
    writeStoryPack(packs, "fx");
    const { job, silent } = buildJob("fx", { packsDir: packs });
    expect(job.cast).toEqual([]);
    expect(job.lines).toEqual([]);
    expect(silent.map((s) => s.reason)).toEqual(["legacy-inline"]);
  });
});

describe("A1-8b-1 Done when 3: fake providers, render, pack --drafts, loader", () => {
  // Ruling 8 (#650 item 2): one render per profile on a temp copy of packs/test, with fake
  // providers: painting.cover on the dashboard (with its glow.cover) and one 8:9 trap on the view
  // half, plus the line. Done when 2 pins the full id set. The repo's pack is not changed.
  const ONE_PER_PROFILE: Readonly<Record<string, string>> = {
    "painting.cover": DASHBOARD,
    "painting.trap-pit": VIEW_HALF,
  };
  it("exposes the line and the mask entries on a temp copy of packs/test", async () => {
    const packs = tempDir("packs");
    cpSync(join(REPO_PACKS, "test"), join(packs, "test"), { recursive: true });
    cpSync(join(REPO_PACKS, "base"), join(packs, "base"), { recursive: true });
    const manifestFile = join(packs, "test/pack.yaml");
    const rows = readFileSync(manifestFile, "utf8").split("\n");
    // #463: `last-choice.line~vo-01` is one 134-character line, which the pack step would store as
    // one caption, over the 120-character cap (A1-13, DEC-576). C5/09 shows it as two captions, but
    // `assets:pack` cannot split one line yet, so this render and pack run leaves the row out.
    const kept = rows.filter((row) => {
      if (row.includes('id: "last-choice.line~vo-01"')) return false;
      const still = /^ {2}- \{id: "?([^",]+)"?, type: still,/u.exec(row);
      return (
        still?.[1] === undefined ||
        still[1] === "glow.cover" ||
        Object.hasOwn(ONE_PER_PROFILE, still[1])
      );
    });
    expect(kept.length).toBeLessThan(rows.length);
    writeFileSync(manifestFile, kept.join("\n"));
    const { job } = buildJob("test", { packsDir: packs });
    expect(Object.fromEntries(job.pictures.map((p) => [p.id, p.profiles]))).toEqual(
      Object.fromEntries(Object.entries(ONE_PER_PROFILE).map(([id, profile]) => [id, [profile]])),
    );
    expect(Object.keys(job.profiles).sort()).toEqual([DASHBOARD, VIEW_HALF]);
    const workFolder = tempDir("work");
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ASSET_STUDIO_FAKE_PROVIDERS: "1",
      ASSET_STUDIO_CONFIG_DIR: tempDir("config"),
    };
    let err = "";
    const io = (): {
      env: typeof env;
      cwd: string;
      out: (t: string) => void;
      err: (t: string) => void;
    } => ({
      env,
      cwd: tempDir("cwd"),
      out: () => {},
      err: (t) => {
        err += t;
      },
    });
    const common = ["test", "--packs-dir", packs, "--work-folder", workFolder];
    expect(await runRender([...common, "--ai"], io()), err).toBe(0);
    expect(await runPack([...common, "--drafts"], io()), err).toBe(0);
    const loaded = loadPackV2Dir(join(packs, "test"), packs);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok || loaded.kind !== "story") throw new Error("the temp copy is a story pack");
    const { indexed } = indexPackAssets(join(packs, "test"), loaded.pack);
    const line = indexed.get(LINE_ID);
    expect(line?.kind).toBe("line");
    expect(line?.absolute.endsWith(".m4a")).toBe(true);
    expect(indexed.get("glow.cover")?.kind).toBe("glow");
    expect(indexed.has("painting.cover")).toBe(true);
    // The index caption is the exact locked text.
    const index = JSON.parse(readFileSync(join(packs, "test/assets/index.json"), "utf8")) as {
      assets: Record<string, { captions: string[]; size?: { width: number; height: number } }>;
    };
    expect(index.assets[LINE_ID]?.captions).toEqual([LINE_TEXT]);
    // Each picture is rendered at its own profile's size, the glow mask at the cover's.
    for (const [id, profile] of [...Object.entries(ONE_PER_PROFILE), ["glow.cover", DASHBOARD]]) {
      const size = DEFAULT_PROFILES[profile as string];
      expect(index.assets[id as string]?.size, id).toEqual(size);
    }
    writeFileSync(join(workFolder, ".keep"), "");
  }, 60_000);
});

describe("A1-8b-1 Done when 7: packs/test/assets has the 24 packed line and sound files and no index", () => {
  it("has the 24 packed m4a files (23 lines, 1 sound) and no index.json or hash-named file", async () => {
    const { readdirSync } = await import("node:fs");
    const names = readdirSync(join(REPO_PACKS, "test/assets"));
    const packed = [
      "seal-break.01~vo-01.m4a",
      "chapter-card.01~vo-01.m4a",
      "chapter-card.02~vo-01.m4a",
      "chapter-card.03~vo-01.m4a",
      "chapter-win.01~vo-01.m4a",
      "chapter-win.03~vo-01.m4a",
      "seal-break.02~vo-01.m4a",
      "seal-break.03~vo-01.m4a",
      "finale-win.shattered~vo-01.m4a",
      "finale-win.oath~vo-01.m4a",
      "finale-loss.skulls~vo-01.m4a",
      "finale-loss.corruption~vo-01.m4a",
      "finale-loss.fallen-buildings~vo-01.m4a",
      // #463, Bob's ticks of 2026-12-08: the battle-option quest lines, the Warden, board and
      // finale-tie lines, and the Warden phase-change sound.
      "lock.opening~vo-01.m4a",
      "lock.walked-away~vo-01.m4a",
      "last-stand.opening~vo-01.m4a",
      "last-stand.fight-won~vo-01.m4a",
      "ambush.fight-won~vo-01.m4a",
      "boss.opening~vo-01.m4a",
      "board.phase~vo-01.m4a",
      "board.falls~vo-01.m4a",
      "finale-tie.again~vo-01.m4a",
      "last-choice.line~vo-01.m4a",
      "tie.line~vo-01.m4a",
      "snd.warden-phase.m4a",
    ];
    expect(names.filter((n) => n === "index.json" || /^[0-9a-f]{64}\./.test(n))).toEqual([]);
    expect(names.filter((n) => n.endsWith(".m4a")).sort()).toEqual([...packed].sort());
  });
});
