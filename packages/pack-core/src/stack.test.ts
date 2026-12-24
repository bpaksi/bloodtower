import { describe, expect, it } from "vitest";
import { beatStyle, sourceAssetSchema, stackIssues, stackSchema } from "./index.ts";

const layer = (name: string, travel: number, drift?: number) => ({
  name,
  file: `${name}.png`,
  travel,
  ...(drift === undefined ? {} : { drift }),
});
const stack = [layer("back", 0), layer("mid", 0.1), layer("near", 0.35)];

describe("a stack", () => {
  it("is 3 or 4 images (ST-1)", () => {
    expect(stackSchema.safeParse(stack).success).toBe(true);
    expect(stackSchema.safeParse([...stack, layer("mist", 0.25, 0.1)]).success).toBe(true);
    for (const wrong of [stack.slice(1), [...stack, ...stack]]) {
      expect(stackSchema.safeParse(wrong).error?.issues[0]?.message).toMatch(/^ST-1: /);
    }
  });

  it("belongs to an image only", () => {
    const asset = { type: "atomic", file: "a.png", stack };
    expect(sourceAssetSchema.safeParse({ ...asset, kind: "image" }).success).toBe(true);
    expect(sourceAssetSchema.safeParse({ ...asset, kind: "portrait" }).success).toBe(false);
  });

  it("has a back that does not drift (ST-4)", () => {
    const found = stackIssues([layer("back", 0, 0.01), ...stack.slice(1)]);
    expect(found).toMatchObject([{ rule: "ST-4", code: "stack-back", index: 0 }]);
  });

  it("travels no further than its spare, less the part a drift keeps (ST-6)", () => {
    expect(stackIssues(stack)).toEqual([]);
    // Exactly the limit is allowed, for a still image and a drifting one.
    expect(stackIssues([layer("back", 0), layer("mist", 0.25, 0.1), layer("near", 0.35)])).toEqual(
      [],
    );
    const far = [layer("back", 0), layer("mid", 0.26, 0.05), layer("near", 0.36)];
    expect(stackIssues(far)).toMatchObject([
      { rule: "ST-6", code: "stack-travel", index: 1 },
      { rule: "ST-6", code: "stack-travel", index: 2 },
    ]);
  });
});

describe("beatStyle", () => {
  it("is the beat's own, then the story's, then the base pack's", () => {
    const [beat, story, base] = [{ style: "ink" }, { style: "oil" }, { style: "chalk" }];
    expect(beatStyle(beat, story, base)).toEqual({ style: "ink", from: "beat" });
    expect(beatStyle({}, story, base)).toEqual({ style: "oil", from: "story" });
    expect(beatStyle(undefined, undefined, base)).toEqual({ style: "chalk", from: "base" });
  });

  it("counts a blank style as none", () => {
    expect(beatStyle({ style: "  " }, { style: "oil " }, undefined)?.style).toBe("oil");
    expect(beatStyle({}, {}, {})).toBeUndefined();
  });
});
