import { type DeviceView, deviceViewPayloadSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreDeviceScreen } from "./CoreDeviceScreen.tsx";
import { helpScreenFor } from "./gearMenu.ts";

const group = {
  heroId: "hero-a",
  heroName: "Hero A",
  kingdom: "N" as const,
  kingdomLabel: "Arisilon (N)",
  spaceId: "N-radiant-mountains",
  spaceName: "Radiant Mountains",
  building: "citadel",
  inside: false,
  alone: true,
};

const table = {
  chapter: "Proving Grounds",
  day: 1,
  health: "unavailable" as const,
  purse: "unavailable" as const,
  actingGroup: "Hero A",
  actingHeroId: "hero-a",
  movesLeft: 4,
  moveRoll: 4,
  modifier: "none" as const,
  waitingFor: "Hero A is choosing",
  groups: [group],
};

const view = (actions: DeviceView["actions"], inside = false): DeviceView =>
  deviceViewPayloadSchema.parse({
    deviceId: "device-1",
    screen: "play",
    shows: "Day 1",
    heroes: [],
    actions,
    table: { ...table, groups: [{ ...group, inside }] },
  });

const html = (next: DeviceView) =>
  renderToStaticMarkup(
    createElement(CoreDeviceScreen, {
      live: true,
      view: next,
      onAct: () => undefined,
    }),
  );

const mapMarkup = (markup: string): string => {
  const start = markup.indexOf("data-move-map");
  const end = markup.indexOf("</section>", start);
  return markup.slice(start, end);
};

describe("acting iPad move map", () => {
  it("groups adjacent walks, Enter, and End turn, with no image", () => {
    const markup = html(
      view([
        {
          promptId: "day-1-roll-done",
          actionId: "continue",
          label: "Continue",
          open: true,
        },
        {
          promptId: "walk--hero-a--N-muted-forest",
          actionId: "walk",
          label: "Muted Forest",
          slot: "NE",
          open: true,
        },
        {
          promptId: "enter--hero-a--N-radiant-mountains",
          actionId: "enter",
          label: "Enter Citadel",
          open: true,
        },
        { promptId: "end-turn--hero-a", actionId: "end-turn", label: "End turn", open: true },
      ]),
    );
    expect(markup).toContain('data-screen="play"');
    const map = mapMarkup(markup);
    expect(map).toContain('data-action-id="walk"');
    expect(map).toContain("walk--hero-a--N-muted-forest");
    expect(map).toContain("Muted Forest");
    expect(map).not.toContain("Walk to");
    expect(map).toContain("data-tower-up");
    expect(map).toContain("data-you");
    expect(map).toMatch(/data-slot="NE"[^>]*><button[^>]*walk--hero-a--N-muted-forest/);
    expect(map.match(/data-slot="/g)).toHaveLength(8);
    expect(map).toContain("<svg");
    expect(map).not.toContain("Also adjacent");
    expect(map).toContain('data-action-id="enter"');
    expect(map).toContain("Enter Citadel");
    expect(map).toContain('data-action-id="end-turn"');
    expect(map).toContain("End turn");
    expect(map).not.toContain("<img");
    expect(map).not.toContain("day-1-roll-done");
    expect(markup).not.toContain("walk--hero-a--N-the-tundra");
  });

  it("asks a building's skulls with one Enter button for each count (#1221)", () => {
    const enter = (skulls: number) => ({
      promptId: `enter--hero-a--N-radiant-mountains--${skulls}`,
      actionId: "enter",
      label: `Enter Citadel, ${skulls} ${skulls === 1 ? "skull" : "skulls"}`,
      open: true as const,
    });
    const map = mapMarkup(html(view([0, 1, 2, 3].map(enter))));
    expect(map).toContain("Enter Citadel: how many skulls are here?");
    const buttons = map.match(/<button[^>]*data-action-id="enter"[^>]*>[^<]*/g) ?? [];
    expect(buttons.map((row) => row.split(">")[1])).toEqual(["0", "1", "2", "3"]);
    expect(buttons[1]).toContain('aria-label="Enter Citadel, 1 skull"');
    expect(buttons[1]).toContain('data-prompt-id="enter--hero-a--N-radiant-mountains--1"');
  });

  it("offers only Leave inside a place, with no move map", () => {
    const markup = html(
      view([{ promptId: "leave--hero-a", actionId: "leave", label: "Leave", open: true }], true),
    );
    expect(markup).not.toContain("data-move-map");
    expect(markup).toContain('data-action-id="leave"');
    expect(markup).toContain("Leave");
    expect(markup).not.toContain('data-action-id="walk"');
    expect(markup).not.toContain('data-action-id="end-turn"');
    expect(markup).not.toContain("<img");
    expect(markup).toContain('data-inside="true"');
  });
});

describe("objectives and Board pieces on the acting iPad (#1382, #1385)", () => {
  const walk = {
    promptId: "walk--hero-a--N-muted-forest",
    actionId: "walk",
    label: "Muted Forest",
    slot: "NE" as const,
    open: true as const,
  };
  const objectives = {
    current: "Hear Tomas at the well.",
    side: null,
    goal: "Bring the grain home.",
    goalChanged: false,
  };
  const withTable = (extra: Partial<NonNullable<DeviceView["table"]>>, hint?: string) => {
    const base = view([walk]);
    if (!base.table) throw new Error("No table.");
    return html({
      ...base,
      ...(hint ? { firstMoveHint: hint } : {}),
      table: { ...base.table, ...extra },
    });
  };

  it("hints at the current objective only, beside the moves", () => {
    const markup = withTable({ objectives });
    expect(markup).toContain('data-objective-hint="">Hear Tomas at the well.');
    expect(markup).not.toContain("Bring the grain home.");
  });

  it("lets the first-move line speak on turn 1, and says nothing for a story with no objectives", () => {
    expect(withTable({ objectives }, "Go to the well.")).not.toContain("data-objective-hint");
    expect(withTable({})).not.toContain("data-objective-hint");
  });

  it("shows a piece prompt's lines with one Done", () => {
    const promptId = "pieces-done--herald-done";
    const base = view([{ promptId, actionId: "continue", label: "Done", open: true }]);
    if (!base.table) throw new Error("No table.");
    const lines = ["Take the piece off Egan’s End (North)."];
    const markup = html({
      ...base,
      table: { ...base.table, pieceTask: { title: "Set the table", lines, promptId } },
    });
    expect(markup).toContain("Take the piece off Egan’s End (North).");
    expect(markup.match(/data-prompt-id="pieces-done--herald-done"/g)).toHaveLength(1);
  });
});

describe("C3/16 outcome scene on the iPad (SCR-018)", () => {
  it("EV-01, EV-08: renders TowerMark, auto-advance tick, no body buttons, and bottom toolbar", () => {
    const outcomeView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "play",
      shows: "Chapter cleared.",
      heroes: [],
      actions: [
        { promptId: "menu-quit", actionId: "quit-story", label: "Stop for tonight", open: true },
      ],
      table: {
        ...table,
        waitingFor: null,
        outcome: {
          stage: "scene",
          outcome: "won",
          reason: null,
          sceneId: "win",
          closingId: "win-chapter-1",
          caption: "Chapter cleared.",
          summary: "1 days. 2 quests done. 0 skulls on the board.",
          tick: "Moves on by itself.",
          cue: null,
          lineId: null,
          clip: false,
          holdMs: 4000,
        },
      },
    });
    const markup = html(outcomeView);
    expect(markup).toContain('data-outcome-stage="scene"');
    expect(markup).toContain('data-outcome-scene="win"');
    expect(markup).toContain('aria-label="The Tower"');
    expect(markup).toContain('data-tick-auto=""');
    expect(markup).toContain("Moves on by itself.");
    expect(markup).toContain("bt-bar--bottom");
    expect(markup).toContain('aria-label="Help"');
    expect(markup).toContain('aria-label="Menu"');
    // Zero body buttons inside bt-scroll: only toolbar buttons exist.
    const scrollStart = markup.indexOf('class="bt-scroll"');
    const scrollEnd = markup.indexOf("<footer", scrollStart);
    expect(markup.slice(scrollStart, scrollEnd)).not.toContain("<button");
  });

  it("helpScreenFor keeps tower-lost and paused help during pause even if table.outcome is present", () => {
    const outcome = { stage: "scene" };
    expect(
      helpScreenFor(
        { screen: "play", table: { outcome }, gear: { helpScreen: "outcome-scene" } },
        false,
      ),
    ).toBe("outcome-scene");
    expect(
      helpScreenFor(
        { screen: "pause", table: { outcome }, gear: { helpScreen: "tower-lost" } },
        false,
      ),
    ).toBe("tower-lost");
    expect(
      helpScreenFor({ screen: "pause", table: { outcome }, gear: { helpScreen: "paused" } }, false),
    ).toBe("paused");
  });
});

describe("the setup lists and the first move on the iPad (#1115, #1168)", () => {
  const rows = (...states: ("done" | "now" | "next")[]) =>
    states.map((state, index) => ({ text: `Row ${index}.`, state }));
  const listView = (setupList: DeviceView["setupList"], shows: string, label: string): DeviceView =>
    deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: setupList?.id === "tower" ? "tower-wake" : "setup",
      shows,
      heroes: [],
      actions: [{ promptId: "list-done", actionId: "continue", label, open: true }],
      setupList,
    });

  it("follows the TV's list with one Done, and does not repeat it", () => {
    const markup = html(
      listView({ id: "game", title: "This game", rows: rows("now", "now") }, "This game", "Done"),
    );
    expect(markup).toContain("Follow the list on the TV.");
    expect(markup).not.toContain("Row 0.");
    expect(markup.match(/data-action-id=/gu)).toHaveLength(1);
  });

  it("names the Tower's own row, and what the Tower answered under it", () => {
    const list = { id: "tower" as const, title: "The Tower", rows: rows("done", "now", "next") };
    const markup = html(listView(list, "The Tower did not answer.", "Connect the Tower"));
    expect(markup).toContain("Row 1.");
    expect(markup).toContain('data-tower-answer=""');
    expect(markup).toContain("The Tower did not answer.");
    const done = html(listView({ ...list, rows: rows("done", "done", "done") }, "Ready", "Done"));
    expect(done).toContain("Everything on the TV’s list is done.");
  });

  it("puts the first-move line above the moves, only when it was sent one", () => {
    const walk = {
      promptId: "walk--hero-a--N-muted-forest",
      actionId: "walk",
      label: "Muted Forest",
      slot: "NE" as const,
      open: true as const,
    };
    const map = mapMarkup(html({ ...view([walk]), firstMoveHint: "Enter, or walk." }));
    expect(map.indexOf("Enter, or walk.")).toBeGreaterThan(0);
    expect(map.indexOf("Enter, or walk.")).toBeLessThan(map.indexOf("Muted Forest"));
    expect(html(view([walk]))).not.toContain("data-first-move");
  });
});

describe("startup flow fixes (#1093, #1094, #1095, #1097)", () => {
  it("#1518 offers Use the Tower apart from Play without the Tower, and names each step once", () => {
    const choiceView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "tower-choice",
      shows: "Use the Tower tonight?",
      heroes: [],
      actions: [
        { promptId: "tower-connect", actionId: "confirm", label: "Use the Tower", open: true },
        {
          promptId: "play-without-tower",
          actionId: "play-without-tower",
          label: "Play without the Tower",
          open: true,
        },
      ],
    });
    const markup = html(choiceView);
    expect(markup).toContain(">Use the Tower</button>");
    expect(markup).toContain("Calibrate the Tower");
    expect(markup).toContain("Play without the Tower");
    expect(markup).not.toContain("Select Tower");
    expect(markup).toContain('data-tower-step="calibrate-pending"');

    const calView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "tower-wake",
      shows: "The Tower is awake. Calibrate it from an iPad.",
      heroes: [],
      actions: [
        {
          promptId: "tower-calibrate",
          actionId: "tower-calibrate",
          label: "Calibrate the Tower",
          open: true,
        },
      ],
    });
    const calMarkup = html(calView);
    expect(calMarkup).toContain("Calibrate the Tower");
    expect(calMarkup).toContain("data-no-skulls");
    expect(calMarkup).not.toContain('data-tower-step="calibrate-pending"');
  });

  it("#1094 names Tower volume scope, shows unavailable when unknown, and renames Try another", () => {
    const volView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "pick-story",
      shows: "How loud should the tower be? Press one to hear it.",
      heroes: [],
      actions: [
        { promptId: "volume-0", actionId: "volume-play", label: "Volume 0", open: true },
        { promptId: "volume-1", actionId: "volume-play", label: "Volume 1", open: true },
        { promptId: "volume-2", actionId: "volume-play", label: "Volume 2", open: true },
        {
          promptId: "volume-keep",
          actionId: "volume-keep",
          label: "Keep",
          open: false,
          reason: "Play a volume first.",
        },
        { promptId: "volume-again", actionId: "volume-again", label: "Try another", open: true },
      ],
    });
    const markup = html(volView);
    expect(markup).toContain('data-volume-scope="tower"');
    expect(markup).toContain("physical Tower’s speaker (not TV levels)");
    expect(markup).toContain("Current Tower volume: unavailable");
    expect(markup).toContain("Play another level");
    expect(markup).not.toContain("Try another");
  });

  it("#1095 shows one setting per iPad page with a selected state and no Continue button", () => {
    const settingsView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "game-settings",
      shows: "Party size: 4\nHints: Off",
      heroes: [],
      settings: [
        {
          id: "party-size",
          label: "Party size",
          optionId: "n-3",
          options: [
            { id: "n-1", label: "1" },
            { id: "n-2", label: "2" },
            { id: "n-3", label: "3" },
            { id: "n-4", label: "4" },
          ],
        },
        {
          id: "hints",
          label: "Hints",
          optionId: "off",
          options: [
            { id: "on", label: "On" },
            { id: "off", label: "Off" },
          ],
        },
      ],
      actions: [
        { promptId: "continue-game-settings", actionId: "continue", label: "Continue", open: true },
        { promptId: "back-game-settings", actionId: "back", label: "Back", open: true },
      ],
    });
    const markup = html(settingsView);
    expect(markup).toContain('data-setting-page="1"');
    expect(markup).toContain('data-setting-pages="2"');
    expect(markup).toContain('data-setting="party-size"');
    expect(markup).not.toContain('data-setting="hints"');
    expect(markup).toContain('data-option="n-3"');
    expect(markup).toContain('data-selected="true"');
    expect(markup).not.toContain("continue-game-settings");
    expect(markup).toContain("back-game-settings");
  });

  it("#1097 renders the iPad hero carousel with Deselect for a picked hero", () => {
    const joinView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "claim-heroes",
      shows: "1 of 2 picked",
      heroes: [
        { id: "hero-a", name: "Halden", claim: "yours", lines: [] },
        { id: "hero-b", name: "Tilda", claim: "open", lines: [] },
      ],
      actions: [
        { promptId: "continue-claim-heroes", actionId: "continue", label: "Continue", open: true },
      ],
    });
    const markup = renderToStaticMarkup(
      createElement(CoreDeviceScreen, {
        live: true,
        view: joinView,
        onAct: () => undefined,
        onHold: () => undefined,
      }),
    );
    expect(markup).toContain('data-hero-carousel=""');
    expect(markup).toContain('data-action="hero-prev"');
    expect(markup).toContain('data-action="hero-next"');
    expect(markup).toContain("Deselect Halden");
    expect(markup).toContain('data-selected="true"');
    expect(markup).not.toContain('data-hero-panel="hero-b"');
  });
});
