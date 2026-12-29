import { describe, expect, it } from "vitest";
import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { configureChapters } from "../chapter/chapters.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import { configurePicks, setMoves } from "../encounter/picks.ts";
import { strikeIfAsked } from "../event/fightKit.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { configureQuests, type DungeonDef, ensureQuests, questsFromPack } from "../quest/store.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { projectShellView } from "../session/view.ts";
import type { CampLocal } from "./loop.ts";
import { type CampConfig, campRecordOf } from "./record.ts";

const VILLAGE = "N-egans-end";

const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning", fight: 2, hitPoints: 10 },
  })),
};

const camp = (config: Partial<CampConfig> = {}, item: string | null = "signet"): DungeonDef => ({
  id: "camp",
  chapter: 2,
  item,
  type: "encampment",
  config: { type: "encampment", full_temper: "fight", ...config },
});

type Choices = NonNullable<CampConfig["choices"]>;
const PRIZE = {
  id: "crest",
  label: "Buy the crest",
  price: { gold: 3 },
  temper: 0,
  gives: { kind: "prize" },
} as Choices[number];
const choice = (id: string, extra: Record<string, unknown>): Choices[number] =>
  ({ id, label: id, temper: 1, gives: { kind: "flag", flag: id }, ...extra }) as Choices[number];

/** A group inside the building at the camp, the Quest pick open. */
const atCamp = (
  def: DungeonDef,
  heroes = ["hero-a"],
  set: (play: PlayState) => void = () => undefined,
): ShellState => {
  const play = initPlayState("camp~test-event:none", PROVING_GROUNDS_PLAY);
  play.content = { ...play.content, tuning: { ...tuningRoot(), fight_enabled: true } };
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  Object.assign(group, { spaceId: VILLAGE, heroIds: heroes, insideBuilding: true });
  configurePicks(play, { chapter: 2 });
  setMoves(play, group.id, 3);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: 8, max: 10 },
      corruptions: 0,
      gold: 20,
    });
  }
  configureQuests(play, { dungeonDefs: [def], bySpace: { [VILLAGE]: def.id } });
  set(play);
  const turn: GroupTurnLocal = {
    groupId: group.id,
    movesLeft: 3,
    awaitingPress: false,
    encounterPending: true,
    landedOnBuildingWithNoMoves: false,
  };
  const encounter: EncounterLocal = {
    groupId: group.id,
    movesLeft: 3,
    serial: 0,
    step: { kind: "menu" },
  };
  const base = initialShellState({ sessionId: "s", seed: "camp", stories: [STORY] });
  const state: ShellState = {
    ...base,
    screen: "play",
    stage: "playing",
    play,
    holdings: Object.fromEntries(heroes.map((id, i) => [id, `pad-${i + 1}`])),
    loops: {
      ...base.loops,
      stack: [
        { loopId: "group-turn", phase: "body", local: turn, finishing: false },
        { loopId: "encounter", phase: "body", local: encounter, finishing: false },
      ],
    } as ShellState["loops"],
  };
  refreshOffersAfterRestore(state);
  return state;
};

const playOf = (state: ShellState): PlayState => {
  if (!state.play) throw new Error("no play");
  return state.play;
};
const quests = (state: ShellState) => ensureQuests(playOf(state));
const record = (state: ShellState) => campRecordOf(playOf(state), "camp");
const sheet = (state: ShellState, id = "hero-a") => heroSheet(ensureClock(playOf(state)), id);
const local = (state: ShellState): CampLocal | undefined =>
  state.loops.stack.find((row) => row.loopId === "encampment")?.local as CampLocal | undefined;
const open = (state: ShellState) => state.offered.filter((o) => o.open);
const offered = (state: ShellState, suffix: string) =>
  open(state).find((o) => o.promptId.endsWith(suffix));

const send = (state: ShellState, promptId: string, actionId: string): ShellState =>
  strikeIfAsked(
    stepShell(state, { kind: "press", v: 1, deviceId: "pad-1", promptId, actionId }).state,
  );
const press = (state: ShellState, suffix: string): ShellState => {
  const offer = offered(state, suffix);
  if (!offer) throw new Error(`No ${suffix} in ${open(state).map((o) => o.promptId)}`);
  return send(state, offer.promptId, offer.actionId);
};
const endWait = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return stepShell(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state;
};
const enter = (state: ShellState) => press(state, "--pick--quest");
const reload = (state: ShellState): ShellState => {
  const restored = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(restored);
  return restored;
};
/** A second visit: the same quests in a fresh turn. */
const again = (state: ShellState, def: DungeonDef): ShellState =>
  atCamp(def, ["hero-a"], (play) => {
    Object.assign(ensureQuests(play), structuredClone(ensureQuests(playOf(state))));
  });

const inBattle = (state: ShellState) => state.loops.stack.some((row) => row.loopId === "battle");

/** Plays the battle on the stack to its end. */
const fight = (state: ShellState, how: "win" | "retreat" | "fall"): ShellState => {
  let now = state;
  for (let turn = 0; turn < 300 && inBattle(now); turn += 1) {
    if (openDayWait(now.loops.stack)) now = endWait(now);
    else if (how === "retreat" && offered(now, "--retreat")) now = press(now, "--retreat");
    else if (offered(now, "--fight")) now = press(now, "--fight");
    else if (open(now).some((o) => o.promptId.startsWith("give--"))) {
      const give = open(now).find((o) => o.promptId.startsWith("give--"));
      if (give) now = send(now, give.promptId, give.actionId);
    } else now = press(now, "--attack");
  }
  expect(inBattle(now)).toBe(false);
  return now;
};

const rigged = (state: ShellState, how: "win" | "lose"): ShellState => {
  playOf(state).testBattle = how === "win" ? { wounds: 1, rolls: [] } : { wounds: 30, rolls: [] };
  return state;
};

describe("encampment defs from a pack", () => {
  const pack = (dungeon: boolean) => ({
    chapters: [
      {
        index: 1,
        quests: [
          {
            id: "traders",
            quest_type: "encampment",
            scene: "traders",
            ...(dungeon
              ? { dungeon: { type: "encampment" as const, full_temper: "flee" as const } }
              : {}),
          },
        ],
      },
    ],
    scenes: [{ id: "traders", options: [{ id: "go", label: "Go", effects: [] }] }],
  });

  it("plays a quest with no dungeon block as its plain scene, as before", () => {
    const loaded = questsFromPack(pack(false));
    expect(loaded.dungeonDefs).toEqual([]);
    expect(loaded.defs.map((def) => def.id)).toEqual(["traders"]);
  });

  it("keeps a side item the camp sells from standing in for the prize", () => {
    const base = pack(true);
    const loaded = questsFromPack({
      ...base,
      chapters: [
        {
          index: 1,
          quests: [
            {
              id: "traders",
              quest_type: "encampment",
              dungeon: {
                type: "encampment" as const,
                full_temper: "flee" as const,
                choices: [
                  {
                    id: "charm",
                    label: "Buy the charm",
                    temper: 0,
                    gives: { kind: "item" as const, item: "charm" },
                  },
                ],
              },
            },
          ],
        },
      ],
      items: [
        { id: "charm", from: { quest: "traders" } },
        { id: "crest", from: { quest: "traders" } },
      ],
    });
    expect(loaded.dungeonDefs[0]?.item).toBe("crest");
  });

  it("plays a quest with a block as a camp", () => {
    const loaded = questsFromPack(pack(true));
    expect(loaded.defs).toEqual([]);
    expect(loaded.dungeonDefs.map((def) => def.type)).toEqual(["encampment"]);
  });
});

describe("temper and choices", () => {
  const def = camp({
    choices: [
      choice("insult", { temper: 2 }),
      choice("once", { temper: 1, once: true, price: { gold: 5 } }),
      PRIZE,
    ],
  });

  it("moves temper by each choice, pays it and keeps the once-only one used across visits", () => {
    let state = enter(atCamp(def));
    state = press(press(state, "--choice--insult"), "--choice--once");
    expect(record(state)?.temper).toBe(3);
    expect(record(state)?.used).toEqual(["once"]);
    expect(sheet(state).gold).toBe(15);
    expect(quests(state).flags).toEqual(["insult", "once"]);
    expect(offered(state, "--choice--once")).toBeUndefined();
    state = press(state, "--leave");
    expect(state.loops.stack.some((row) => row.loopId === "encampment")).toBe(false);

    state = enter(again(state, def));
    expect(record(state)?.temper).toBe(3);
    expect(offered(state, "--choice--once")).toBeUndefined();
    expect(offered(state, "--choice--insult")).toBeDefined();
  });

  it("refuses a press the step has moved past", () => {
    const first = enter(atCamp(def));
    const stale = offered(first, "--choice--insult");
    const state = press(first, "--choice--insult");
    const late = send(state, stale?.promptId ?? "", stale?.actionId ?? "");
    expect(record(late)?.temper).toBe(2);
  });

  it("closes a choice the purse cannot pay, and says unknown gold is unknown", () => {
    const poor = enter(
      atCamp(def, ["hero-a"], (play) => {
        setHeroSheet(play, "hero-a", { ...heroSheet(ensureClock(play), "hero-a"), gold: 1 });
      }),
    );
    expect(offered(poor, "--choice--crest")).toBeUndefined();
    const view = projectShellView(poor).table?.camp;
    expect(view?.choices.find((row) => row.id === "crest")?.blocked).toBe("gold");

    const unknown = enter(
      atCamp(def, ["hero-a"], (play) => {
        const { gold: _gold, ...rest } = heroSheet(ensureClock(play), "hero-a");
        setHeroSheet(play, "hero-a", rest);
      }),
    );
    expect(
      projectShellView(unknown).table?.camp?.choices.find((row) => row.id === "crest")?.blocked,
    ).toBe("gold-unknown");
  });

  it("takes one copy of a story-item price from the hero who carries it", () => {
    const priced = camp({
      choices: [choice("swap", { price: { item: "signet" } }), PRIZE],
    });
    const none = enter(atCamp(priced));
    expect(offered(none, "--choice--swap")).toBeUndefined();
    let state = enter(
      atCamp(priced, ["hero-a"], (play) => {
        ensureQuests(play).items["hero-a"] = ["signet", "signet"];
      }),
    );
    state = press(state, "--choice--swap");
    expect(quests(state).items["hero-a"]).toEqual(["signet"]);
  });

  it("hands goods and items to the hero the group picks", () => {
    const goods = camp({
      choices: [
        choice("drink", { gives: { kind: "goods", goods: "potion" } }),
        choice("charm", { gives: { kind: "item", item: "tomas-map" } }),
        PRIZE,
      ],
    });
    let state = enter(atCamp(goods, ["hero-a", "hero-b"]));
    state = press(press(state, "--choice--drink"), "--pick--hero-b");
    expect(sheet(state, "hero-b").items).toEqual(["potion"]);
    state = press(press(state, "--choice--charm"), "--pick--hero-a");
    expect(quests(state).items["hero-a"]).toEqual(["tomas-map"]);
    expect(local(state)?.step.kind).toBe("camp");
  });

  it("is done once the prize is held, paid once", () => {
    let state = enter(atCamp(def));
    state = press(press(state, "--choice--crest"), "--pick--hero-a");
    expect(quests(state).done).toEqual(["camp"]);
    expect(quests(state).items["hero-a"]).toEqual(["signet"]);
    // 20, less the price, plus the quest's 10.
    expect(sheet(state).gold).toBe(27);
  });

  it("is done at once when the pack gives the quest no item", () => {
    const state = press(
      enter(atCamp(camp({ choices: def.config && [choice("a", {}), PRIZE] }, null))),
      "--choice--crest",
    );
    expect(quests(state).done).toEqual(["camp"]);
  });
});

describe("the haggle die", () => {
  const haggle = (price: Record<string, unknown>) =>
    camp({
      choices: [
        { ...PRIZE, id: "crest", haggle: true, temper: 1, ...price } as Choices[number],
        choice("a", {}),
      ],
    });

  it.each([
    ["plain", 10],
    ["warriors", 11],
    ["potion", 12],
    ["gear", 13],
  ])("takes the %s face's discount", (face, gold) => {
    let state = enter(atCamp(haggle({ price: { gold: 10 } })));
    state = press(press(press(state, "--choice--crest"), `--face--${face}`), "--pick--hero-a");
    // 20, less the price after the face, plus the quest's 10.
    expect(sheet(state).gold).toBe(gold + 10);
    expect(record(state)?.temper).toBe(1);
  });

  it("never pays gold back on a cheap price", () => {
    let state = enter(atCamp(haggle({ price: { gold: 1 } })));
    state = press(press(press(state, "--choice--crest"), "--face--gear"), "--pick--hero-a");
    expect(sheet(state).gold).toBe(30);
  });

  it("sells nothing on the hooded figure, raises temper one more and closes it for the visit", () => {
    const def = haggle({ price: { gold: 10 }, once: true });
    let state = enter(atCamp(def));
    state = press(press(state, "--choice--crest"), "--face--hooded");
    expect(sheet(state).gold).toBe(20);
    expect(record(state)).toMatchObject({ temper: 2, used: [] });
    expect(offered(state, "--choice--crest")).toBeUndefined();
    state = enter(again(press(state, "--leave"), def));
    expect(offered(state, "--choice--crest")).toBeDefined();
  });

  it("rolls for an item price too, with nothing to discount", () => {
    let state = enter(
      atCamp(haggle({ price: { item: "tomas-map" } }), ["hero-a"], (play) => {
        ensureQuests(play).items["hero-a"] = ["tomas-map"];
      }),
    );
    state = press(press(press(state, "--choice--crest"), "--face--gear"), "--pick--hero-a");
    expect(quests(state).items["hero-a"]).toEqual(["signet"]);
  });
});

describe("Calm them", () => {
  const def = camp({ choices: [choice("insult", { temper: 3 }), PRIZE] });
  const advantaged = (play: PlayState) => {
    setHeroSheet(play, "hero-a", {
      ...heroSheet(ensureClock(play), "hero-a"),
      advantages: [{ id: "adv-1", value: 1 }],
    });
  };

  it("takes 2 off once per camp and spends nothing", () => {
    let state = enter(atCamp(def, ["hero-a"], advantaged));
    state = press(press(state, "--choice--insult"), "--calm");
    expect(record(state)).toMatchObject({ temper: 1, calmUsed: true });
    expect(sheet(state).advantages).toHaveLength(1);
    expect(offered(state, "--calm")).toBeUndefined();
    expect(projectShellView(state).table?.camp?.note?.kind).toBe("calmed");
  });

  it("counts a Wild story item", () => {
    const state = enter(
      atCamp(def, ["hero-a"], (play) => {
        ensureQuests(play).itemBonuses = { "tomas-map": { use: "spend", wild: 5 } };
        ensureQuests(play).items["hero-a"] = ["tomas-map"];
      }),
    );
    expect(offered(state, "--calm")).toBeDefined();
  });

  it("is not offered to a party with no Advantage", () => {
    expect(offered(enter(atCamp(def)), "--calm")).toBeUndefined();
  });
});

describe("a full temper that flees", () => {
  const flee = (item: string | null = "signet") =>
    camp(
      {
        full_temper: "flee",
        flee_flag: "warned",
        choices: [choice("insult", { temper: 6 }), PRIZE],
      },
      item,
    );

  it("sets the warning, leaves the prize for the party and is done", () => {
    let state = press(enter(atCamp(flee())), "--choice--insult");
    expect(quests(state).flags).toEqual(["insult", "warned"]);
    expect(local(state)?.step).toMatchObject({ kind: "beat", beat: "fled" });
    state = endWait(reload(state));
    state = press(reload(state), "--pick--hero-a");
    expect(quests(state).done).toEqual(["camp"]);
    expect(quests(state).items["hero-a"]).toEqual(["signet"]);
    expect(quests(state).flags).toEqual(["insult", "warned"]);
  });

  it("is done with no pick when there is no item", () => {
    const state = endWait(press(enter(atCamp(flee(null))), "--choice--insult"));
    expect(quests(state).done).toEqual(["camp"]);
  });

  it("leaves no prize behind for an optional detour", () => {
    let state = enter(
      atCamp(flee(), ["hero-a"], (play) => {
        configureChapters(play, {
          chapters: [{ index: 1, quests: [] }],
          seals: [],
          brokenSeals: [],
          foeLevel: { chapter1: 1 },
          route: { detours: [{ id: "camp", chapter: 2 }] },
        } as never);
      }),
    );
    state = endWait(press(state, "--choice--insult"));
    expect(quests(state).done).toEqual(["camp"]);
    expect(quests(state).items["hero-a"]).toBeUndefined();
  });

  it("gives the goods of the last choice before the camp goes", () => {
    const def = camp({
      full_temper: "flee",
      choices: [
        choice("drink", { temper: 1, gives: { kind: "goods", goods: "potion" } }),
        choice("insult", { temper: 5 }),
        PRIZE,
      ],
    });
    let state = enter(atCamp(def, ["hero-a", "hero-b"]));
    state = press(press(state, "--choice--insult"), "--choice--drink");
    state = press(reload(state), "--pick--hero-b");
    expect(sheet(state, "hero-b").items).toEqual(["potion"]);
    state = press(endWait(state), "--pick--hero-a");
    expect(quests(state).done).toEqual(["camp"]);
  });
});

describe("a full temper that fights", () => {
  const def = camp({
    choices: [
      choice("drink", { temper: 1, gives: { kind: "goods", goods: "potion" } }),
      choice("insult", { temper: 5 }),
      PRIZE,
    ],
  });
  const enraged = () => press(enter(atCamp(def)), "--choice--insult");
  /** Temper 5, then the goods that fill it. */
  const hostile = () => press(press(enraged(), "--choice--drink"), "--pick--hero-a");

  it("gives the goods, turns hostile and starts the battle one level up", () => {
    let state = hostile();
    expect(sheet(state).items).toEqual(["potion"]);
    expect(record(state)?.hostile).toBe(true);
    state = endWait(reload(state));
    expect(inBattle(state)).toBe(true);
    const battle = state.loops.stack.find((row) => row.loopId === "battle")?.local as {
      battle: { foe: { level: number } };
      foeAs: number;
    };
    expect(battle.battle.foe.level).toBe((record(state)?.level ?? 0) + 1);
    expect(battle.foeAs).toBe(record(state)?.level);
  });

  it("a win takes the prize free", () => {
    let state = fight(endWait(rigged(hostile(), "win")), "win");
    state = press(state, "--pick--hero-a");
    expect(quests(state).done).toEqual(["camp"]);
    expect(quests(state).items["hero-a"]).toEqual(["signet"]);
  });

  it("a retreat leaves the camp hostile with its foe, and the next visit opens in the fight", () => {
    let state = fight(endWait(rigged(hostile(), "lose")), "retreat");
    expect(quests(state).done).toEqual([]);
    expect(record(state)?.hostile).toBe(true);
    expect(record(state)?.standing).not.toBeNull();
    state = enter(again(state, def));
    expect(inBattle(state)).toBe(true);
  });

  it("a fall fails the visit and keeps the camp", () => {
    const state = fight(endWait(rigged(hostile(), "lose")), "fall");
    expect(state.loops.stack.some((row) => row.loopId === "encampment")).toBe(false);
    expect(quests(state).done).toEqual([]);
    expect(record(state)?.hostile).toBe(true);
  });
});

describe("restore", () => {
  it("brings back the die and offers it again", () => {
    const def = camp();
    let state = press(enter(atCamp(def)), "--choice--haggle-hard");
    state = reload(state);
    expect(local(state)?.step).toMatchObject({ kind: "die", choiceId: "haggle-hard" });
    expect(offered(state, "--face--plain")).toBeDefined();
  });
});
