// `pnpm beat show|add|check` (#1315), on copies of the fixture packs.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPiece, draftGuard, runBeat, soundMs } from "../index.ts";
import { loadStudioPack } from "../pack.ts";

const FIXTURE = resolve(import.meta.dirname, "../../../../../packs/fixture");
const MEDIA = join(FIXTURE, "story", "assets");
const LINE = join(MEDIA, "chapter-card.01~vo-01.m4a");

type Json = Record<string, unknown>;
type Pack = { assets: Record<string, Json & { clips: Json[]; stack: Json[] }> };

let root: string;
let base: string;
let story: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-beat-"));
  base = join(root, "base");
  story = join(root, "story");
  cpSync(join(FIXTURE, "base"), base, { recursive: true });
  cpSync(join(FIXTURE, "story"), story, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const text = (dir = story) => readFileSync(join(dir, "pack.json"), "utf8");
const read = (dir = story) => JSON.parse(text(dir)) as Pack;
const edit = (change: (pack: Pack) => void, dir = story) => {
  const pack = read(dir);
  change(pack);
  writeFileSync(join(dir, "pack.json"), `${JSON.stringify(pack, null, 2)}\n`);
};
const files = (dir = story) => readdirSync(dir, { recursive: true }).map(String).sort();
const clip = (id: string) => read().assets["tl.crossroads"]?.clips.find((one) => one.id === id);

/** Run one command in the temp folder. A story is given its base. */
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

/** A silent WAV file of this length. */
function wav(ms: number, streamed = false): Buffer {
  const data = Math.round((ms / 1000) * 16_000);
  const bytes = Buffer.alloc(44 + data);
  bytes.write("RIFF", 0, "latin1");
  bytes.writeUInt32LE(36 + data, 4);
  bytes.write("WAVEfmt ", 8, "latin1");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "latin1");
  bytes.writeUInt32LE(streamed ? 0xffff_ffff : data, 40);
  return bytes;
}

describe("beat show", () => {
  it("prints a beat in story order, with its times and what is missing", async () => {
    edit((pack) => {
      // It has a prompt and no picture yet.
      Object.assign(pack.assets["painting.crossroads"] as Json, {
        file: undefined,
        stack: undefined,
      });
    });
    const { code, out } = await beat("show", "story", "crossroads");
    expect(code).toBe(0);
    expect(out).toContain("crossroads  space.arrive");
    expect(out).toContain("tl.crossroads (timeline, 8 s, then holds)");
    const order = ["road:", "line-1", "post:", "line-2"].map((word) => out.indexOf(word));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out).toContain('"The signpost points three ways."');
    expect(out).toContain("comes in with a crossfade of 1 s");
    expect(out).toMatch(/Needs \(\d+\):[\s\S]*painting\.crossroads/);
  });

  it("shows every beat of a pack, a chain and a timeline alike, as JSON too", async () => {
    const { code, out } = await beat("show", "story", "--json");
    expect(code).toBe(0);
    const reports = JSON.parse(out) as { id: string; parts: { type: string; clips: Json[] }[] }[];
    const types = new Set(reports.flatMap((one) => one.parts.map((part) => part.type)));
    expect([...types]).toEqual(expect.arrayContaining(["chain", "timeline"]));
    expect(reports.find((one) => one.id === "crossroads")?.parts[0]?.clips).toHaveLength(7);
    expect(reports.every((one) => one.parts.every((part) => part.clips.length > 0))).toBe(true);
  });

  it("names the beats there are when one is not there", async () => {
    const { code, err } = await beat("show", "story", "nope");
    expect(code).toBe(1);
    expect(err).toMatch(/^PS-BEAT-1: .*crossroads/);
  });
});

describe("beat add", () => {
  it("adds a picture as a draft, and gives it the rest of the beat", async () => {
    edit((pack) => {
      const clips = pack.assets["tl.crossroads"]?.clips ?? [];
      Object.assign(clips.find((one) => one.id === "post") as Json, { durationMs: 4000 });
    });
    const { code, out, err } = await beat(
      ...["add", "story", "painting.dusk", "--kind", "image"],
      ...["--file", join(MEDIA, "painting.crossroads.png")],
      ...["--beat", "crossroads", "--at", "7s"],
    );
    expect([code, err]).toEqual([0, ""]);
    expect(out).toMatch(/draft {2}painting\.dusk \(image, \d+ × \d+\)/);
    const asset = read().assets["painting.dusk"];
    expect(asset).toMatchObject({ status: "draft", kind: "image" });
    expect(existsSync(join(story, String(asset?.file)))).toBe(true);
    expect(clip("painting-dusk")).toMatchObject({
      track: "picture",
      startMs: 7000,
      durationMs: 1000,
    });
  });

  it("adds a stack of three images as one take, and keeps the earlier file in rejects", async () => {
    const before = read().assets["painting.crossroads"] as Json;
    const layer = (n: number, rest: string) => [
      "--layer",
      `${join(MEDIA, `painting.crossroads~${n}.png`)};${rest}`,
    ];
    const { code, err } = await beat(
      ...["add", "story", "painting.crossroads"],
      ...["--file", join(MEDIA, "painting.crossroads.png")],
      ...layer(1, "name=Sky;travel=0.02"),
      ...layer(2, "name=Mist;travel=0.05;drift=0.01"),
      ...layer(3, "name=Post;travel=0.2"),
      // The fixture's pictures have no status, which counts as final.
      "--final",
    );
    expect([code, err]).toEqual([0, ""]);
    const asset = read().assets["painting.crossroads"];
    expect(asset?.status).toBe("draft");
    expect(asset?.stack.map((one) => [one.name, one.travel])).toEqual([
      ["Sky", 0.02],
      ["Mist", 0.05],
      ["Post", 0.2],
    ]);
    expect(asset?.rejects).toContain(before.file);
    expect(asset?.file).not.toBe(before.file);
    // The old take stays on disk.
    expect(existsSync(join(story, String(before.file)))).toBe(true);
    const { code: checked, out } = await beat("check", "story", "crossroads");
    expect([checked, out]).toEqual([0, expect.not.stringContaining("error  ")]);
  });

  it("places a voice line and an ambience at their measured length", async () => {
    writeFileSync(join(root, "rain.wav"), wav(3200));
    const voice = await beat(
      ...["add", "story", "vo.dusk", "--kind", "voice", "--file", LINE],
      ...["--beat", "crossroads", "--at", "2500ms"],
    );
    expect(voice).toMatchObject({ code: 0, err: "" });
    expect(clip("vo-dusk")).toMatchObject({ track: "dialogue", startMs: 2500, durationMs: 2500 });
    const rain = await beat(
      ...["add", "story", "amb.rain", "--kind", "ambient", "--file", "rain.wav"],
      ...["--beat", "crossroads", "--at", "1s", "--row", "1"],
    );
    expect(rain).toMatchObject({ code: 0, err: "" });
    expect(clip("amb-rain")).toMatchObject({ track: "ambience", startMs: 1000, durationMs: 3200 });
    expect(read().assets["amb.rain"]?.status).toBe("draft");
  });

  it("refuses a bad clip by the compiler's own rule, and leaves the pack as it was", async () => {
    const before = [text(), files()];
    // A second line over the first one, on the same row.
    const { code, err } = await beat(
      ...["add", "story", "vo.dusk", "--kind", "voice", "--file", LINE],
      ...["--beat", "crossroads", "--at", "1s"],
    );
    expect(code).toBe(1);
    expect(err).toMatch(/^PS-BEAT-3: [\s\S]*TL-\d+: /);
    expect([text(), files()]).toEqual(before);
  });

  it("never writes to the base pack from a story", async () => {
    const before = [text(base), files(base), text(), files()];
    const { code, err } = await beat(
      ...["add", "story", "bd.dawn", "--file", join(MEDIA, "painting.crossroads.png")],
    );
    expect(code).toBe(1);
    expect(err).toMatch(/^PS-BEAT-2: bd\.dawn belongs to the base pack base/);
    expect([text(base), files(base), text(), files()]).toEqual(before);
  });

  it("does not write over a pack that somebody else changed since it was read", async () => {
    const pack = await loadStudioPack(story, { baseDir: base });
    edit((raw) => {
      (raw as unknown as Json).tagline = "Edited meanwhile.";
    });
    const before = [text(), files()];
    await expect(
      addPiece(pack, {
        id: "painting.dusk",
        kind: "image",
        file: join(MEDIA, "painting.crossroads.png"),
      }),
    ).rejects.toMatchObject({ code: "PS-PACK-5" });
    expect([text(), files()]).toEqual(before);
  });

  it("replaces an approved piece only with --final", async () => {
    edit((pack) => {
      Object.assign(pack.assets["painting.crossroads"] as Json, { status: "final" });
    });
    const args = [
      ...["add", "story", "painting.crossroads"],
      ...["--file", join(MEDIA, "painting.crossroads.png")],
    ];
    const before = text();
    expect((await beat(...args)).code).toBe(1);
    expect(text()).toBe(before);
    expect((await beat(...args, "--final")).code).toBe(0);
    // Even then it is a draft: only Bob approves (DEC-384).
    expect(read().assets["painting.crossroads"]?.status).toBe("draft");
  });

  it.each([
    ["no kind for a new piece", ["painting.dusk", "--file", LINE], 1, /PS-BEAT-2: .*--kind/],
    ["a file of another kind", ["x.y", "--kind", "image", "--file", LINE], 1, /PS-BEAT-2: .*image/],
    ["a time with no unit", ["x.y", "--beat", "crossroads", "--at", "3"], 2, /--at is a time/],
    [
      "a caption for a clip that is already there",
      [
        ...["painting.crossroads", "--file", join(MEDIA, "painting.crossroads.png")],
        ...["--beat", "crossroads", "--caption", "no.such", "--final"],
      ],
      1,
      /PS-BEAT-\d: a row and a caption are for a new clip/,
    ],
    ["an unknown option", ["x.y", "--fille", LINE], 2, /unknown option --fille/],
  ])("refuses %s", async (_what, args, code, message) => {
    const before = [text(), files()];
    const answer = await beat("add", "story", ...args);
    expect(answer.code).toBe(code);
    expect(answer.err).toMatch(message);
    expect([text(), files()]).toEqual(before);
  });
});

describe("beat check", () => {
  it("names the clip each problem is about, with the compiler's rule", async () => {
    edit((pack) => {
      const clips = pack.assets["tl.crossroads"]?.clips ?? [];
      Object.assign(clips.find((one) => one.id === "line-2") as Json, { startMs: 1000 });
    });
    const { code, out } = await beat("check", "story", "crossroads");
    expect(code).toBe(1);
    expect(out).toMatch(/error {2}assets\.tl\.crossroads\S* {2}TL-\d+: .*line-[12]/);
  });

  it("leaves out what is about another beat", async () => {
    edit((pack) => {
      Object.assign(pack.assets["painting.ch1-the-roads"] as Json, { status: "draft" });
      Object.assign(pack.assets["chapter-win.01~vo-01"] as Json, { status: "draft" });
    });
    const { code, out } = await beat("check", "story", "crossroads");
    expect(code).toBe(0);
    expect(out).toContain("painting.ch1-the-roads");
    expect(out).not.toContain("chapter-win.01");
  });
});

describe("the draft guard", () => {
  /** An unlisted picture, a new final one, a new draft and an old picture with another file. */
  const change = () => {
    edit((pack) => {
      const file = "assets/painting.crossroads.png";
      const image = { type: "atomic", kind: "image", file };
      Object.assign(pack.assets, {
        "painting.no-status": { ...image },
        "painting.approved": { ...image, status: "final" },
        "painting.new-draft": { ...image, status: "draft" },
      });
    });
    cpSync(LINE, join(story, "assets", "chapter-win.01~vo-01.m4a"));
    writeFileSync(join(story, "assets", "chapter-win.03~vo-01.m4a"), "another take");
  };
  const expected = {
    refused: ["chapter-win.03~vo-01", "painting.no-status"],
    finals: ["painting.approved"],
  };
  const ids = async (since: string) => {
    const { refused, finals } = await draftGuard(story, since, root);
    return {
      refused: refused.map((item) => item.id).sort(),
      finals: finals.map((item) => item.id),
    };
  };

  it("compares with a folder", async () => {
    cpSync(story, join(root, "earlier"), { recursive: true });
    expect(await ids("earlier")).toEqual({ refused: [], finals: [] });
    change();
    expect(await ids("earlier")).toEqual(expected);
    const { code, out } = await beat("check", "story", "crossroads", "--since", "earlier");
    expect(code).toBe(1);
    expect(out).toMatch(/error {2}assets\.painting\.no-status .*no status/);
    expect(out).toMatch(/final {2}assets\.painting\.approved/);
  });

  it("compares with a commit, from a folder inside the repository", async () => {
    // A commit hook names its own repository in these.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
    );
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
        cwd: root,
        env,
        stdio: "pipe",
      });
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    expect(await ids("HEAD")).toEqual({ refused: [], finals: [] });
    change();
    expect(await ids("HEAD")).toEqual(expected);
    await expect(ids("no-such-commit")).rejects.toMatchObject({ code: "PS-BEAT-4" });
    await expect(ids("--output=x")).rejects.toMatchObject({ code: "PS-BEAT-4" });

    // A git that gets no names to read has no pipe to close early, which was an EPIPE now and then.
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'case "$*" in *--stdin-paths*) ;; *)',
        '  [ -c /dev/stdin ] || { echo "stdin is a pipe" >&2; exit 1; } ;;',
        "esac",
        `PATH='${process.env.PATH}' exec git "$@"`,
        "",
      ].join("\n"),
    );
    chmodSync(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    try {
      expect(await ids("HEAD")).toEqual(expected);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("soundMs", () => {
  /** One Ogg page with this much sound before its end. */
  const page = (samples: bigint, body: Buffer) => {
    const head = Buffer.alloc(28);
    head.write("OggS", 0, "latin1");
    head.writeBigInt64LE(samples, 6);
    head.writeUInt8(1, 26);
    head.writeUInt8(body.length, 27);
    return Buffer.concat([head, body]);
  };

  it("reads WAV, a streamed one too", () => {
    expect(soundMs(wav(1234))).toBe(1234);
    expect(soundMs(wav(1234, true))).toBe(1234);
  });

  it("reads M4A", () => {
    expect(soundMs(readFileSync(LINE))).toBe(2500);
  });

  it("reads MP3, by its count of frames or by its frames", () => {
    // MPEG 1 layer III, 128 kbps, 44.1 kHz: 417 bytes and 1152 samples.
    const frame = Buffer.alloc(417);
    frame.set([0xff, 0xfb, 0x90, 0x00]);
    expect(soundMs(Buffer.concat(Array(100).fill(frame)))).toBe(2612);
    const info = Buffer.from(frame);
    info.write("Xing", 36, "latin1");
    info.writeUInt32BE(1, 40);
    info.writeUInt32BE(1000, 44);
    const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0]);
    expect(soundMs(Buffer.concat([tag, info, frame]))).toBe(26_122);
  });

  it("reads Ogg Vorbis and Opus", () => {
    const vorbis = Buffer.alloc(30);
    vorbis.write("\x01vorbis", 0, "latin1");
    vorbis.writeUInt32LE(44_100, 12);
    expect(soundMs(Buffer.concat([page(0n, vorbis), page(88_200n, Buffer.alloc(9))]))).toBe(2000);
    const opus = Buffer.alloc(19);
    opus.write("OpusHead", 0, "latin1");
    opus.writeUInt16LE(312, 10);
    expect(soundMs(Buffer.concat([page(0n, opus), page(48_312n, Buffer.alloc(9))]))).toBe(1000);
  });

  it("does not guess at a file it cannot read", () => {
    expect(soundMs(Buffer.from("not a sound at all, only words"))).toBeUndefined();
    expect(soundMs(wav(1000).subarray(0, 20))).toBeUndefined();
    expect(soundMs(new Uint8Array())).toBeUndefined();
  });
});

it("takes a recording's map and times off with it, and asks for a look at a mouth on a new picture", async () => {
  edit((pack) => {
    const line = pack.assets["chapter-card.01~vo-01"] as Json;
    line.mouth_map = "assets/line.mouth.json";
    line.parts = [{ who: "narrator", words: "Once.", startMs: 0, endMs: 400 }];
  });
  // The old map is not one, so only a take that drops it can be added.
  writeFileSync(join(story, "assets", "line.mouth.json"), "{}");
  writeFileSync(join(root, "new.wav"), wav(900));
  const id = "chapter-card.01~vo-01";
  const { code, err } = await beat("add", "story", id, "--file", join(root, "new.wav"), "--final");
  expect(err).toBe("");
  expect(code).toBe(0);
  const line = read().assets[id];
  expect(line).toMatchObject({ parts: [{ who: "narrator", words: "Once." }] });
  expect(line).not.toHaveProperty("mouth_map");
  expect(line?.rejects).toContain("assets/line.mouth.json");
});
