import { describe, expect, it } from "vitest";
import { type BeatBinding, type BeatContext, explainBeat, resolveBeat } from "./specificity.ts";

const bind = (id: string, scope: BeatBinding["scope"], extra: Partial<BeatBinding> = {}) => ({
  id,
  beat: "building.enter",
  scope,
  pool: { refs: [`${id}-ref`] },
  ...extra,
});

const ctx: BeatContext = {
  space: "s1",
  building_type: "inn",
  kingdom: "north",
  terrain: "forest",
  first_visit: true,
  chapter: "c1",
  flags: ["met-mara"],
};

const winner = (story: BeatBinding[], base: BeatBinding[] = [], c: BeatContext = ctx) =>
  resolveBeat({ story, base }, "building.enter", c, { seed: "g", drawCount: 0 })?.binding.id;

describe("specificity ladder", () => {
  it("ranks space > bt+k+t > bt+k > bt+t > bt > k+t > k > t > global", () => {
    const ladder = [
      bind("space", { space: "s1" }),
      bind("bt-k-t", { building_type: "inn", kingdom: "north", terrain: "forest" }),
      bind("bt-k", { building_type: "inn", kingdom: "north" }),
      bind("bt-t", { building_type: "inn", terrain: "forest" }),
      bind("bt", { building_type: "inn" }),
      bind("k-t", { kingdom: "north", terrain: "forest" }),
      bind("k", { kingdom: "north" }),
      bind("t", { terrain: "forest" }),
      bind("global", {}),
    ];
    for (let i = 0; i < ladder.length; i++) {
      const remaining = ladder.slice(i).reverse();
      expect(winner(remaining)).toBe(ladder[i]?.id);
    }
  });

  it("lets building_type beat a bare kingdom or terrain binding", () => {
    expect(winner([bind("k", { kingdom: "north" }), bind("bt", { building_type: "inn" })])).toBe(
      "bt",
    );
    expect(winner([bind("t", { terrain: "forest" }), bind("bt", { building_type: "inn" })])).toBe(
      "bt",
    );
  });

  it("ranks quest_type subject-first the same way", () => {
    const quest: BeatContext = { quest: "q1", quest_type: "hunt", kingdom: "north" };
    const run = (bindings: BeatBinding[]) =>
      resolveBeat({ story: bindings, base: [] }, "building.enter", quest, {
        seed: "g",
        drawCount: 0,
      })?.binding.id;
    expect(
      run([
        bind("k", { kingdom: "north" }),
        bind("qt", { quest_type: "hunt" }),
        bind("qt-k", { quest_type: "hunt", kingdom: "north" }),
      ]),
    ).toBe("qt-k");
    expect(run([bind("k", { kingdom: "north" }), bind("qt", { quest_type: "hunt" })])).toBe("qt");
    expect(run([bind("qt", { quest_type: "hunt" }), bind("q", { quest: "q1" })])).toBe("q");
  });

  it("does not match a binding whose scope disagrees with the context", () => {
    expect(winner([bind("other", { space: "s2" }), bind("global", {})])).toBe("global");
    expect(winner([bind("other", { space: "s2" })])).toBeUndefined();
  });
});

describe("state guards", () => {
  it("outrank an unconditional binding at the same tier", () => {
    const plain = bind("plain", { building_type: "inn" });
    expect(
      winner([plain, bind("first", { building_type: "inn" }, { guard: { first_visit: true } })]),
    ).toBe("first");
    expect(
      winner([plain, bind("ch", { building_type: "inn" }, { guard: { chapter: "c1" } })]),
    ).toBe("ch");
    expect(
      winner([plain, bind("fl", { building_type: "inn" }, { guard: { flag: "met-mara" } })]),
    ).toBe("fl");
  });

  it("never lift a binding over a more specific tier", () => {
    expect(
      winner([
        bind("space", { space: "s1" }),
        bind("g", { building_type: "inn" }, { guard: { first_visit: true } }),
      ]),
    ).toBe("space");
  });

  it("skip a binding whose guard does not hold", () => {
    const g = (guard: BeatBinding["guard"]) => bind("g", { building_type: "inn" }, { guard });
    expect(winner([g({ first_visit: false }), bind("global", {})])).toBe("global");
    expect(winner([g({ chapter: "c2" }), bind("global", {})])).toBe("global");
    expect(winner([g({ flag: "missing" }), bind("global", {})])).toBe("global");
  });

  it("break remaining ties by authored order", () => {
    expect(winner([bind("one", { terrain: "forest" }), bind("two", { terrain: "forest" })])).toBe(
      "one",
    );
  });
});

describe("story then base", () => {
  it("uses story when it has any match, even a less specific one", () => {
    expect(winner([bind("story-global", {})], [bind("base-space", { space: "s1" })])).toBe(
      "story-global",
    );
  });

  it("falls back to base only when story has no match", () => {
    expect(
      winner([bind("story-other", { space: "s2" })], [bind("base-bt", { building_type: "inn" })]),
    ).toBe("base-bt");
  });

  it("only considers bindings for the requested beat", () => {
    const other = { ...bind("x", {}), beat: "boss.reveal" };
    expect(winner([other])).toBeUndefined();
  });
});

describe("pool and inspection", () => {
  it("returns the drawn ref, and nothing for an empty pool", () => {
    const pooled = bind("p", {}, { pool: { refs: ["r1", "r2", "r3"] } });
    const first = resolveBeat({ story: [pooled], base: [] }, "building.enter", ctx, {
      seed: "g",
      drawCount: 0,
    });
    expect(["r1", "r2", "r3"]).toContain(first?.ref);
    const empty = bind("e", {}, { pool: { refs: [] } });
    const none = resolveBeat({ story: [empty], base: [] }, "building.enter", ctx, {
      seed: "g",
      drawCount: 0,
    });
    expect(none?.binding.id).toBe("e");
    expect(none?.ref).toBeUndefined();
  });

  it("is stateless across draw counts", () => {
    const pooled = bind("p", {}, { pool: { refs: ["r1", "r2", "r3", "r4"] } });
    const at = (n: number) =>
      resolveBeat({ story: [pooled], base: [] }, "building.enter", ctx, { seed: "g", drawCount: n })
        ?.ref;
    const straight = [0, 1, 2, 3, 4, 5, 6].map(at);
    expect(at(6)).toBe(straight[6]);
    expect(at(2)).toBe(straight[2]);
  });

  it("explains the full fallback chain, story first, best first", () => {
    const chain = explainBeat(
      {
        story: [bind("s-k", { kingdom: "north" }), bind("s-bt", { building_type: "inn" })],
        base: [bind("b-global", {}), bind("b-skip", { space: "zzz" })],
      },
      "building.enter",
      ctx,
    );
    expect(chain.map((c) => [c.layer, c.binding.id])).toEqual([
      ["story", "s-bt"],
      ["story", "s-k"],
      ["base", "b-global"],
    ]);
    expect(chain[0]?.tier).toBeLessThan(chain[1]?.tier as number);
  });

  it("treats a prototype-key context value as unmatched, never a crash", () => {
    expect(
      winner([bind("c", { kingdom: "constructor" })], [], { kingdom: "north" }),
    ).toBeUndefined();
    expect(winner([bind("c", { kingdom: "toString" })], [], { kingdom: "toString" })).toBe("c");
  });
});
