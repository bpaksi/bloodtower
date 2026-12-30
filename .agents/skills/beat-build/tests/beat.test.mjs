// Run: node --test .agents/skills/beat-build/tests/beat.test.mjs
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadStudioPack } from "../../../../packages/pack-core/src/studio/index.ts";
import { lengths, put } from "../beat.mjs";

const FIXTURE = resolve(import.meta.dirname, "../../../../packs/fixture");
let root;
let file;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "beat-build-"));
  cpSync(FIXTURE, root, { recursive: true });
  file = join(root, "story", "pack.json");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const open = () => loadStudioPack(join(root, "story"), { baseDir: join(root, "base") });
const read = () => JSON.parse(readFileSync(file, "utf8"));
const edit = (change) => {
  const pack = read();
  change(pack);
  writeFileSync(file, `${JSON.stringify(pack, null, 2)}\n`);
};
/** An older beat of a picture, then a line. */
const OLD = "seq.build-test";
const start = () =>
  edit((pack) => {
    const voice = Object.keys(pack.assets).find((id) => pack.assets[id].kind === "voice");
    const image = Object.keys(pack.assets).find((id) => pack.assets[id].kind === "image");
    Object.assign(pack.assets, {
      "vo.test": { ...pack.assets[voice], status: undefined },
      "vo.test.caption": { type: "atomic", kind: "caption", text: "The road is long." },
      "painting.test": { ...pack.assets[image], status: undefined },
      "say.test": { type: "composite", layers: { voice: "vo.test" } },
      [OLD]: { type: "chain", steps: [{ ref: "painting.test" }, { ref: "say.test" }] },
    });
    pack.beats.push({ id: "road", beat: "space.arrive", scope: {}, pool: { refs: [OLD] } });
  });
const timeline = (...more) => ({
  durationMs: 8000,
  clips: [
    { id: "road", track: "picture", ref: "painting.test", startMs: 0, durationMs: 8000 },
    {
      id: "line-1",
      track: "dialogue",
      voice: "vo.test",
      caption: "vo.test.caption",
      startMs: 1000,
      durationMs: 3000,
    },
    ...more,
  ],
});
const refuses = async (given, words, beat = "road") => {
  const before = readFileSync(file, "utf8");
  await assert.rejects(put(await open(), beat, given), words);
  assert.equal(readFileSync(file, "utf8"), before);
};

describe("beat-build", () => {
  beforeEach(start);

  it("measures what the beat plays", async () => {
    const [line, ...more] = await lengths(await open(), "road");
    assert.equal(line.id, "vo.test");
    assert.ok(line.ms > 0);
    assert.deepEqual(more, []);
  });

  it("turns an older beat into its own timeline and keeps the older one", async () => {
    const pieces = {
      "cap.new": { kind: "caption", text: "It is dark." },
      "painting.new": { kind: "image", prompt: "The road at dusk.", lore: "The road." },
    };
    const line = { id: "line-2", track: "dialogue", caption: "cap.new" };
    const given = timeline({ ...line, startMs: 5000, durationMs: 2500 });
    edit((pack) => {
      pack.assets["painting.new"] = { ...pack.assets["painting.test"], status: "draft" };
    });
    const wrote = await put(await open(), "road", { context: "Dusk.", pieces, timeline: given });
    assert.deepEqual(wrote, ["context", "cap.new", "painting.new", "beat.road"]);
    const now = read();
    const beat = now.beats.find(({ id }) => id === "road");
    assert.deepEqual(beat.pool.refs, ["beat.road"]);
    assert.equal(beat.context, "Dusk.");
    assert.equal(now.assets[OLD].type, "chain");
    assert.equal(now.assets["cap.new"].status, undefined);
    assert.equal(now.assets["painting.new"].lore, "The road.");
    assert.equal(now.assets["painting.new"].status, undefined);
  });

  it("writes the same timeline again, unless something else plays it", async () => {
    await put(await open(), "road", { timeline: timeline() });
    await put(await open(), "road", { timeline: { ...timeline(), durationMs: 9000 } });
    assert.equal(read().assets["beat.road"].durationMs, 9000);
    assert.equal(read().assets["beat.road~2"], undefined);
    edit((pack) => {
      pack.beats.push({ ...pack.beats.at(-1), id: "other" });
    });
    await put(await open(), "road", { timeline: timeline() });
    assert.equal(read().assets["beat.road"].durationMs, 9000);
    assert.equal(read().assets["beat.road~2"].durationMs, 8000);
  });

  it("writes no status, takes no media, and writes nothing when it refuses", async () => {
    const caption = { kind: "caption", text: "The road is short." };
    await refuses({ pieces: { "cap.x": { ...caption, status: "final" } } }, /holds "status"/);
    await refuses({ pieces: { "snd.x": { kind: "sfx", file: "a.m4a" } } }, /pnpm beat add/);
    await refuses({ pieces: { "snd.x": { kind: "sfx", prompt: "A crow." } } }, /has no file yet/);
  });

  it("retimes a timeline that does not show the caption beside its voice", async () => {
    const clips = timeline().clips.map((clip) =>
      clip.id === "line-1" ? { ...clip, caption: "cap.shown" } : clip,
    );
    edit((pack) => {
      pack.assets["cap.shown"] = { type: "atomic", kind: "caption", text: "Shown." };
      pack.assets["beat.road"] = { type: "timeline", durationMs: 8000, clips };
      pack.beats.find((one) => one.id === "road").pool.refs = ["beat.road"];
    });
    await put(await open(), "road", { timeline: { durationMs: 9000, clips } });
    assert.equal(read().assets["beat.road"].durationMs, 9000);
  });

  it("rewords or drops an existing line only with --rewrite", async () => {
    const caption = { kind: "caption", text: "The road is short." };
    await refuses({ pieces: { "vo.test.caption": caption } }, /has words already/);
    const silent = timeline();
    silent.clips[1] = { ...silent.clips[1], caption: undefined };
    await refuses({ timeline: silent }, /leaves out lines the beat plays: vo\.test\.caption/);
    await put(await open(), "road", { pieces: { "vo.test.caption": caption } }, { rewrite: true });
    assert.equal(read().assets["vo.test.caption"].text, "The road is short.");
  });

  it("keeps the author's words, the base pack and the compiler's rules", async () => {
    await put(await open(), "road", { context: "Dusk." });
    await refuses({ context: "Dawn." }, /has a context already/);
    const base = JSON.parse(readFileSync(join(root, "base", "pack.json"), "utf8"));
    await refuses({ context: "Dawn." }, /beat of the base pack/, base.beats[0].id);
    await refuses({ context: "Dawn." }, /has no beat called/, "nowhere");
    const late = {
      id: "x",
      track: "picture",
      ref: "painting.test",
      startMs: 7000,
      durationMs: 5000,
    };
    await refuses({ timeline: timeline(late) }, /compiler would refuse/);
    await refuses({ timelines: {} }, /has no "timelines"/);
  });
});
