import { describe, expect, it } from "vitest";
import {
  defineScreen,
  keepScreenStamp,
  pickScreenMark,
  type StampedMark,
  screenMark,
  screenStampOn,
} from "./ScreenMark.ts";

describe("keepScreenStamp", () => {
  it("carries ?screenId=1 to the next page, and nothing else", () => {
    expect(keepScreenStamp("/device", "?code=123456&screenId=1")).toBe("/device?screenId=1");
    expect(keepScreenStamp("/device", "?code=123456")).toBe("/device");
    expect(keepScreenStamp("/device", "?screenId=0")).toBe("/device");
  });
});

const TOMB = defineScreen({
  screen: "c4.12-tomb",
  role: "storyboard",
  variants: ["map", "listen"],
  source: "apps/bloodtower/src/web/components/board/TombBoard.tsx",
  mockupRef: { listen: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html#listen" },
});

const mark = (screen: string, leaf: boolean, variant = "v"): StampedMark => ({
  screen,
  variant,
  role: "storyboard",
  meta: null,
  source: null,
  mockupRef: null,
  leaf,
});

describe("screenMark", () => {
  it("stamps the screen, variant, role and source", () => {
    expect(screenMark(TOMB, "map")).toEqual({
      "data-bt-screen": "c4.12-tomb",
      "data-bt-variant": "map",
      "data-bt-role": "storyboard",
      "data-bt-source": "apps/bloodtower/src/web/components/board/TombBoard.tsx",
    });
  });

  it("stamps the variant's mockup when the screen names one", () => {
    expect(screenMark(TOMB, "listen")["data-bt-mockup"]).toBe(
      "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html#listen",
    );
    expect(screenMark(TOMB, "map")["data-bt-mockup"]).toBeUndefined();
  });

  it("writes meta as JSON, with unknown values as unavailable", () => {
    const attrs = screenMark(TOMB, "map", { room: 3, seats: null, heard: undefined });
    expect(JSON.parse(attrs["data-bt-meta"] ?? "")).toEqual({
      room: 3,
      seats: "unavailable",
      heard: "unavailable",
    });
  });

  it("leaves data-bt-meta off when there is no meta", () => {
    expect(screenMark(TOMB, "map", {})).not.toHaveProperty("data-bt-meta");
  });

  it("takes a screen-wide mockup as a string", () => {
    const one = defineScreen({
      screen: "c3.12-event",
      role: "storyboard",
      variants: ["quiet"],
      source: "x.tsx",
      mockupRef: "apps/bloodtower/plans/briefs/C3/12-event-scene/mockup.html",
    });
    expect(screenMark(one, "quiet")["data-bt-mockup"]).toBe(
      "apps/bloodtower/plans/briefs/C3/12-event-scene/mockup.html",
    );
  });
});

describe("pickScreenMark", () => {
  it("is null with no marks on the page", () => {
    expect(pickScreenMark([])).toBeNull();
  });

  it("takes the innermost mark: a mark with a mark inside it loses", () => {
    expect(pickScreenMark([mark("shell", false), mark("c4.09-battle", true)])?.screen).toBe(
      "c4.09-battle",
    );
  });

  it("takes the last innermost mark in document order when several are siblings", () => {
    const marks = [
      mark("shell", false),
      mark("c3.12-event", true),
      mark("c3.15-chapter-card", true),
    ];
    expect(pickScreenMark(marks)?.screen).toBe("c3.15-chapter-card");
  });
});

describe("screenStampOn", () => {
  it("is on with ?screenId=1", () => {
    expect(screenStampOn("?screenId=1", undefined)).toBe(true);
    expect(screenStampOn("?code=123456&screenId=1", "")).toBe(true);
  });

  it("is on when the build was made with BT_SCREEN_STAMP=1", () => {
    expect(screenStampOn("", "1")).toBe(true);
  });

  it.each([
    ["no query", "", undefined],
    ["?debug=1", "?debug=1", ""],
    ["?screenId=0", "?screenId=0", ""],
    ["?screenId=true", "?screenId=true", "0"],
  ])("is off with %s", (_name, search, flag) => {
    expect(screenStampOn(search, flag)).toBe(false);
  });
});
