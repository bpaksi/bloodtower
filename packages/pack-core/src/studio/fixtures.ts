// Test fixtures: a small pack-v3 base pack and a story pack over it, written to a temp folder.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const pool = (refs: string[]) => ({ type: "pool", refs });

/** A PNG header of the given size: enough for the size reader. */
export const png = (width: number, height: number): Buffer => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
};

/**
 * A base pack with one character and two moods, a two-variant voice pool and these gaps:
 * `sage-sad` and `hall-voice-1` have no file, `hall-voice-2` is a draft, `empty-bag` and the
 * sage's `anchor` slot have no variants, and the `sad` mood has no voice delivery.
 */
export const basePack = () => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: {
    sage: {
      name: "Sage",
      profile: { race: "elf", accent: "soft northern", notes: "lore only" },
      voice: { voice: "v1", style: "calm", moods: { angry: { style: "sharp", pace: 1.2 } } },
      presentation: {
        default: {
          portrait: pool(["sage-portrait"]),
          mouths: pool(["sage-mouth"]),
          anchor: pool([]),
        },
        moods: { sad: { portrait: pool(["sage-sad"]) }, angry: {} },
      },
    },
  },
  assets: {
    "sage-portrait": {
      type: "atomic",
      kind: "portrait",
      file: "portraits/sage-portrait.png",
      prompt: "an old elf",
    },
    "sage-sad": { type: "atomic", kind: "portrait", prompt: "an old elf, weeping" },
    "sage-mouth": { type: "atomic", kind: "mouth_set", file: "mouths/sage-mouth.png" },
    "hall-voice-1": { type: "atomic", kind: "voice", text: "Welcome. [pause 1] Sit." },
    "hall-voice-2": {
      type: "atomic",
      kind: "voice",
      text: "Sit, traveller.",
      file: "voice/hall-voice-2.wav",
      status: "draft",
    },
    "hall-voices": pool(["hall-voice-1", "hall-voice-2"]),
    "hall-line": { type: "atomic", kind: "caption", text: "Welcome. [pause 1] Sit." },
    "hall-scene": {
      type: "composite",
      layers: { speaker: { character: "sage", mood: "angry" }, voice: "hall-voices" },
    },
    "sad-scene": {
      type: "composite",
      layers: { speaker: { character: "sage", mood: "sad" }, voice: "hall-voice-1" },
    },
    "empty-bag": pool([]),
    rumble: { type: "atomic", kind: "tower_cue", cue: "rumble" },
  },
});

/**
 * A story over the base: `keep-bg` has no file, the replaced `sage-mouth` has none either, and
 * `keep-scene` names a mood the sage does not have.
 */
export const storyPack = () => ({
  format: "pack-v3",
  kind: "story",
  id: "ruined-keep",
  extends: "base",
  version: "0.1.0",
  name: "The Ruined Keep",
  assets: {
    "keep-bg": { type: "atomic", kind: "image", prompt: "a ruined keep at dusk" },
    "keep-scene": {
      type: "composite",
      layers: { backdrop: "keep-bg", speaker: { character: "sage", mood: "furious" } },
    },
  },
  overrides: {
    assets: {
      "sage-mouth": {
        op: "replace",
        value: { type: "atomic", kind: "mouth_set", prompt: "redrawn mouths" },
      },
    },
  },
});

/** A temp folder with `base/` (and its media) and `ruined-keep/`. */
export function makePacks(): { root: string; base: string; story: string } {
  const root = mkdtempSync(join(tmpdir(), "pack-studio-"));
  const write = (path: string, data: string | Buffer): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  write("base/pack.json", `${JSON.stringify(basePack(), null, 2)}\n`);
  write("base/portraits/sage-portrait.png", png(64, 64));
  write("base/mouths/sage-mouth.png", png(64, 64));
  write("base/voice/hall-voice-2.wav", "RIFF");
  write("ruined-keep/pack.json", `${JSON.stringify(storyPack(), null, 2)}\n`);
  return { root, base: join(root, "base"), story: join(root, "ruined-keep") };
}
