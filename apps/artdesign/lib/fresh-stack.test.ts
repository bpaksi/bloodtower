import { describe, expect, it } from "vitest";
import { freshStack, freshStacks } from "./fresh-stack.ts";

const stack = ["a", "b", "c"].map((name) => ({ name, file: `${name}.png`, travel: 0 }));
const picture = { type: "atomic", kind: "image", file: "old.png", stack };

describe("freshStack", () => {
  it("drops a stack cut from the file that was replaced, and keeps its images in rejects", () => {
    const next = { ...picture, file: "new.png", rejects: ["old.png"] };
    expect(freshStack(picture, next)).toEqual({
      type: "atomic",
      kind: "image",
      file: "new.png",
      rejects: ["old.png", "a.png", "b.png", "c.png"],
    });
    expect(next.stack).toBe(stack);
  });

  it("keeps the stack when the file stays, or when a new stack comes with the new file", () => {
    const words = { ...picture, prompt: "darker" };
    expect(freshStack(picture, words)).toBe(words);
    const both = { ...picture, file: "new.png", stack: stack.map((s) => ({ ...s, travel: 0.1 })) };
    expect(freshStack(picture, both)).toBe(both);
  });

  it("looks inside a story's override", () => {
    const wrap = (value: object) => ({ op: "replace", value });
    const next = freshStack(wrap(picture), wrap({ ...picture, file: "new.png" }));
    expect(next.value).not.toHaveProperty("stack");
  });

  it("goes over a whole pack, changing only the pictures given another file", () => {
    const pack = (a: object, b: object) => ({
      assets: { a },
      overrides: { assets: { b: { op: "replace", value: b } } },
    });
    const next = pack(picture, { ...picture, file: "new.png" });
    freshStacks(pack(picture, picture), next);
    expect(next.assets.a).toEqual(picture);
    expect(next.overrides.assets.b.value).not.toHaveProperty("stack");
  });
});
