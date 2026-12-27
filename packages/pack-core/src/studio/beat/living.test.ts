// `pnpm beat effect|tower|ending` (#1328), on copies of the fixture and workshop packs.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runBeat } from "../index.ts";

const PACKS = resolve(import.meta.dirname, "../../../../../packs");
type Json = Record<string, unknown>;
type Beat = Json & { clips: Json[] };
type Pack = { assets: Record<string, Json>; beats: Json[] };

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-living-"));
  for (const name of ["base", "story"]) {
    cpSync(join(PACKS, "fixture", name), join(root, name), { recursive: true });
  }
  cpSync(join(PACKS, "workshop"), join(root, "workshop"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const text = (dir = "workshop") => readFileSync(join(root, dir, "pack.json"), "utf8");
const read = (dir = "workshop") => JSON.parse(text(dir)) as Pack;
const edit = (change: (pack: Pack) => void, dir = "workshop") => {
  const pack = read(dir);
  change(pack);
  writeFileSync(join(root, dir, "pack.json"), JSON.stringify(pack, null, 2));
};
const campfire = () => read().assets["beat.campfire"] as Beat;
const last = () => campfire().clips.at(-1);

async function beat(...args: string[]) {
  let out = "";
  let err = "";
  const code = await runBeat(args.includes("story") ? [...args, "--base", "base"] : args, {
    cwd: root,
    out: (line) => {
      out += line;
    },
    err: (line) => {
      err += line;
    },
  });
  return { code, out, err };
}

/** It says why, and the pack is as it was. */
async function refused(args: string[], why: RegExp, dir = "workshop") {
  const before = text(dir);
  const { code, err } = await beat(...args);
  expect(err).toMatch(why);
  expect(code).not.toBe(0);
  expect(text(dir)).toBe(before);
}

describe("beat effect", () => {
  const effect = (...args: string[]) => ["effect", "workshop", "campfire", ...args];

  it("lasts as long as its picture, on the first free row", async () => {
    const { code, out, err } = await beat(...effect("bats", "--picture", "road", "--every", "90s"));
    expect([code, err]).toEqual([0, ""]);
    expect(out).toBe("on beat.campfire: bats on road, as long as its picture, row 5\n");
    expect(last()).toEqual({
      ...{ id: "bats", track: "visual", kind: "bats", picture: "road", row: 5, everyMs: 90_000 },
    });
  });

  it("goes on to the end of its picture with --at alone, and takes a row that is free then", async () => {
    edit((pack) => {
      const mist = (pack.assets["beat.campfire"] as Beat).clips.find(
        (one) => one.id === "far-mist",
      );
      Object.assign(mist as Json, { startMs: 0, durationMs: 4000 });
    });
    const place = ["--place", "0.4:0.3:0.2:0.5"];
    await beat(
      ...effect("light", "--picture", "road", ...place, "--at", "4s", "--strength", "0.5"),
    );
    expect(last()).toMatchObject({ id: "light", startMs: 4000, durationMs: 12_000, strength: 0.5 });
    expect(last()).not.toHaveProperty("row");
    await beat(...effect("light", "--picture", "road", ...place, "--at", "6s", "--for", "500ms"));
    expect(last()).toMatchObject({ id: "light-2", row: 5, startMs: 6000, durationMs: 500 });
  });

  it("takes every setting an effect has", async () => {
    edit((pack) => {
      pack.assets["mask.road"] = {
        ...{ type: "atomic", kind: "image", file: "art/road.webp", status: "final" },
        mask_of: "painting.campfire",
      };
    });
    const mask = read().assets["mask.road"];
    const figure = ["figure", "--picture", "road", "--over", "2", "--mask", "mask.road"];
    const how = ["--place", "0.1:0.2:0.3:0.4", "--pass", "12s", "--speed", "0.5", "--row", "7"];
    expect(await beat(...effect(...figure, ...how))).toMatchObject({ code: 0, err: "" });
    expect(last()).toEqual({
      ...{ id: "figure", track: "visual", kind: "figure", picture: "road", over: 2, row: 7 },
      ...{ mask: "mask.road", place: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } },
      ...{ atMs: 12_000, speed: 0.5 },
    });
    expect(read().assets["mask.road"]).toEqual(mask);

    const fire = ["fire", "--picture", "road", "--over", "1", "--art", "fire.campfire"];
    await beat(...effect(...fire, "--place", "0.4:0.4:0.2:0.4", "--foot", "0.7"));
    expect(last()).toMatchObject({ id: "fire-2", art: "fire.campfire", foot: 0.7 });
    const { out } = await beat("show", "workshop", "campfire");
    expect(out).toContain(
      "figure on road, in front of image 2, at 0.1:0.2:0.3:0.4, mask mask.road, strength 1, speed 0.5, passes once at 12 s",
    );
    expect(out).toMatch(/fire-2: .*foot 0\.7, art fire\.campfire/);
    const { out: json } = await beat("show", "workshop", "campfire", "--json");
    const clips = JSON.parse(json).parts[0].clips as { id: string; effect?: Json }[];
    expect(clips.find((one) => one.id === "figure")?.effect).toMatchObject({ atMs: 12_000 });
  });

  it("refuses what the compiler refuses, and says it in words", async () => {
    await refused(effect("water", "--picture", "road"), /EF-5.*needs a mask/);
    await refused(
      ["effect", "story", "crossroads", "mist", "--picture", "post", "--over", "3"],
      /EF-3/,
      "story",
    );
    await refused(effect("mist", "--picture", "road", "--row", "0"), /TL-3.*overlaps far-mist/);
    await refused(effect("mist", "--picture", "road", "--at", "15s", "--for", "3s"), /EF-2/);
    await refused(effect("water", "--picture", "road", "--mask", "gone"), /gone/);
  });

  it("refuses what makes no sense before that", async () => {
    await refused(
      effect("mist", "--picture", "sky"),
      /no picture clip sky\. Its pictures are: road/,
    );
    await refused(effect("mist", "--picture", "road", "--for", "3s"), /add --at/);
    await refused(effect("mist", "--picture", "road", "--at", "16s"), /has ended by 16 s/);
    await refused(effect("mist", "--picture", "road", "--strength", "3"), /strength/);
    await refused(effect("mist", "--picture", "road", "--color", "grey"), /six hex digits/);
    await refused(effect("mist"), /PS-USAGE-1: say which picture/);
    await refused(effect("rain", "--picture", "road"), /an effect is light, mist/);
    await refused(effect("light", "--picture", "road", "--place", "0:0:1"), /--place is/);
    await refused(effect("light", "--picture", "road", "--place", "0:0:1:1:0"), /--place is/);
    await refused(effect("mist", "--picture", "road", "--speed", "fast"), /--speed is a number/);
  });

  it("never writes to a story's base pack", async () => {
    const id = read("base").beats.map((one) => String(one.id));
    edit((pack) => {
      pack.assets["beat.shared"] = {
        ...{ type: "timeline", durationMs: 2000 },
        clips: [
          { id: "one", track: "picture", ref: "painting.shared", startMs: 0, durationMs: 2000 },
        ],
      };
      pack.assets["painting.shared"] = { type: "atomic", kind: "image", status: "draft" };
    }, "base");
    const before = text("base");
    for (const args of [
      ["effect", "story", "beat.shared", "mist", "--picture", "one"],
      ["tower", "story", "beat.shared", "tower.new", "--at", "0s", "--sound", "3"],
      ["ending", "story", "beat.shared", "loop"],
    ]) {
      await refused(args, /beat\.shared belongs to the base pack/, "story");
    }
    expect(text("base")).toBe(before);
    expect(id.length).toBeGreaterThan(0);
  });
});

describe("beat tower", () => {
  const tower = (...args: string[]) => ["tower", "workshop", "campfire", ...args];

  it("writes a new cue as a draft, and only marks the start of a sound", async () => {
    const { code, out } = await beat(...tower("tower.howl", "--at", "8s", "--sound", "12"));
    expect(code).toBe(0);
    expect(out).toContain("draft  tower.howl: Tower sound 12");
    expect(out).toContain("Nothing was sent to a Tower.");
    expect(read().assets["tower.howl"]).toEqual({
      ...{ type: "atomic", kind: "tower_cue", status: "draft" },
      tower: { kind: "sound", sound: 12 },
    });
    expect(last()).toEqual({
      ...{ id: "tower-howl", track: "tower", ref: "tower.howl", startMs: 8000, durationMs: 1000 },
    });
  });

  it("takes a light sequence, and named lights from a file", async () => {
    await beat(...tower("tower.flare", "--at", "1s", "--for", "2s", "--sequence", "flareThenFade"));
    expect(read().assets["tower.flare"]).toMatchObject({
      tower: { kind: "lights", sequence: "flareThenFade" },
    });
    const lights = { ledge: [{ position: "northeast", style: "on" }] };
    writeFileSync(join(root, "lights.json"), JSON.stringify(lights));
    await beat(...tower("tower.ledge", "--at", "0s", "--for", "1s", "--lights", "lights.json"));
    expect(read().assets["tower.ledge"]).toMatchObject({ tower: { kind: "lights", lights } });
  });

  it("plays a cue that is there again, and never changes it", async () => {
    const before = read().assets["tower.wolves"];
    expect((await beat(...tower("tower.wolves", "--at", "12s"))).code).toBe(0);
    expect(last()).toMatchObject({ id: "tower-wolves", ref: "tower.wolves", startMs: 12_000 });
    expect(read().assets["tower.wolves"]).toEqual(before);
    await refused(tower("tower.wolves", "--at", "9s", "--sound", "3"), /is not changed/);
  });

  it("refuses what the Tower or the beat cannot do", async () => {
    await refused(tower("tower.x", "--at", "1s"), /is new, so say what it does/);
    await refused(tower("tower.x", "--at", "1s", "--sound", "300"), /TW-1/);
    await refused(tower("tower.x", "--at", "1s", "--for", "1s", "--sequence", "dance"), /TW-1/);
    await refused(tower("tower.x", "--at", "1s", "--sequence", "twinkle"), /--for/);
    await refused(
      tower("tower.x", "--at", "1s", "--sound", "1", "--sequence", "twinkle"),
      /one thing/,
    );
    await refused(
      tower("tower.x", "--at", "1s", "--lights", "gone.json"),
      /cannot read the lights/,
    );
    await refused(tower("tower.x", "--sound", "1"), /--at/);
    await refused(tower("tower.x", "--at", "16s", "--sound", "1"), /16 s long/);
    await refused(tower("fire.campfire", "--at", "1s"), /is a image, not a tower_cue/);
    // The doorways flicker from 3 s to the end.
    await refused(
      tower("tower.x", "--at", "5s", "--for", "1s", "--sequence", "twinkle"),
      /TL-3.*overlaps doorways/,
    );
  });
});

describe("beat ending", () => {
  const ending = (...args: string[]) => ["ending", "workshop", "campfire", ...args];
  const second = (durationMs: number) =>
    edit((pack) => {
      pack.assets["beat.next"] = {
        ...{ type: "timeline", durationMs },
        clips: [{ id: "road", track: "picture", ref: "painting.campfire", startMs: 0, durationMs }],
      };
    });

  it("holds, loops, or goes to another beat by either of its names", async () => {
    const { out } = await beat(...ending("loop"));
    expect(out).toBe("beat.campfire starts again. Before, it holds.\n");
    expect(campfire().ending).toEqual({ kind: "loop" });
    second(2000);
    await beat(...ending("go-to", "beat.next", "--in", "crossfade", "--in-for", "1.5s"));
    expect(campfire().ending).toEqual({
      ...{ kind: "go-to", beat: "beat.next" },
      in: { kind: "crossfade", durationMs: 1500 },
    });
    // The binding's id is stored as the timeline's.
    await beat("ending", "workshop", "beat.next", "go-to", "campfire");
    expect(read().assets["beat.next"]?.ending).toEqual({ kind: "go-to", beat: "beat.campfire" });
    const { out: shown } = await beat("show", "workshop", "campfire");
    expect(shown).toContain("then goes to beat.next with a crossfade of 1.5 s");
    await beat(...ending("hold"));
    expect(campfire().ending).toEqual({ kind: "hold" });
  });

  it("refuses an ending that cannot play", async () => {
    await refused(ending("go-to", "nowhere"), /PS-BEAT-1/);
    await refused(ending("go-to"), /which beat it goes to/);
    await refused(ending("loop", "campfire"), /goes to no other beat/);
    await refused(ending("stop"), /hold, loop or go-to/);
    await refused(ending("go-to", "campfire", "--in", "flash"), /with its length/);
    await refused(ending("go-to", "campfire", "--in-for", "1s"), /needs --in/);
    second(400);
    await refused(["ending", "workshop", "beat.next", "loop"], /EN-2/);
    await refused(["ending", "workshop", "beat.next", "go-to", "beat.next"], /EN-2/);
  });

  it("refuses a beat that is no timeline yet, or draws one of several", async () => {
    const chain = ["ending", "story", "crossroads", "go-to", "chapter-1"];
    await refused(chain, /chapter-1 is not a timeline yet/, "story");
    second(2000);
    edit((pack) => {
      pack.beats.push({
        ...{ id: "either", beat: "chapter.start", scope: {} },
        pool: { refs: ["beat.campfire", "beat.next"] },
      });
    });
    await refused(ending("go-to", "either"), /draws one of beat\.campfire, beat\.next/);
  });
});

it("names a Tower cue that is approved, or that changed after it was", async () => {
  const cue = (pack: Pack, id: string) => pack.assets[id] as Json;
  const sound = { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 5 } };
  edit((pack) => {
    pack.assets["tower.approved"] = { ...sound, status: "final" };
    pack.assets["tower.old"] = { ...sound };
  });
  cpSync(join(root, "workshop"), join(root, "earlier"), { recursive: true });
  const check = async () => (await beat("check", "workshop", "--since", "earlier")).out;
  expect(await check()).not.toMatch(/^(?:error|final)/m);
  edit((pack) => {
    pack.assets["tower.none"] = { ...sound };
    pack.assets["tower.new"] = { ...sound, status: "final" };
    pack.assets["tower.fine"] = { ...sound, status: "draft" };
    cue(pack, "tower.wolves").status = "final";
    cue(pack, "tower.approved").tower = { kind: "sound", sound: 6 };
    cue(pack, "tower.approved").lore = "Another note.";
  });
  const lines = (await check()).split("\n").filter((line) => /^(?:error|final)/.test(line));
  expect(lines).toEqual([
    expect.stringMatching(/^error {2}assets\.tower\.none .*is new and has no status/),
    expect.stringMatching(/^final {2}assets\.tower\.wolves .*was a draft/),
    expect.stringMatching(/^final {2}assets\.tower\.approved .*does something else on the Tower/),
    expect.stringMatching(/^final {2}assets\.tower\.new .*is new/),
  ]);
});
