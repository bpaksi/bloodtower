import { describe, expect, it } from "vitest";
import type { PackPlainScene } from "../../../protocols/pack-v2/scenes.ts";
import {
  castVote,
  lastChoiceLabel,
  openVote,
  towerEndSceneFrom,
  type VoteState,
  type VoteStep,
} from "./vote.ts";

/** C5 / 03 (DEC-663, DEC-664, Q-C5-03): how the per-hero votes of the last choice resolve. */

const SHATTER = "break-the-seal";
const SWEAR = "swear-the-oath";

const still = (step: VoteStep | null): VoteState => {
  if (!step || step.kind === "decided") throw new Error(`The vote is not open: ${step?.kind}`);
  return step.vote;
};

/** Casts the picks in order and returns what the last one did. */
const cast = (vote: VoteState, picks: [string, string][], seed = "4401"): VoteStep => {
  let step: VoteStep = { kind: "open", vote };
  for (const [heroId, optionId] of picks) {
    const next: VoteStep | null = castVote(still(step), heroId, optionId, seed);
    if (!next) throw new Error(`${heroId}'s vote was refused.`);
    step = next;
  }
  return step;
};

describe("C5/03 the last choice vote", () => {
  const three = () => openVote(["hero-a", "hero-b", "hero-c"], [SHATTER, SWEAR]);

  it("waits until every present hero has voted, then the majority decides", () => {
    const two = cast(three(), [
      ["hero-a", SWEAR],
      ["hero-b", SHATTER],
    ]);
    expect(two.kind).toBe("open");
    expect(cast(still(two), [["hero-c", SHATTER]])).toEqual({
      kind: "decided",
      optionId: SHATTER,
      drawn: false,
    });
  });

  it("a solo hero's vote decides at once", () => {
    expect(cast(openVote(["hero-a"], [SHATTER, SWEAR]), [["hero-a", SWEAR]])).toEqual({
      kind: "decided",
      optionId: SWEAR,
      drawn: false,
    });
  });

  it("EV-03: a tie asks for one re-vote, and the second tie goes to the seeded draw", () => {
    const split: [string, string][] = [
      ["hero-a", SHATTER],
      ["hero-b", SWEAR],
    ];
    const first = cast(openVote(["hero-a", "hero-b"], [SHATTER, SWEAR]), split);
    expect(first).toMatchObject({ kind: "revote", vote: { round: 2, votes: {} } });
    expect(cast(still(first), split)).toEqual({ kind: "decided", optionId: SWEAR, drawn: true });
  });

  it("a re-vote with a majority needs no draw", () => {
    const first = cast(openVote(["hero-a", "hero-b"], [SHATTER, SWEAR]), [
      ["hero-a", SHATTER],
      ["hero-b", SWEAR],
    ]);
    expect(
      cast(still(first), [
        ["hero-a", SHATTER],
        ["hero-b", SHATTER],
      ]),
    ).toEqual({ kind: "decided", optionId: SHATTER, drawn: false });
  });

  it("refuses a second vote, a hero with no vote and an option the scene lacks", () => {
    const one = still(cast(three(), [["hero-a", SHATTER]]));
    expect(castVote(one, "hero-a", SWEAR, "4401")).toBeNull();
    expect(castVote(one, "hero-d", SWEAR, "4401")).toBeNull();
    expect(castVote(one, "hero-b", "walk-away", "4401")).toBeNull();
  });

  it("refuses to open with nobody to vote", () => {
    expect(() => openVote([], [SHATTER, SWEAR])).toThrow(/nobody/);
  });
});

const END_SCENE: PackPlainScene = {
  id: "tower-end",
  options: [
    { id: SHATTER, label: "Shatter the shard", effects: [{ kind: "flag", flag: "seal-broken" }] },
    { id: SWEAR, label: "Swear the oath", effects: [{ kind: "flag", flag: "oath-sworn" }] },
  ],
};

describe("C5/03 the Tower's end scene", () => {
  it("is the pack's `tower-end` scene, and a pack without one has none", () => {
    expect(towerEndSceneFrom([END_SCENE])?.options.map((option) => option.id)).toEqual([
      SHATTER,
      SWEAR,
    ]);
    expect(towerEndSceneFrom([{ ...END_SCENE, id: "herald" }])).toBeNull();
  });

  it("refuses an option that does more than set flags, naming it", () => {
    const paid: PackPlainScene = {
      ...END_SCENE,
      options: [
        ...END_SCENE.options,
        { id: "loot-it", label: "Loot it", effects: [{ kind: "gold", amount: 5 }] },
      ],
    };
    expect(() => towerEndSceneFrom([paid])).toThrow(/loot-it/);
  });

  it("names the hero on a button only when one iPad votes for several", () => {
    const scene = towerEndSceneFrom([END_SCENE]);
    if (!scene) throw new Error("no scene");
    const prompt = `vote--1--hero-a--${SWEAR}`;
    const nameOf = () => "Ana";
    expect(lastChoiceLabel(scene, prompt, { "hero-a": "pad-1", "hero-b": "pad-2" }, nameOf)).toBe(
      "Swear the oath",
    );
    expect(lastChoiceLabel(scene, prompt, { "hero-a": "pad-1", "hero-b": "pad-1" }, nameOf)).toBe(
      "Ana: Swear the oath",
    );
  });
});
