import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  badgeCopyText,
  badgeLabel,
  ScreenMarkBadge,
  ScreenMarkBadgeView,
} from "./ScreenMarkBadge.tsx";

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

  it("after a failed copy, shows the text to select by hand with the error code", () => {
    const mark = {
      screen: "c4.12-tomb-picker",
      variant: "pit",
      role: "device",
      meta: null,
      source: "apps/bloodtower/src/web/components/device/TombPicker.tsx",
      mockupRef: null,
      leaf: true,
    };
    const view = (copy: "idle" | "copied" | "failed") =>
      renderToStaticMarkup(createElement(ScreenMarkBadgeView, { mark, copy, onCopy: () => {} }));
    const failed = view("failed");
    expect(failed).toContain("Copy failed (screen-badge-copy)");
    expect(failed).toMatch(
      /data-screen-badge-manual="">c4\.12-tomb-picker#pit apps\/bloodtower\/src\/web\/components\/device\/TombPicker\.tsx</,
    );
    expect(view("idle")).not.toContain("data-screen-badge-manual");
    expect(view("copied")).not.toContain("data-screen-badge-manual");
  });
});
