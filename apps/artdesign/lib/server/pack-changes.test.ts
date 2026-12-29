import { describe, expect, it } from "vitest";
import { changesOf, mergePacks, type PackVersion } from "./pack-changes.ts";

type Entry = Record<string, unknown>;
const image = (file: string, status?: string, more: Entry = {}): Entry => ({
  type: "atomic",
  kind: "image",
  file,
  ...(status ? { status } : {}),
  ...more,
});
const version = (
  commit: string,
  assets: Record<string, Entry>,
  files: Record<string, string>,
  more: Entry = {},
): PackVersion => ({
  commit,
  files: new Map(Object.entries(files)),
  docs: { "pack.json": { id: "p", name: "Pack", assets, ...more } },
});
const base = version(
  "base",
  { a: image("a.png", "draft"), b: image("b.png", "final") },
  { "a.png": "1", "b.png": "1" },
);
const pack = (merged: ReturnType<typeof mergePacks>["merged"]) =>
  merged.docs["pack.json"] as { assets: Record<string, Entry> } & Entry;

describe("changesOf", () => {
  it("names what is new, changed and removed", () => {
    const now = version(
      "now",
      { a: image("a.png", "final"), c: image("c.png", "draft"), d: image("d.png") },
      { "a.png": "1", "c.png": "1", "d.png": "1", "README.md": "1" },
    );
    expect(changesOf(base, now)).toEqual([
      { key: "assets:a", what: "changed" },
      { key: "assets:b", what: "removed" },
      { key: "assets:c", what: "new" },
      { key: "assets:d", what: "new" },
      { key: "file:README.md", what: "new" },
    ]);
  });

  it("sees a picture whose bytes changed under the same entry", () => {
    const now = {
      ...base,
      files: new Map([
        ["a.png", "1"],
        ["b.png", "2"],
      ]),
    };
    expect(changesOf(base, now)).toEqual([{ key: "assets:b", what: "changed" }]);
  });

  it("does not take the order of an entry's fields for a change", () => {
    const now = version(
      "now",
      {
        a: { status: "draft", file: "a.png", kind: "image", type: "atomic" },
        b: image("b.png", "final"),
      },
      { "a.png": "1", "b.png": "1" },
    );
    expect(changesOf(base, now)).toEqual([]);
  });
});

describe("mergePacks", () => {
  it("keeps what each side did to different pieces", () => {
    const mine = version(
      "mine",
      { a: image("a.png", "draft", { prompt: "p" }), b: image("b.png", "final") },
      { "a.png": "1", "b.png": "1" },
    );
    const theirs = version(
      "theirs",
      {
        a: image("a.png", "draft"),
        b: image("b.png", "final", { lore: "x" }),
        c: image("c.png", "draft"),
      },
      { "a.png": "1", "b.png": "1", "c.png": "1" },
    );
    const { questions, merged } = mergePacks(base, mine, theirs);
    expect(questions).toEqual([]);
    expect(pack(merged).assets).toEqual({
      a: image("a.png", "draft", { prompt: "p" }),
      b: image("b.png", "final", { lore: "x" }),
      c: image("c.png", "draft"),
    });
    expect([...merged.files.keys()].sort()).toEqual(["a.png", "b.png", "c.png"]);
  });

  it("asks when a picture's words change here and its bytes change there", () => {
    const mine = version(
      "mine",
      { a: image("a.png", "draft", { lore: "mine" }), b: image("b.png", "final") },
      { "a.png": "1", "b.png": "1" },
    );
    const theirs = {
      ...base,
      commit: "theirs",
      files: new Map([
        ["a.png", "2"],
        ["b.png", "1"],
      ]),
    };
    const { questions } = mergePacks(base, mine, theirs);
    expect(questions).toHaveLength(1);
    const [question] = questions;
    expect(question).toMatchObject({
      key: "assets:a",
      mine: { commit: "mine", files: ["a.png"], value: { lore: "mine" } },
      theirs: { commit: "theirs", files: ["a.png"], value: { file: "a.png" } },
    });
    if (!question) throw new Error("no question");
    const ids = { mine: question.mine.id, theirs: question.theirs.id };
    const kept = mergePacks(base, mine, theirs, { "assets:a": { keep: "mine", ...ids } });
    expect(kept.questions).toEqual([]);
    expect(pack(kept.merged).assets.a).toMatchObject({ lore: "mine" });
    expect(kept.merged.files.get("a.png")).toBe("1");
    const other = mergePacks(base, mine, theirs, { "assets:a": { keep: "theirs", ...ids } });
    expect(pack(other.merged).assets.a).toEqual(image("a.png", "draft"));
    expect(other.merged.files.get("a.png")).toBe("2");
    // A choice made for another version does not count.
    const newer = {
      ...theirs,
      files: new Map([
        ["a.png", "3"],
        ["b.png", "1"],
      ]),
    };
    expect(
      mergePacks(base, mine, newer, { "assets:a": { keep: "theirs", ...ids } }).questions,
    ).toHaveLength(1);
  });

  it("asks nothing when one side changed only the old status", () => {
    const mine = version(
      "mine",
      { a: image("a.png", "final"), b: image("b.png", "final") },
      { "a.png": "1", "b.png": "1" },
    );
    const theirs = {
      ...base,
      commit: "theirs",
      files: new Map([
        ["a.png", "2"],
        ["b.png", "1"],
      ]),
    };
    const { questions, merged } = mergePacks(base, mine, theirs);
    expect(questions).toEqual([]);
    expect(merged.files.get("a.png")).toBe("2");
  });

  it("asks when one side removed what the other changed, and takes either answer", () => {
    const mine = version("mine", { b: image("b.png", "final") }, { "b.png": "1" });
    const theirs = version(
      "theirs",
      { a: image("a.png", "draft", { lore: "new" }), b: image("b.png", "final") },
      { "a.png": "1", "b.png": "1" },
    );
    const [question] = mergePacks(base, mine, theirs).questions;
    expect(question?.mine).toMatchObject({ value: null, files: [] });
    const answer = (keep: "mine" | "theirs") =>
      mergePacks(base, mine, theirs, {
        "assets:a": { keep, mine: question?.mine.id ?? "", theirs: question?.theirs.id ?? "" },
      }).merged;
    expect(Object.keys(pack(answer("mine")).assets)).toEqual(["b"]);
    expect(answer("mine").files.has("a.png")).toBe(false);
    expect(pack(answer("theirs")).assets.a).toMatchObject({ lore: "new" });
  });

  it("asks when one side points a new piece at a file whose bytes change on the other", () => {
    const mine = version(
      "mine",
      { a: image("a.png", "draft"), b: image("b.png", "final"), y: image("a.png", "final") },
      { "a.png": "1", "b.png": "1" },
    );
    const theirs = {
      ...base,
      commit: "theirs",
      files: new Map([
        ["a.png", "2"],
        ["b.png", "1"],
      ]),
    };
    const { questions } = mergePacks(base, mine, theirs);
    expect(questions.map((item) => item.pieces)).toEqual([["assets:a", "assets:y"]]);
    const theirsKept = mergePacks(base, mine, theirs, {
      "assets:a": {
        keep: "theirs",
        mine: questions[0]?.mine.id ?? "",
        theirs: questions[0]?.theirs.id ?? "",
      },
    });
    expect(Object.keys(pack(theirsKept.merged).assets)).toEqual(["a", "b"]);
  });

  it("merges beats by id, settings one by one, and keeps the order a side gave", () => {
    const beats = (...ids: string[]) => ids.map((id) => ({ id, refs: ["a"] }));
    const at = (commit: string, more: Entry) =>
      version(commit, { a: image("a.png", "draft") }, { "a.png": "1" }, more);
    const was = at("base", { beats: beats("one", "two"), overrides: { quests: {} } });
    const mine = at("mine", {
      beats: beats("two", "one"),
      style: "ink",
      overrides: { quests: {} },
    });
    const theirs = at("theirs", {
      beats: [...beats("one"), { id: "two", refs: ["b"] }, ...beats("three")],
      overrides: { quests: {} },
      name: "Renamed",
    });
    const { questions, merged } = mergePacks(was, mine, theirs);
    expect(questions).toEqual([]);
    expect(pack(merged)).toMatchObject({
      style: "ink",
      name: "Renamed",
      overrides: { quests: {} },
      beats: [{ id: "two", refs: ["b"] }, { id: "one" }, { id: "three" }],
    });
  });

  it("gives back a version that nobody else changed, as it was", () => {
    const { merged } = mergePacks(base, base, base);
    expect(JSON.stringify(merged.docs["pack.json"])).toBe(JSON.stringify(base.docs["pack.json"]));
  });
});

describe("the order of the beats", () => {
  const beats = (commit: string, ids: string) =>
    version(commit, {}, {}, { beats: [...ids].map((id) => ({ id })) });
  const order = (was: string, mine: string, theirs: string, keep?: "mine" | "theirs") => {
    const sides = [beats("b", was), beats("m", mine), beats("t", theirs)] as const;
    const first = mergePacks(...sides);
    const [question] = first.questions;
    if (question && !keep) return question.key;
    const result = question
      ? mergePacks(...sides, {
          [question.key]: {
            keep: keep ?? "mine",
            mine: question.mine.id,
            theirs: question.theirs.id,
          },
        })
      : first;
    return (pack(result.merged).beats as Entry[]).map(({ id }) => id).join("");
  };

  it("puts what each side added where it stood", () => {
    expect(order("ac", "ac", "abc")).toBe("abc");
    expect(order("ac", "abc", "ac")).toBe("abc");
    expect(order("ac", "xac", "acy")).toBe("xacy");
    expect(order("abc", "ac", "abcd")).toBe("acd");
  });

  it("is that of the side that moved something, and a question when both did", () => {
    expect(order("abc", "cab", "abc")).toBe("cab");
    expect(order("abc", "cab", "xabc")).toBe("xcab");
    expect(order("abc", "bac", "abcx")).toBe("bacx");
    // Somebody put x before c, and c is first now.
    expect(order("abc", "cab", "abxc")).toBe("setting:order.beats");
    expect(order("abc", "abxc", "cab")).toBe("setting:order.beats");
    expect(order("abc", "cab", "abxc", "theirs")).toBe("abxc");
    expect(order("abc", "cab", "cab")).toBe("cab");
    expect(order("abc", "cab", "bac")).toBe("setting:order.beats");
    expect(order("abc", "cab", "bac", "mine")).toBe("cab");
    expect(order("abc", "cab", "bac", "theirs")).toBe("bac");
  });

  it("is in the list beside other changes", () => {
    expect(changesOf(beats("b", "ab"), beats("n", "bca")).map((change) => change.key)).toEqual([
      "beats:c",
      "setting:order.beats",
    ]);
  });
});
