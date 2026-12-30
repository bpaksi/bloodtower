// Dialogue made outside ArtDesign (#1303): what is copied for a line, and what is kept of the
// recordings that come back. Every recording is made by the test; nothing asks a provider.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tone } from "../fixtures-wav.ts";
import type { LinePart } from "../line-parts.ts";
import { readWav } from "../wav.ts";
import { adopt } from "./adopt.ts";
import { type Candidate, markParts, readCandidate } from "./candidates.ts";
import { type Ask, bringTake, pasteTakes, resultsOf, startRun } from "./making.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const PACK = "ruined-keep";
const LINE = "Tomas nods. “Winter is here.”";
let packs: TestPacks;

const change = (edit: (pack: ReturnType<typeof JSON.parse>) => void) => {
  const file = join(packs.storyDir, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  edit(pack);
  writeFileSync(file, JSON.stringify(pack));
};
const none = { type: "pool", refs: [] };
const line = (id: string, startMs: number, more: object = {}) => ({
  id,
  track: "dialogue",
  startMs,
  durationMs: 2000,
  ...more,
});

beforeEach(() => {
  packs = makeTestPacks();
  change((pack) => {
    pack.characters.tomas = {
      name: "Tomas",
      voice: { voice: "Puck", style: "frightened" },
      presentation: { default: { portrait: none, mouths: none, anchor: none } },
    };
    Object.assign(pack.assets, {
      "say-1": { type: "atomic", kind: "voice" },
      "say-1.caption": { type: "atomic", kind: "caption", text: LINE, status: "final" },
      "say-2": { type: "atomic", kind: "voice" },
      "say-2.caption": {
        type: "atomic",
        kind: "caption",
        text: "The gate is shut.",
        status: "final",
      },
      "say-3.caption": { type: "atomic", kind: "caption", text: "Nobody speaks.", status: "final" },
      talk: {
        type: "timeline",
        durationMs: 9000,
        clips: [
          line("d1", 0, { voice: "say-1", caption: "say-1.caption" }),
          line("d2", 3000, { voice: "say-2", caption: "say-2.caption" }),
          line("d3", 6000, { caption: "say-3.caption" }),
        ],
      },
    });
    pack.beats = [
      {
        id: "talk",
        beat: "chapter.start",
        scope: {},
        pool: { refs: ["talk"] },
        context: "At the gate.",
      },
    ];
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});

const PARTS: LinePart[] = [
  { id: "A", who: "narrator", words: "Tomas nods." },
  { id: "B", who: "tomas", words: "“Winter is here.”", spoken: "W-winter is here." },
];
const start = async (more: Partial<Ask> = {}) => {
  const ask: Ask = {
    pack: PACK,
    beat: "talk",
    clip: "d1",
    where: "t3",
    want: "Low, and tired",
    files: [],
    parts: PARTS,
    ...more,
  };
  const { run, prompt } = await startRun(packs.root, packs.config, ask);
  const folder = resultsOf(packs.root, run);
  return {
    run,
    prompt,
    put: (name: string, options: Parameters<typeof tone>[0]) =>
      writeFileSync(join(folder, name), tone(options)),
  };
};
const paste = (run: string, takes: object[]) =>
  pasteTakes(packs.root, packs.config, {
    pack: PACK,
    beat: "talk",
    text: JSON.stringify({
      artdesignTakes: 1,
      run,
      pack: PACK,
      beat: "talk",
      takes: takes.map((take) => ({ clip: "d1", model: "m", note: "n", ...take })),
    }),
  });
const both = [
  { part: "A", file: "a.wav" },
  { part: "B", file: "b.wav" },
];
const row = "assets:say-1";
const bytesOf = async (take: Candidate | undefined) =>
  (await readCandidate(packs.root, { pack: PACK, row }, take?.id ?? "")).bytes;

describe("the prompt for a line", () => {
  it("gives each part its voice, and the words as they are spoken", async () => {
    const { prompt } = await start();
    expect(prompt).toContain("Clip: d1 (dialogue,");
    expect(prompt).toContain("How it is said: Low, and tired");
    expect(prompt).toMatch(/- A\. Loremaster, voice Charon.*: Tomas nods\./);
    expect(prompt).toContain("- B. Tomas, voice Puck, frightened: W-winter is here.");
  });

  it("tries another voice on this line without the character's own style", async () => {
    const [first, second] = PARTS;
    if (!first || !second) throw new Error("no parts");
    const { prompt } = await start({ parts: [first, { ...second, voice: "Kore" }] });
    expect(prompt).toContain("- B. Tomas, voice Kore: W-winter is here.");
  });

  it("is only a script for a speech page, so the story is not read aloud", async () => {
    const { prompt } = await start({ where: "hand" });
    expect(prompt).toContain("Tomas: W-winter is here.");
    expect(prompt).not.toContain("At the gate");
    const alone = await start({ where: "hand", clip: "d2", parts: undefined });
    expect(alone.prompt).toMatch(
      /^Voice: Charon.*\nHow it is said: Low, and tired\n\nThe gate is shut\.$/,
    );
  });

  it("refuses parts that are not the story's words, or are nobody's", async () => {
    const [first, second] = PARTS;
    if (!first || !second) throw new Error("no parts");
    await expect(start({ parts: [first] })).rejects.toThrow(/not the words of the line/);
    await expect(start({ parts: [first, { ...second, who: "ghost" }] })).rejects.toThrow(/ghost/);
    // A line set to caption only is never spoken.
    await expect(start({ clip: "d3", parts: undefined })).rejects.toThrow();
  });
});

describe("what comes back for a line", () => {
  it("joins the parts in the line's order and keeps when each is spoken", async () => {
    const { run, put } = await start();
    put("a.wav", { ms: 1200 });
    put("b.wav", { ms: 1800 });
    const [result] = await paste(run, [{ parts: [...both].reverse() }]);
    expect(result?.take?.parts).toEqual([
      { who: "narrator", words: "Tomas nods.", startMs: 0, endMs: 1200 },
      {
        who: "tomas",
        words: "“Winter is here.”",
        spoken: "W-winter is here.",
        startMs: 1200,
        endMs: 3000,
      },
    ]);
    expect(result?.take?.doubt).toBeUndefined();
    expect(readWav(await bytesOf(result?.take), "line.wav").ms).toBeCloseTo(3000);
  });

  it("makes every line of the beat with one copy and one paste", async () => {
    const { run, prompt, put } = await start({
      others: [
        {
          clip: "d2",
          want: "Flat",
          parts: [{ id: "A", who: "narrator", words: "The gate is shut." }],
        },
      ],
    });
    expect(prompt.match(/^Clip: /gm)).toHaveLength(2);
    put("a.wav", { ms: 1200 });
    put("b.wav", { ms: 1800 });
    put("c.wav", { ms: 1500 });
    const results = await paste(run, [
      { parts: both },
      { clip: "d2", parts: [{ part: "A", file: "c.wav" }] },
      { clip: "d3", file: "c.wav" },
    ]);
    expect(results.map(({ take }) => take?.row)).toEqual([row, "assets:say-2", undefined]);
    expect(results[1]?.take?.parts).toEqual([
      { who: "narrator", words: "The gate is shut.", startMs: 0, endMs: 1500 },
    ]);
    expect(results[2]?.why).toMatch(/not a piece this prompt asked for/);
  });

  it.each([
    ["silent", { ms: 1800, level: 0 }, both, /b\.wav is silent/],
    ["the wrong rate", { ms: 1800, rate: 48000 }, both, /48000 Hz/],
    ["missing", { ms: 1800 }, both.slice(0, 1), /Part B is missing/],
    ["unknown", { ms: 1800 }, [...both, { part: "C", file: "b.wav" }], /no part C/],
  ])("refuses a part that is %s", async (_, second, parts, why) => {
    const { run, put } = await start();
    put("a.wav", { ms: 1200 });
    put("b.wav", second);
    expect((await paste(run, [{ parts }]))[0]?.why).toMatch(why);
  });

  it("refuses a recording cut short, and asks about one that may be", async () => {
    const { run } = await start();
    const folder = resultsOf(packs.root, run);
    writeFileSync(join(folder, "a.wav"), tone({ ms: 1200 }).subarray(0, 9000));
    writeFileSync(join(folder, "b.wav"), tone({ ms: 1800, tailMs: 0 }));
    writeFileSync(join(folder, "c.wav"), tone({ ms: 1200 }));
    const [cut, asked] = await paste(run, [
      { parts: both },
      {
        parts: [
          { part: "A", file: "c.wav" },
          { part: "B", file: "b.wav" },
        ],
      },
    ]);
    expect(cut?.why).toMatch(/a\.wav is cut off/);
    expect(asked?.take?.doubt).toMatch(/may be cut off/);
  });

  it("refuses a line whose words the story has changed since", async () => {
    const { run, put } = await start();
    put("a.wav", { ms: 1200 });
    put("b.wav", { ms: 1800 });
    change((pack) => {
      pack.assets["say-1.caption"].text = "Tomas shakes his head.";
    });
    expect((await paste(run, [{ parts: both }]))[0]?.why).toMatch(/words .* changed/);
  });

  it("keeps one recording of two voices, but does not use it until its parts are marked", async () => {
    const form = {
      pack: PACK,
      beat: "talk",
      clip: "d1",
      parts: JSON.stringify(PARTS),
      file: new File([tone({ ms: 3000 })], "studio.wav"),
    };
    const take = await bringTake(packs.root, packs.config, form);
    expect(take.parts?.every(({ startMs }) => startMs === undefined)).toBe(true);
    const target = { pack: PACK, row };
    const value = async () =>
      (await openWorkspace(packs.config, PACK)).rows.find((item) => item.key === row)?.value;
    const use = async () => adopt(packs.root, packs.config, target, take.id, await value());
    await expect(use()).rejects.toThrow(/where each part/);
    await expect(markParts(packs.root, target, take.id, [2000, 1000])).rejects.toThrow(/after/);
    await expect(markParts(packs.root, target, take.id, [3000])).rejects.toThrow(/after/);
    const marked = await markParts(packs.root, target, take.id, [1100, 3000]);
    expect(marked.parts?.[1]).toMatchObject({ who: "tomas", startMs: 1100, endMs: 3000 });
    await use();
    expect(await value()).toMatchObject({ file: expect.any(String) });
  });
});
