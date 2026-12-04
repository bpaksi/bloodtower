import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { badgeCopyText, badgeLabel, ScreenMarkBadge } from "./ScreenMarkBadge.tsx";

const badge = (flag: string | undefined) =>
  renderToStaticMarkup(createElement(ScreenMarkBadge, { flag }));

describe("ScreenMarkBadge (#867)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["0", "0"],
    ["true", "true"],
  ])("renders nothing when the build flag is %s", (_name, flag) => {
    expect(badge(flag)).toBe("");
  });

  it("renders the badge when the build was made with BT_SCREEN_STAMP=1", () => {
    const markup = badge("1");
    expect(markup).toContain("data-screen-badge");
    // Before it has read the page, the screen is unknown: unavailable, never blank.
    expect(markup).toContain(">unavailable<");
  });

  it("labels the mark as screen#variant and copies the component path with it", () => {
    const mark = {
      screen: "c4.09-battle",
      variant: "warn",
      role: "storyboard",
      meta: null,
      source: "apps/bloodtower/src/web/components/board/BattleScene.tsx",
      mockupRef: null,
      leaf: true,
    };
    expect(badgeLabel(mark)).toBe("c4.09-battle#warn");
    expect(badgeCopyText(mark)).toBe(
      "c4.09-battle#warn apps/bloodtower/src/web/components/board/BattleScene.tsx",
    );
    expect(badgeCopyText(null)).toBe("unavailable unavailable");
  });
});
