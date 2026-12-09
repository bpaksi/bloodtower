import { describe, expect, it } from "vitest";
import {
  captionIssues,
  captionShownText,
  runtimeAssetSchema,
  sourceAssetSchema,
} from "../index.ts";

// #962: pause markup is not shown, so it does not count against the 120-character cap (A1-13).
const caption = (text: string) => ({ type: "atomic", kind: "caption", text }) as const;

describe("A1-13 caption cap with pause markup (#962)", () => {
  it("does not count [pause N] markup against the cap", () => {
    const paused = `${"a".repeat(60)} [pause 1] ${"b".repeat(59)}`;
    expect(captionIssues({ paused: caption(paused) })).toEqual([]);
    expect(sourceAssetSchema.safeParse(caption(paused)).success).toBe(true);
    expect(runtimeAssetSchema.safeParse(caption(paused)).success).toBe(true);
  });

  it("still rejects a caption whose shown text is 121 characters", () => {
    const over = `${"a".repeat(61)} [pause 1.5] ${"b".repeat(59)}`;
    const issues = captionIssues({ over: caption(over) });
    expect(issues).toEqual([expect.objectContaining({ rule: "A1-13", path: "assets.over" })]);
    expect(issues[0]?.message).toContain("121");
    expect(sourceAssetSchema.safeParse(caption(over)).success).toBe(false);
  });

  it("reports bad pause markup as A1-13", () => {
    expect(captionIssues({ bad: caption("Wait [pause soon] here.") })).toEqual([
      expect.objectContaining({ rule: "A1-13", path: "assets.bad" }),
    ]);
    expect(captionIssues({ open: caption("Wait [pause 1") })[0]?.message).toContain("unclosed");
    expect(sourceAssetSchema.safeParse(caption("Wait [pause soon] here.")).success).toBe(false);
  });
});

describe("captionShownText", () => {
  it("strips pause markers and joins the spoken parts with one space, as v2 did", () => {
    expect(captionShownText("Hold. [pause 1] Now go.")).toEqual({
      ok: true,
      text: "Hold. Now go.",
    });
    expect(captionShownText("[PAUSE 0.5]Go")).toEqual({ ok: true, text: "Go" });
    expect(captionShownText("No markup")).toEqual({ ok: true, text: "No markup" });
  });

  it("rejects a malformed or unclosed marker", () => {
    expect(captionShownText("a [pause] b").ok).toBe(false);
    expect(captionShownText("a [pause 2").ok).toBe(false);
  });
});
