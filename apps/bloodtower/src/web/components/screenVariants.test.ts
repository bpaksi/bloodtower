import {
  BATTLE_BEATS,
  type BattleScene as BattleSceneView,
  type BoardView,
  TOMB_VIEWS,
  TOWER_VIEWS,
  viewScreenSchema,
} from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { BATTLE_VISUAL_STATES, battleVariant } from "./board/BattleScene.tsx";
import { CHAPTER_CARD_VISUAL_STATES, chapterCardVariant } from "./board/ChapterCard.tsx";
import { STORY_BOARD_VISUAL_STATES, storyBoardVariant } from "./board/CoreStoryBoard.tsx";
import { EVENT_VISUAL_STATES, eventVariant } from "./board/EventScene.tsx";
import { QUEST_VISUAL_STATES, questVariant } from "./board/QuestScene.tsx";
import { STARTUP_VISUAL_STATES, startupVariant } from "./board/StartupBoard.tsx";
import { TOMB_VISUAL_STATES } from "./board/TombBoard.tsx";
import { TOWER_VISUAL_STATES } from "./board/TowerBoard.tsx";
import { DEVICE_VISUAL_STATES } from "./device/CoreDeviceScreen.tsx";
import { JOIN_VISUAL_STATES, joinVariant } from "./device/JoinScreen.tsx";
import { TITLE_VISUAL_STATES, titleVariant } from "./title/TitleScreen.tsx";

/**
 * #867: every variant a component resolves is one it declares, so `data-bt-variant` never carries
 * a state the extracted catalog does not list. Where the protocol has the list, the tuple matches it.
 */

type Table = NonNullable<BoardView["table"]>;
type Event = NonNullable<Table["event"]>;
type Quest = NonNullable<NonNullable<Table["building"]>["quest"]>;
type Beat = NonNullable<Table["chapterBeat"]>;

const within = (tuple: readonly string[], value: string) => expect(tuple).toContain(value);

describe("screen variants stay within their declared unions", () => {
  it("the device shell has one look per view screen, plus the volume step", () => {
    expect([...DEVICE_VISUAL_STATES].sort()).toEqual(
      [...viewScreenSchema.options, "pick-story-sound"].sort(),
    );
  });

  it("the Tomb board's looks are the protocol's Tomb views", () => {
    expect([...TOMB_VISUAL_STATES]).toEqual([...TOMB_VIEWS]);
  });

  it("the Tower board's looks are the protocol's Tower views", () => {
    expect([...TOWER_VISUAL_STATES]).toEqual([...TOWER_VIEWS]);
  });

  it("the battle resolves every stage and every beat kind", () => {
    const stages = ["choice", "actions", "retreat-guard", "beat", "closed"] as const;
    for (const stage of stages) {
      for (const warn of [[], ["hero-a"]]) {
        const scene = { stage, warn, beat: null } as unknown as BattleSceneView;
        within(BATTLE_VISUAL_STATES, battleVariant(scene));
      }
    }
    for (const kind of BATTLE_BEATS) {
      const scene = { stage: "beat", warn: [], beat: { kind } } as unknown as BattleSceneView;
      expect(battleVariant(scene)).toBe(kind);
    }
    const warned = { stage: "choice", warn: ["hero-a"], beat: null } as unknown as BattleSceneView;
    expect(battleVariant(warned)).toBe("warn");
  });

  it("the event resolves every type and result", () => {
    const types = ["quiet", "windfall", "hazard", "foes", "disaster", "people"] as const;
    const results = [null, { kind: "windfall" }, { kind: "saved" }, { kind: "hit-points" }];
    for (const type of types) {
      for (const result of results) {
        for (const offer of [null, "rumour", "trick"]) {
          within(EVENT_VISUAL_STATES, eventVariant({ type, result, offer } as unknown as Event));
        }
      }
    }
  });

  it("the quest resolves every phase, and the Reveal", () => {
    for (const phase of ["choose", "hero", "rewards", "end"] as const) {
      within(QUEST_VISUAL_STATES, questVariant({ phase, reveal: null } as unknown as Quest));
    }
    expect(questVariant({ phase: "hero", reveal: "signet" } as unknown as Quest)).toBe("reveal");
  });

  it("the startup board resolves every view screen", () => {
    for (const screen of viewScreenSchema.options) {
      for (const pieceCheck of [null, {}]) {
        within(
          STARTUP_VISUAL_STATES,
          startupVariant(screen, pieceCheck as unknown as BoardView["pieceCheck"]),
        );
      }
    }
    expect(startupVariant("piece-check", null)).toBe("line");
    expect(startupVariant("play", null)).toBe("line");
    expect(startupVariant("setup", null)).toBe("setup");
  });

  it("the play board resolves every layer", () => {
    for (const paused of [null, "Paused"]) {
      for (const holding of [false, true]) {
        for (const moment of [null, "grey-stair.01"]) {
          for (const layer of ["move", "place"] as const) {
            within(STORY_BOARD_VISUAL_STATES, storyBoardVariant(paused, holding, moment, layer));
          }
        }
      }
    }
    expect(storyBoardVariant("Paused", true, null, "move")).toBe("pause");
    expect(storyBoardVariant(null, false, "grey-stair.01", "place")).toBe("place");
  });

  it("the chapter card, join and title screens resolve within their unions", () => {
    for (const stage of ["card", "stamp", "close", "reveal", "table"] as const) {
      within(CHAPTER_CARD_VISUAL_STATES, chapterCardVariant(stage as Beat["stage"]));
    }
    for (const shown of [null, "123456"]) {
      for (const live of [false, true]) within(JOIN_VISUAL_STATES, joinVariant(shown, live));
    }
    for (const intro of [false, true]) {
      for (const sound of [false, true]) within(TITLE_VISUAL_STATES, titleVariant(intro, sound));
    }
  });
});
