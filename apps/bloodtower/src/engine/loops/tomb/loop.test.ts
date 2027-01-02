import { describe, expect, it, vi } from "vitest";
import { tombSceneSchema } from "../../../protocols/v2/views.ts";
import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { foeEntry } from "../battle/foes.ts";
import { type BattleLocal, battleLoop } from "../battle/play.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import { configurePicks, ensurePicks, presentGold, setMoves } from "../encounter/picks.ts";
import { strikeIfAsked } from "../event/fightKit.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { configureQuests, ensureQuests } from "../quest/store.ts";
import type { ShellEvent } from "../session/events.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { pauseGoWithoutPrompt, pauseReconnectPrompt } from "../session/reconnect.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { TOWER_DISCONNECTED, TOWER_READY } from "../session/tower.ts";
import { projectShellView } from "../session/view.ts";
import { TOMB_TUNING } from "./fixtures.ts";
import { buildTomb, type TombRoom } from "./layout.ts";
import { type TombLocal, tombLoop } from "./loop.ts";
import { type TombRecord, tombRecordOf } from "./record.ts";

/** C4 / 06: The Barrow played through the shell, from the Quest pick, by presses and waits. */

const BARROW = "E-utars-barrows";
const SEED = "c406~test-event:none";

const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning, Fireball", fight: 2, hitPoints: 10 },
  })),
};

const room = (
  id: number,
  kind: TombRoom["kind"],
  doors: TombRoom["doors"] = {},
  trap: TombRoom["trap"] = null,
): TombRoom => ({
  id,
  x: id % 4,
  y: Math.floor(id / 4),
  doors,
  kind,
  trap,
  hint: kind === "guardian" ? "battle" : kind,
});

/**
 * A tomb set by hand: from the entrance, Left a Pit, Ahead Falling Rocks, Right an empty room with
 * a battle room ahead of it, the guardian to its left and the Exit to its right.
 */
const handTomb = (level = 1): TombRecord => ({
  layout: {
    rooms: [
      room(0, "nothing", { left: 1, ahead: 2, right: 3 }),
      room(1, "trap", { ahead: 6 }, "pit"),
      room(2, "trap", { ahead: 7 }, "falling-rocks"),
      room(3, "nothing", { ahead: 4, left: 5, right: "exit" }),
      room(4, "battle", { ahead: 8 }),
      room(5, "guardian"),
      room(6, "nothing"),
      room(7, "nothing"),
      room(8, "battle"),
    ],
    exit: { x: 3, y: 3 },
  },
  level,
  found: [0],
  cleared: [0],
  standing: {},
  exitFound: false,
});

type Setup = {
  heroes?: string[];
  hp?: Record<string, number>;
  corruptions?: Record<string, number>;
  gold?: number;
  seed?: string;
  /** Null: the game builds its own on the first entry. */
  tomb?: TombRecord | null;
};

const build = (setup: Setup = {}): ShellState => {
  const seed = setup.seed ?? SEED;
  const heroes = setup.heroes ?? ["hero-a", "hero-b"];
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  play.content = {
    ...play.content,
    tuning: { ...tuningRoot(), fight_enabled: true, tomb: TOMB_TUNING },
  };
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  group.spaceId = BARROW;
  group.heroIds = [...heroes];
  group.insideBuilding = true;
  configurePicks(play, { chapter: 2 });
  setMoves(play, group.id, 3);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: setup.hp?.[id] ?? 10, max: 10 },
      corruptions: setup.corruptions?.[id] ?? 0,
      gold: setup.gold ?? 15,
    });
  }
  configureQuests(play, {
    tombDefs: [{ id: "barrow", chapter: 2, item: "signet" }],
    markersByChapter: { 2: { [BARROW]: "barrow" } },
    chapter: 2,
  });
  if (setup.tomb !== null) ensureQuests(play).tombs = { barrow: setup.tomb ?? handTomb() };
  const base = initialShellState({ sessionId: "s", seed, stories: [STORY] });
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
const groupOf = (state: ShellState) => {
  const group = playOf(state).groups[0];
  if (!group) throw new Error("no group");
  return group;
};
const frame = <T>(state: ShellState, loopId: string): T | undefined =>
  state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;
const tomb = (state: ShellState) => frame<TombLocal>(state, "tomb");
const battle = (state: ShellState) => frame<BattleLocal>(state, "battle");
const record = (state: ShellState): TombRecord => {
  const found = tombRecordOf(playOf(state), "barrow");
  if (!found) throw new Error("no tomb");
  return found;
};
const sheet = (state: ShellState, id: string) => heroSheet(ensureClock(playOf(state)), id);
const hp = (state: ShellState, id: string) => sheet(state, id).hp?.hp;
const quests = (state: ShellState) => ensureQuests(playOf(state));
const offers = (state: ShellState) => state.offered.filter((o) => o.open);

const press = (state: ShellState, suffix: string, device = "pad-1"): ShellState => {
  const offer = offers(state).find((o) => o.promptId.endsWith(suffix));
  if (!offer) {
    throw new Error(`No offer ends with ${suffix}: ${offers(state).map((o) => o.promptId)}`);
  }
  return strikeIfAsked(
    stepShell(state, {
      kind: "press",
      v: 1,
      deviceId: device,
      promptId: offer.promptId,
      actionId: offer.actionId,
    }).state,
  );
};
const offered = (state: ShellState, suffix: string) =>
  offers(state).some((o) => o.promptId.endsWith(suffix));

const endWait = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return stepShell(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state;
};

const visit = (state: ShellState = build()): ShellState => press(state, "--pick--quest");

/** The next battle's count and rounds, as a test seed would set them. */
const nextBattle = (state: ShellState, wounds: number | undefined, rolls: boolean[] = []) => {
  playOf(state).testBattle = { ...(wounds === undefined ? {} : { wounds }), rolls };
  return state;
};

/** Plays the battle out: waits end, Fight is pressed, every standing hero attacks. */
const fight = (start: ShellState): ShellState => {
  let state = start;
  for (let turn = 0; turn < 200 && battle(state); turn += 1) {
    if (openDayWait(state.loops.stack)) {
      state = endWait(state);
      continue;
    }
    if (offered(state, "--fight")) {
      state = press(state, "--fight");
      continue;
    }
    const attack = offers(state).find((o) => o.promptId.endsWith("--attack"));
    if (!attack) throw new Error(`The battle offers ${offers(state).map((o) => o.promptId)}`);
    const heroId = attack.promptId.split("--")[1] ?? "";
    state = press(state, attack.promptId, state.holdings[heroId] ?? "");
  }
  return state;
};

const retreat = (start: ShellState): ShellState => {
  let state = press(start, "--retreat");
  while (battle(state)) state = endWait(state);
  return state;
};

const saveAndRestore = (state: ShellState): ShellState => {
  const restored = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(restored);
  return restored;
};

/** The Signet pick, then the quest's rewards and end hook. */
const closeQuest = (state: ShellState): ShellState => endWait(endWait(state));

describe("C4/06 EV-09 the tomb is built on the first entry only", () => {
  it("has no layout before, builds 7 rooms on entry, and keeps them on the next visit", () => {
    const seed = Array.from({ length: 200 }, (_, i) => `ev09-${i}~test-event:none`).find(
      (row) => buildTomb({ seed: `${row}:tomb:barrow`, tuning: TOMB_TUNING }).rooms.length === 7,
    );
    if (!seed) throw new Error("No seed deals 7 rooms.");
    const before = build({ seed, tomb: null });
    expect(tombRecordOf(playOf(before), "barrow")).toBeNull();
    const first = visit(before);
    const built = structuredClone(record(first).layout);
    expect(built.rooms).toHaveLength(7);
    const out = press(first, "--leave");
    // The next visit is under another seed, so a layout built again would not be the same one.
    const again = visit(build({ seed: SEED, tomb: structuredClone(record(out)) }));
    expect(record(again).layout).toEqual(built);
  });
});

/** The Tomb's open presses, without the room they are for. */
const verbs = (state: ShellState) =>
  offers(state)
    .filter((o) => o.promptId.startsWith("tomb--"))
    .map((o) => o.promptId.split("--").slice(3).join("--"));

describe("C4/06 EV-04 and EV-23 listening, and the guardian's threshold", () => {
  it("a listened corridor offers no Bold, and its battle starts on guard", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--listen--ahead");
    expect(offered(state, "--bold--ahead")).toBe(false);
    expect(offered(state, "--bold--left")).toBe(true);
    state = press(state, "--guard--ahead");
    expect(battle(state)?.battle.stance).toBe("on-guard");
  });

  it("shows the guardian's door, then offers Bold, On guard or Leave", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--bold--left");
    expect(tomb(state)?.step).toEqual({ kind: "threshold", direction: "left" });
    expect(battle(state)).toBeUndefined();
    expect(parses(state).view).toBe("threshold");
    expect(verbs(state)).toEqual(["bold--left", "guard--left", "leave"]);
    state = press(state, "--guard--left");
    expect(battle(state)?.battle.stance).toBe("on-guard");
  });

  it("offers a listened guardian door on guard or Leave only", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--listen--left");
    state = press(state, "--guard--left");
    expect(tomb(state)?.step.kind).toBe("threshold");
    expect(parses(state).view).toBe("threshold");
    expect(battle(state)).toBeUndefined();
    expect(verbs(state)).toEqual(["guard--left", "leave"]);
  });
});

describe("C4/06 EV-13 listening is free and unlimited", () => {
  it("costs nothing, five times down each kind of corridor, and sends the kind's sound", () => {
    // From the entrance a trap and an empty room; from the empty room, a battle.
    const listenFive = (start: ShellState, direction: string, kind: string) => {
      let state = start;
      const moves = ensurePicks(playOf(state)).moves[groupOf(state).id];
      const gold = sheet(state, "hero-a").gold;
      const serials: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        state = press(state, `--listen--${direction}`);
        expect(parses(state).heard).toMatchObject({ direction, sound: `snd.listen-${kind}` });
        serials.push(parses(state).heard?.serial as number);
      }
      // A new serial each time, so the board plays it each time.
      expect(new Set(serials).size).toBe(5);
      expect(ensurePicks(playOf(state)).moves[groupOf(state).id]).toBe(moves);
      expect(sheet(state, "hero-a").gold).toBe(gold);
      return state;
    };
    listenFive(visit(), "left", "trap");
    const right = listenFive(visit(), "right", "nothing");
    listenFive(press(right, "--guard--right"), "ahead", "battle");
  });
});

describe("C4/06 EV-06 a trap costs its flat loss", () => {
  it("Falling Rocks takes 2 from each hero; the Pit takes 4 from the one picked; both rooms are spent", () => {
    let state = press(visit(), "--bold--ahead");
    expect([hp(state, "hero-a"), hp(state, "hero-b")]).toEqual([8, 8]);
    expect(record(state).cleared).toContain(2);
    state = endWait(state);
    state = press(state, "--leave");
    state = visit(
      build({ hp: { "hero-a": 8, "hero-b": 8 }, tomb: structuredClone(record(state)) }),
    );
    state = press(state, "--bold--left");
    expect([hp(state, "hero-a"), hp(state, "hero-b")]).toEqual([8, 8]);
    state = press(state, "--victim--hero-a", "pad-2");
    expect([hp(state, "hero-a"), hp(state, "hero-b")]).toEqual([4, 8]);
    expect(record(state).cleared).toContain(1);
  });
});

describe("C4/06 EV-07, EV-16 A and EV-17 retreating and leaving", () => {
  it("a retreat leaves the Tomb: the group on The Barrow's space, the room uncleared, the foe kept", () => {
    let state = press(visit(), "--bold--right");
    state = nextBattle(state, 7);
    state = press(state, "--guard--ahead");
    state = retreat(state);
    expect(tomb(state)).toBeUndefined();
    expect(frame(state, "encounter")).toBeUndefined();
    expect(groupOf(state)).toMatchObject({ spaceId: BARROW, insideBuilding: false });
    expect(record(state).found).toEqual([0, 3, 4]);
    expect(record(state).cleared).not.toContain(4);
    expect(record(state).standing[4]?.wounds).toBe(7);
    expect(record(state).layout).toEqual(handTomb().layout);
    expect(quests(state).done).not.toContain("barrow");
  });

  it("#830: that retreat is free, with the Tomb as the battle's context", () => {
    let state = press(visit(), "--bold--right");
    state = press(nextBattle(state, 7), "--guard--ahead");
    expect(battle(state)?.context).toMatchObject({ when: "tomb", cameFrom: null });
    state = press(state, "--retreat");
    expect(battle(state)?.end).toMatchObject({ kind: "retreated", moveSpent: false });
    expect(ensureClock(playOf(state)).events.some((row) => row.kind === "move.spent")).toBe(false);
  });

  it("Leave before the next door changes no room, foe or purse", () => {
    let state = visit();
    const kept = structuredClone(record(state));
    const gold = presentGold(playOf(state), groupOf(state).id);
    state = press(state, "--leave");
    expect(tomb(state)).toBeUndefined();
    expect(groupOf(state)).toMatchObject({ spaceId: BARROW, insideBuilding: false });
    expect(record(state)).toEqual(kept);
    expect(sheet(state, "hero-a").gold).toBe(15);
    expect(presentGold(playOf(state), groupOf(state).id)).toBe(gold);
    expect(quests(state).done).toEqual([]);
  });
});

describe("C4/06 EV-15 another group meets the same foe", () => {
  it("keeps its count, and one fresh Bold cut takes 7 to 6", () => {
    let state = press(visit(), "--bold--right");
    state = nextBattle(state, 7);
    state = press(state, "--guard--ahead");
    const first = battle(state)?.battle.foe;
    state = retreat(state);
    const kept = structuredClone(record(saveAndRestore(state)));
    let second = press(visit(build({ heroes: ["hero-c", "hero-d"], tomb: kept })), "--bold--right");
    expect(record(second).cleared).not.toContain(4);
    expect(record(second).layout).toEqual(handTomb().layout);
    second = press(second, "--bold--ahead");
    expect(tomb(second)?.at).toBe(4);
    expect(battle(second)?.battle.foe).toMatchObject({ id: first?.id, level: first?.level });
    expect(battle(second)?.battle.foe.wounds).toBe(6);
  });
});

describe("C4/06 EV-08 spells come back on each visit", () => {
  const fireball = "--hero-a--r1--spell-fireball";

  it("is not offered in the visit's next battle, and is offered after leaving and coming back", () => {
    let state = press(visit(), "--bold--right");
    state = nextBattle(state, 9, [true, true, true, true]);
    state = press(press(state, "--guard--ahead"), "--fight");
    state = press(state, fireball);
    state = fight(press(state, "--hero-b--r1--attack", "pad-2"));
    state = press(press(nextBattle(state, 30, [true]), "--bold--ahead"), "--fight");
    expect(offered(state, "--hero-a--r1--attack")).toBe(true);
    expect(offered(state, fireball)).toBe(false);
    state = press(state, "--hero-a--r1--attack");
    state = press(state, "--hero-b--r1--attack", "pad-2");
    while (openDayWait(state.loops.stack)) state = endWait(state);
    state = retreat(state);
    const kept = structuredClone(record(state));
    let again = press(visit(build({ tomb: kept })), "--bold--right");
    again = press(press(again, "--bold--ahead"), "--bold--ahead");
    again = press(again, "--fight");
    expect(offered(again, fireball)).toBe(true);
  });
});

describe("C4/06 EV-05 and EV-16 B the guardian", () => {
  it("fights at the quest's level + 1, then the group picks one present hero for the Signet", () => {
    let state = press(visit(build({ tomb: handTomb(2) })), "--bold--right");
    state = press(state, "--bold--left");
    state = nextBattle(state, 1);
    const closes = vi.spyOn(battleLoop, "resultUp");
    state = press(state, "--bold--left");
    expect(battle(state)?.battle.foe.level).toBe(3);
    expect(battle(state)?.foeName).toBe("Moor Raiders");
    // The entry Bold takes the guardian's last point: no round is played.
    expect(battle(state)?.battle.result?.kind).toBe("won");
    state = fight(state);
    expect(closes.mock.results.map((r) => r.value?.kind)).toEqual(["won"]);
    closes.mockRestore();
    const visits = vi.spyOn(tombLoop, "resultUp");
    expect(tomb(state)?.step).toEqual({ kind: "signet", item: "signet" });
    expect(offers(state).filter((o) => o.promptId.includes("--signet--"))).toHaveLength(2);
    expect(quests(state).done).not.toContain("barrow");
    const gold = (s: ShellState) => (sheet(s, "hero-a").gold ?? 0) + (sheet(s, "hero-b").gold ?? 0);
    const afterBattle = gold(state);
    state = press(state, "--signet--hero-b");
    expect(visits.mock.results.map((r) => r.value?.outcome)).toEqual(["done"]);
    visits.mockRestore();
    expect(quests(state).items).toEqual({ "hero-b": ["signet"] });
    expect(quests(state).done).toEqual(["barrow"]);
    expect(record(state).cleared).toContain(5);
    // The battle paid as battles do; the quest wrapper pays the quest's reward, once (DEC-494).
    expect(gold(state)).toBe(afterBattle + quests(state).tuning.questGold);
    state = closeQuest(state);
    expect(gold(state)).toBe(afterBattle + quests(state).tuning.questGold);
    expect(offered(state, "--pick--quest")).toBe(false);
  });
});

const table = (state: ShellState) => projectShellView(state).table;
const scene = (state: ShellState) => table(state)?.tomb;
const corridor = (state: ShellState, direction: string) =>
  scene(state)?.corridors.find((row) => row.direction === direction);
const labels = (state: ShellState) => projectShellView(state).actions.map((a) => a.label);
const parses = (state: ShellState) => tombSceneSchema.parse(scene(state));

describe("C4/12 the Tomb's view", () => {
  it("EV-01 and EV-02 shows the map and three corridors, in place of the building menu", () => {
    const state = visit();
    expect(parses(state)).toMatchObject({
      questId: "barrow",
      view: "corridors",
      roomsFound: 1,
      advantage: 0,
      rooms: [{ number: 1, x: 0, y: 0, current: true }],
      exit: { x: 3, y: 3, current: false },
      heard: null,
      trap: null,
      signet: null,
    });
    expect(scene(state)?.corridors.map((c) => [c.direction, c.open])).toEqual([
      ["left", true],
      ["ahead", true],
      ["right", true],
    ]);
    expect(corridor(state, "left")?.bold).toBe(
      offers(state).find((o) => o.promptId.endsWith("--bold--left"))?.promptId,
    );
    expect(table(state)?.building).toBeNull();
    expect(projectShellView(state).place).toBeNull();
    expect(labels(state)).toEqual(expect.arrayContaining(["Listen", "Bold", "On guard", "Leave"]));
  });

  it("EV-06 numbers rooms in the order found, glows the current one and counts Advantages", () => {
    const start = build();
    setHeroSheet(playOf(start), "hero-a", {
      ...sheet(start, "hero-a"),
      advantages: [
        { id: "one", value: 1 },
        { id: "two", value: 2 },
      ],
    });
    const state = press(visit(start), "--bold--right");
    expect(scene(state)?.advantage).toBe(3);
    expect(scene(state)?.rooms.map((r) => [r.number, r.x, r.y, r.current])).toEqual([
      [1, 0, 0, false],
      [2, 3, 0, true],
    ]);
    expect(corridor(state, "right")?.open).toBe(true);
  });

  it("EV-08 a listen sends the pack's sound to the board and strikes Bold out there", () => {
    const state = press(visit(), "--listen--ahead");
    expect(parses(state).heard).toMatchObject({ direction: "ahead", sound: "snd.listen-trap" });
    expect(corridor(state, "ahead")).toMatchObject({ listened: true, bold: null });
    expect(corridor(state, "ahead")?.listen).not.toBeNull();
    expect(corridor(state, "ahead")?.guard).not.toBeNull();
    expect(corridor(state, "left")?.listen).not.toBeNull();
  });

  it("#1408 offers Listen again on a listened corridor, and each replay sounds", () => {
    const first = press(visit(), "--listen--ahead");
    const before = parses(first).heard?.serial as number;
    const again = press(first, "--listen--ahead");
    expect(parses(again).heard?.serial).toBeGreaterThan(before);
    expect(corridor(again, "ahead")).toMatchObject({ listened: true, bold: null });
  });

  it("#1408 keeps each listened door's clue until the party leaves the room", () => {
    let state = press(press(visit(), "--listen--left"), "--listen--right");
    const clues = (at: ShellState) => parses(at).corridors.map((row) => row.heard);
    expect(clues(state)).toEqual(["snd.listen-trap", null, "snd.listen-nothing"]);
    expect(clues(saveAndRestore(state))).toEqual(clues(state));
    state = press(state, "--guard--right");
    expect(clues(state)).toEqual([null, null, null]);
    expect(parses(state).heard).toBeNull();
  });

  it("#1408 restores the last listen's caption from a save made before per-door captions", () => {
    const state = press(visit(), "--listen--ahead");
    delete (tomb(state) as Partial<TombLocal>).clues;
    expect(corridor(saveAndRestore(state), "ahead")?.heard).toBe("snd.listen-trap");
  });

  it.each([
    ["left", "pit", "bold", 4],
    ["left", "pit", "guard", 2],
    ["ahead", "falling-rocks", "bold", 2],
    ["ahead", "falling-rocks", "guard", 1],
  ])("#1406 %s: a %s met %s takes %i", (direction, kind, verb, loss) => {
    let state = press(visit(), `--${verb}--${direction}`);
    const stance = verb === "bold" ? "bold" : "on-guard";
    expect(parses(state).trap).toMatchObject({ kind, stance, loss });
    if (kind === "pit") state = press(state, "--victim--hero-b");
    expect(parses(state).trap).toMatchObject({ stance, loss });
    expect(hp(state, "hero-b")).toBe(10 - loss);
  });

  it("EV-07 and EV-15 a Pit shows the trap with one pick per hero, then its beat", () => {
    let state = press(visit(), "--bold--left");
    expect(parses(state)).toMatchObject({ view: "trap", trap: { kind: "pit", wait: null } });
    expect(scene(state)?.trap?.victims.map((v) => v.name)).toEqual(
      scene(state)?.trap?.heroes.map((h) => h.name),
    );
    expect(scene(state)?.leave).toBeNull();
    expect(labels(state)).toEqual(
      expect.arrayContaining(scene(state)?.trap?.heroes.map((h) => h.name) ?? []),
    );
    state = press(state, "--victim--hero-b");
    expect(parses(state).trap).toMatchObject({
      victims: [],
      heroes: [
        { heroId: "hero-a", hp: { hp: 10, max: 10 } },
        { heroId: "hero-b", hp: { hp: 6, max: 10 } },
      ],
      wait: { holdMs: 4000, lineId: null },
    });
  });

  it("EV-03 a battle shows beside the map", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--bold--ahead");
    expect(parses(state)).toMatchObject({ view: "battle", leave: null });
    expect(table(state)?.battle).not.toBeNull();
  });

  it("EV-19 a listened guardian door shows the sealed door, then On guard or Leave", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--listen--left");
    state = press(state, "--guard--left");
    expect(parses(state).view).toBe("threshold");
    expect(scene(state)?.corridors.filter((c) => c.open)).toMatchObject([
      { direction: "left", listen: null, bold: null },
    ]);
    expect(corridor(state, "left")?.guard).not.toBeNull();
    expect(scene(state)?.leave).not.toBeNull();
    expect(parses(press(state, "--guard--left")).view).toBe("battle");
  });

  it("EV-20 the Signet is picked on the Tomb's own screen, one button per hero", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--bold--left");
    state = fight(press(nextBattle(state, 1), "--bold--left"));
    expect(parses(state)).toMatchObject({ view: "signet", signet: { item: "signet" } });
    expect(scene(state)?.signet?.picks.map((p) => p.heroId)).toEqual(["hero-a", "hero-b"]);
    expect(table(state)?.building).toBeNull();
    expect(table(press(state, "--signet--hero-b"))?.tomb).toBeNull();
  });

  it("EV-01 the Exit takes only Leave", () => {
    let state = press(visit(), "--bold--right");
    state = press(state, "--bold--right");
    expect(parses(state)).toMatchObject({ view: "exit", exit: { current: true } });
    expect(scene(state)?.corridors.some((c) => c.open)).toBe(false);
    expect(scene(state)?.leave).not.toBeNull();
  });
});

describe("C4/06 EV-12 battle rooms hold the quest's foe at the quest's level", () => {
  it("is the level-2 quest's foe at level 2 in every battle room of its tomb", () => {
    const seen: number[] = [];
    let state = press(visit(build({ tomb: handTomb(2) })), "--bold--right");
    for (const onward of ["--bold--ahead", "--bold--ahead"]) {
      state = press(nextBattle(state, 1, [true]), onward);
      expect(battle(state)?.battle.foe).toMatchObject({ id: foeEntry(2).id, level: 2 });
      expect(battle(state)?.foeName).toBe(foeEntry(2).name);
      seen.push(tomb(state)?.at as number);
      state = fight(state);
    }
    const rooms = handTomb().layout.rooms.filter((r) => r.kind === "battle");
    expect(seen).toEqual(rooms.map((r) => r.id));
  });
});

describe("each battle in a Tomb deals its own cards and rolls", () => {
  const seedOf = (state: ShellState): string => {
    const seed = battle(state)?.battle.seed;
    if (!seed) throw new Error("No battle is on.");
    return seed;
  };
  const toRoomFour = (state: ShellState) =>
    press(press(visit(state), "--bold--right"), "--bold--ahead");

  it("room after room and into the guardian, on one day", () => {
    let state = toRoomFour(build());
    const first = seedOf(state);
    state = press(fight(nextBattle(state, 1)), "--bold--ahead");
    const second = seedOf(state);
    state = fight(nextBattle(state, 1));
    const kept = structuredClone(record(state));
    state = press(press(visit(build({ tomb: kept })), "--bold--right"), "--listen--left");
    state = press(press(state, "--guard--left"), "--guard--left");
    expect(new Set([first, second, seedOf(state)]).size).toBe(3);
  });

  it("a room fought again after a retreat", () => {
    const state = toRoomFour(build());
    const first = seedOf(state);
    const out = retreat(state);
    const again = toRoomFour(build({ tomb: structuredClone(record(out)) }));
    expect(seedOf(again)).not.toBe(first);
  });

  it("the same one after a save and a Continue before it", () => {
    const door = press(visit(build()), "--bold--right");
    const restored = saveAndRestore(door);
    const direct = seedOf(press(door, "--bold--ahead"));
    expect(seedOf(press(restored, "--bold--ahead"))).toBe(direct);
  });
});

describe("C4/06 EV-19 a trap fall in the Tomb", () => {
  it("(a) a fallen hero is at 1 hit point and goes on with the group", () => {
    let state = press(visit(build({ hp: { "hero-a": 4 } })), "--bold--left");
    state = press(state, "--victim--hero-a");
    expect(hp(state, "hero-a")).toBe(1);
    expect(sheet(state, "hero-a").corruptions).toBe(1);
    state = endWait(state);
    expect(groupOf(state).heroIds).toEqual(["hero-a", "hero-b"]);
    expect(offered(state, "--bold--ahead")).toBe(true);
  });

  it("(a) a solo hero above the loss does not fall", () => {
    let state = press(visit(build({ heroes: ["hero-a"], hp: { "hero-a": 5 } })), "--bold--left");
    state = endWait(press(state, "--victim--hero-a"));
    expect(hp(state, "hero-a")).toBe(1);
    expect(sheet(state, "hero-a").corruptions).toBe(0);
    expect(tomb(state)?.outcome).toBeNull();
    expect(offered(state, "--bold--ahead")).toBe(true);
  });

  it.each([
    ["the Pit", "left", 1, { hp: { "hero-a": 4 } }],
    ["Falling Rocks", "ahead", 2, { hp: { "hero-a": 2 } }],
  ] as const)("(a) and (e) %s fell one of two: the spent room asks nothing again", (...args) => {
    const [, door, roomId, setup] = args;
    let state = press(visit(build(setup)), `--bold--${door}`);
    if (door === "left") state = press(state, "--victim--hero-a");
    expect(sheet(state, "hero-a")).toMatchObject({ corruptions: 1, hp: { hp: 1 } });
    state = endWait(state);
    expect(tomb(state)?.outcome).toBeNull();
    expect(record(state).cleared).toContain(roomId);
    // The next room's presses are offered, and the fallen hero is still with the group.
    expect(offered(state, "--leave")).toBe(true);
    expect(offers(state).some((o) => o.promptId.includes("--bold--"))).toBe(true);
    expect(groupOf(state).heroIds).toEqual(["hero-a", "hero-b"]);
    expect(sheet(state, "hero-b").corruptions).toBe(0);
    const later = press(
      visit(build({ ...setup, tomb: structuredClone(record(press(state, "--leave"))) })),
      `--bold--${door}`,
    );
    expect(tomb(later)?.step.kind).toBe("room");
    expect(hp(later, "hero-a")).toBe(setup.hp["hero-a"]);
  });

  it.each([
    ["Falling Rocks fells both", { hp: { "hero-a": 2, "hero-b": 1 }, gold: 30 }, "ahead", 2],
    ["the Pit fells a solo hero", { heroes: ["hero-a"], hp: { "hero-a": 4 }, gold: 30 }, "left", 1],
  ] as const)("(b) and (e) %s: the quest fails, no gold goes, the trap is spent", (...args) => {
    const [, setup, door, roomId] = args;
    const results = vi.spyOn(tombLoop, "resultUp");
    let state = press(visit(build(setup as Setup)), `--bold--${door}`);
    if (door === "left") state = press(state, "--victim--hero-a");
    state = endWait(state);
    // The Tomb hands up `failed`, not the `left` of a group that walked out.
    expect(results.mock.results.map((r) => r.value?.outcome)).toEqual(["failed"]);
    results.mockRestore();
    for (const id of groupOf(state).heroIds) {
      expect(hp(state, id)).toBe(1);
      expect(sheet(state, id).corruptions).toBe(1);
      expect(sheet(state, id).gold).toBe(30);
    }
    expect(tomb(state)).toBeUndefined();
    expect(groupOf(state)).toMatchObject({ spaceId: BARROW, insideBuilding: false });
    expect(quests(state).done).toEqual([]);
    expect(offers(state).some((o) => o.promptId.startsWith("tomb--"))).toBe(false);
    // No menu or quest rewards follow a failed quest, so no gold line.
    expect(table(state)?.building ?? null).toBeNull();
    expect(openDayWait(state.loops.stack)).toBeNull();
    expect(record(state).cleared).toContain(roomId);
    const again = press(
      visit(build({ ...(setup as Setup), tomb: structuredClone(record(state)) })),
      `--bold--${door}`,
    );
    expect(tomb(again)?.step.kind).toBe("room");
    expect(hp(again, "hero-a")).toBe((setup as Setup).hp?.["hero-a"]);
  });

  /* (c) and (d): the unwind is also counted on a real host, in `server/core/outcomeScene.test.ts`. */
  it("(c) a third corruption from the Pit loses the game and offers nothing more", () => {
    const results = vi.spyOn(tombLoop, "resultUp");
    let state = press(
      visit(build({ heroes: ["hero-a"], hp: { "hero-a": 3 }, corruptions: { "hero-a": 2 } })),
      "--bold--left",
    );
    state = press(state, "--victim--hero-a");
    expect(ensureClock(playOf(state)).outcome).toMatchObject({ lost: true, reason: "corruption" });
    // The Tomb closes once, and neither as done nor as failed: the loss is the only result.
    expect(results.mock.results.map((r) => r.value?.outcome)).toEqual(["left"]);
    results.mockRestore();
    expect(tomb(state)).toBeUndefined();
    expect(offers(state).some((o) => o.promptId.startsWith("tomb--"))).toBe(false);
    expect(quests(state).done).toEqual([]);
    expect(openDayWait(state.loops.stack)).toBeNull();
  });

  it.each([
    ["A first", ["hero-a", "hero-b"]],
    ["B first", ["hero-b", "hero-a"]],
  ])("(d) Rocks fell both: A takes a third corruption, B a first (%s)", (_, heroes) => {
    const results = vi.spyOn(tombLoop, "resultUp");
    const state = press(
      visit(build({ heroes, hp: { "hero-a": 2, "hero-b": 2 }, corruptions: { "hero-a": 2 } })),
      "--bold--ahead",
    );
    expect(sheet(state, "hero-a").corruptions).toBe(3);
    expect(sheet(state, "hero-b").corruptions).toBe(1);
    expect(ensureClock(playOf(state)).outcome).toMatchObject({ lost: true, reason: "corruption" });
    expect(results.mock.results.map((r) => r.value?.outcome)).toEqual(["left"]);
    results.mockRestore();
    expect(tomb(state)).toBeUndefined();
    expect(offers(state).some((o) => o.promptId.startsWith("tomb--"))).toBe(false);
    expect(quests(state).done).toEqual([]);
  });
});

describe("C4/06 EV-22 a trap is the one dealt at the build", () => {
  /** The two trap rooms off the entrance, where the built Tomb holds two different traps. */
  const twoTraps = (seed: string) => {
    const layout = buildTomb({ seed: `${seed}:tomb:barrow`, tuning: TOMB_TUNING });
    const near = Object.entries(layout.rooms[0]?.doors ?? {}).flatMap(([direction, door]) => {
      const trap = door === "exit" ? null : layout.rooms[door]?.trap;
      return trap ? [{ direction, door: door as number, trap }] : [];
    });
    const first = near[0];
    const other = near.find((row) => row.trap !== first?.trap);
    return first && other ? { layout, rooms: [first, other] } : null;
  };

  it("holds the same trap in both orders of entry, on two runs of one seed", () => {
    const seed = Array.from({ length: 5_000 }, (_, i) => `ev22-${i}~test-event:none`).find(
      twoTraps,
    );
    const found = seed ? twoTraps(seed) : null;
    if (!seed || !found) throw new Error("No seed has two different traps off the entrance.");

    /** One run: enters both rooms in this order, keeping the Tomb between the visits. */
    const run = (rooms: typeof found.rooms) => {
      let kept: TombRecord | null = null;
      return rooms.map(({ direction, door }) => {
        let state = visit(build({ seed, tomb: kept }));
        expect(record(state).layout).toEqual(found.layout);
        state = press(state, `--bold--${direction}`);
        const step = tomb(state)?.step;
        const trap = step?.kind === "trap" ? step.trap : null;
        if (trap === "pit") state = press(state, "--victim--hero-a");
        state = endWait(state);
        // Entering drew nothing new: the room's dealt trap is as built.
        expect(record(state).layout).toEqual(found.layout);
        kept = structuredClone(record(press(state, "--leave")));
        return [door, trap] as const;
      });
    };

    const forward = run(found.rooms);
    const backward = run([...found.rooms].reverse());
    const dealt = found.rooms.map(({ door, trap }) => [door, trap] as const);
    expect(forward).toEqual(dealt);
    expect(backward).toEqual([...dealt].reverse());
  });
});

describe("C4/06 EV-02 every room is nothing, battle or trap", () => {
  /** The doors from the entrance to each room, never through the guardian's. */
  const ways = (layout: TombRecord["layout"]) => {
    const found = new Map<number, { directions: string[]; passed: number[] }>([
      [0, { directions: [], passed: [] }],
    ]);
    const queue = [0];
    for (const at of queue) {
      const here = found.get(at);
      if (!here || layout.rooms[at]?.kind === "guardian") continue;
      for (const [direction, door] of Object.entries(layout.rooms[at]?.doors ?? {})) {
        if (door === "exit" || found.has(door)) continue;
        found.set(door, {
          directions: [...here.directions, direction],
          passed: at === 0 ? [] : [...here.passed, at],
        });
        queue.push(door);
      }
    }
    found.delete(0);
    return found;
  };

  /** What the table is shown on entering the room the last press opened. */
  const shownKind = (start: ShellState): "nothing" | "battle" | "trap" => {
    let state = start;
    const step = tomb(state)?.step;
    if (step?.kind === "threshold") state = press(state, `--guard--${step.direction}`);
    if (battle(state)) return "battle";
    const entered = tomb(state)?.step.kind;
    if (entered === "trap") return "trap";
    if (entered === "room") return "nothing";
    throw new Error(`Entering showed ${String(entered)}.`);
  };

  it.each([0, 1, 2, 3, 4, 5])("enters every room of built Tomb %i", (n) => {
    const seed = `ev02-${n}~test-event:none`;
    const built = structuredClone(record(visit(build({ seed, tomb: null }))));
    const paths = ways(built.layout);
    expect(paths.size).toBe(built.layout.rooms.length - 1);
    for (const [id, { directions, passed }] of paths) {
      // The rooms on the way are spent, so only the room under test answers.
      const kept = { ...structuredClone(built), cleared: [0, ...passed] };
      let state = visit(build({ seed, tomb: kept }));
      for (const direction of directions) state = press(state, `--bold--${direction}`);
      const kind = built.layout.rooms[id]?.kind;
      expect([id, shownKind(state)]).toEqual([id, kind === "guardian" ? "battle" : kind]);
    }
  });
});

/** A game seed whose own Tomb has, off the entrance, the trap asked for with a battle past it. */
const seedWith = (trap: "pit" | "falling-rocks", markers = "") => {
  for (let i = 0; i < 20_000; i += 1) {
    const seed = `ev20-${i}~test-event:none${markers}`;
    const { rooms } = buildTomb({ seed: `${seed}:tomb:barrow`, tuning: TOMB_TUNING });
    for (const [direction, door] of Object.entries(rooms[0]?.doors ?? {})) {
      if (door === "exit" || rooms[door]?.trap !== trap) continue;
      for (const [onward, next] of Object.entries(rooms[door]?.doors ?? {})) {
        if (next !== "exit" && rooms[next]?.kind === "battle") return { seed, direction, onward };
      }
    }
  }
  throw new Error(`No seed has a ${trap} room with a battle past it.`);
};

describe("C4/06 EV-20 a trap fall through the session", () => {
  /**
   * Falling Rocks off the entrance fells one of two, then the Spine Fiends room past it is met
   * Bold and played one round. The seed alone sets the foe: its count before the Bold cut, the
   * round's win and the Spines. After the visit, only presses and waits move the game.
   */
  const spineRound = (count: number) => {
    const { seed, direction, onward } = seedWith(
      "falling-rocks",
      `~test-battle:wounds=${count + 1}+rolls=w+ability=spines`,
    );
    let state = press(
      visit(build({ seed, tomb: null, hp: { "hero-a": 2 } })),
      `--bold--${direction}`,
    );
    expect(sheet(state, "hero-a")).toMatchObject({ corruptions: 1, hp: { hp: 1 }, gold: 15 });
    expect(sheet(state, "hero-b").gold).toBe(15);
    state = endWait(state);
    // The fallen hero is offered in the next room with the group.
    expect(groupOf(state).heroIds).toEqual(["hero-a", "hero-b"]);
    expect(offered(state, `--bold--${onward}`)).toBe(true);
    state = press(state, `--bold--${onward}`);
    expect(battle(state)?.battle.foe).toMatchObject({ wounds: count, wonRoundAbility: "spines" });
    expect(battle(state)?.battle.heroes.map((h) => h.out)).toEqual([false, false]);
    state = press(state, "--fight");
    for (const id of ["hero-a", "hero-b"]) {
      state = press(state, `--${id}--r1--attack`, state.holdings[id] ?? "");
    }
    const after = battle(state);
    if (!after) throw new Error("The battle ended before it could be read.");
    return { state, after };
  };

  it("Falling Rocks fell one of two, then a Spine Fiends room of count 1 is won: no Spines", () => {
    const { state, after } = spineRound(1);
    expect(after.battle.result?.kind).toBe("won");
    expect(after.battle.log.map((e) => e.kind)).not.toContain("round.spines");
    expect(JSON.stringify(projectShellView(state))).not.toMatch(/spine/i);
    const done = fight(state);
    expect(tomb(done)?.step.kind).toBe("room");
    expect(sheet(done, "hero-a").gold).toBeGreaterThanOrEqual(15);
  });

  it("the same room with a count to spare does show the Spines", () => {
    const { after } = spineRound(12);
    expect(after.battle.result).toBeNull();
    expect(after.battle.log.map((e) => e.kind)).toContain("round.spines");
  });

  it("a second seed: a Pit fells a solo hero, who is back on the board, the quest failed", () => {
    const { seed, direction } = seedWith("pit");
    const results = vi.spyOn(tombLoop, "resultUp");
    let state = press(
      visit(build({ seed, tomb: null, heroes: ["hero-a"], hp: { "hero-a": 4 } })),
      `--bold--${direction}`,
    );
    state = endWait(press(state, "--victim--hero-a"));
    expect(results.mock.results.map((r) => r.value?.outcome)).toEqual(["failed"]);
    results.mockRestore();
    expect(tomb(state)).toBeUndefined();
    expect(groupOf(state)).toMatchObject({ spaceId: BARROW, insideBuilding: false });
    expect(quests(state).done).toEqual([]);
    expect(sheet(state, "hero-a").gold).toBe(15);
  });
});

/** A table with a tower in play and both iPads joined, as a pause needs. */
const live = (state: ShellState): ShellState => {
  // A group with no iPad would hold the table at the disconnect pause.
  playOf(state).groups = [groupOf(state)];
  state.boundStoryId = STORY.card.id;
  const party = STORY.settings.find((s) => s.id === "party-size");
  const two = party?.options.find((o) => o.label === "2");
  if (!two) throw new Error("The story offers no party of two.");
  state.settingValues = { ...state.settingValues, "party-size": two.id };
  state.towerLinked = true;
  state.towerWithout = false;
  state.tower = TOWER_READY;
  state.devices = new Set(["pad-1", "pad-2"]);
  return state;
};

const send = (state: ShellState, event: ShellEvent): ShellState => stepShell(state, event).state;

const loseTower = (state: ShellState): ShellState => {
  const paused = send(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
  expect(paused.pause?.cause).toBe("tower-lost");
  return paused;
};

/** Confirms or skips every piece-check step until play goes on. */
const passPieceCheck = (start: ShellState): ShellState => {
  let state = start;
  for (let i = 0; i < 12 && state.screen === "piece-check"; i += 1) {
    const next =
      offers(state).find((o) => o.actionId === "skip") ??
      offers(state).find((o) => o.actionId === "confirm");
    if (!next) throw new Error("The piece check offers nothing.");
    state = press(state, next.promptId);
  }
  return state;
};

const INTERRUPTIONS: [string, (state: ShellState) => ShellState][] = [
  [
    "the Menu's Tower, Go on without, then Yes",
    (state) => {
      const gear = { kind: "gear", v: 1, deviceId: "pad-1" } as const;
      let next = send(state, { ...gear, action: "open", item: "tower" });
      next = send(next, { ...gear, action: "pick", pick: "Go on without" });
      next = send(next, { ...gear, action: "done", item: "tower", pick: "Go on without" });
      expect(next.towerWithout).toBe(true);
      return next;
    },
  ],
  [
    "a lost tower, then Go on without",
    (state) => {
      const paused = loseTower(state);
      return passPieceCheck(press(paused, pauseGoWithoutPrompt(paused.pauseSerial)));
    },
  ],
  [
    "a lost tower, then Reconnect",
    (state) => {
      const paused = loseTower(state);
      let next = press(paused, pauseReconnectPrompt(paused.pauseSerial));
      next = send(next, { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true });
      next = send(next, { kind: "tower-snapshot", v: 1, tower: TOWER_READY });
      next = press(next, "tower-calibrate");
      next = send(next, { kind: "tower-result", v: 1, capabilityId: "tower.calibrate", ok: true });
      return passPieceCheck(next);
    },
  ],
  [
    "a dropped iPad that takes its hero again",
    (state) => {
      let next = send(state, { kind: "device-drop", v: 1, deviceId: "pad-2" });
      expect(next.pause?.cause).toBe("disconnect");
      next = send(next, { kind: "device-join", v: 1, deviceId: "pad-2" });
      return send(next, {
        kind: "hero-hold",
        v: 1,
        deviceId: "pad-2",
        heroId: "hero-b",
        action: "take",
      });
    },
  ],
  [
    "a piece check",
    (state) => passPieceCheck(send(state, { kind: "piece-check-start", v: 1, towerInPlay: false })),
  ],
  [
    "a volume pressed on an iPad",
    (state) => send(state, { kind: "volume-play", v: 1, deviceId: "pad-1", level: 1 }),
  ],
];

/** The presses a table has open, without the pause's, the check's or the toolbar's. */
const openPresses = (state: ShellState) =>
  offers(state)
    .map((o) => o.promptId)
    .filter((id) => !id.startsWith("menu-"))
    .sort();

describe.each(INTERRUPTIONS)("play resumes after %s", (_, interrupt) => {
  it.each<[string, () => ShellState]>([
    ["a Tomb room", () => visit(live(build()))],
    ["the Pit's pick", () => press(visit(live(build())), "--bold--left")],
    [
      "the Signet pick",
      () => {
        let state = press(press(visit(live(build())), "--bold--right"), "--bold--left");
        state = fight(press(nextBattle(state, 1), "--bold--left"));
        return state;
      },
    ],
    ["a building's menu", () => live(build())],
    ["a group's turn", () => press(live(build()), "leave--hero-a")],
  ])("with %s's presses offered again", (__, at) => {
    const before = at();
    const wanted = openPresses(before);
    expect(wanted.length).toBeGreaterThan(0);
    const after = interrupt(before);
    expect(after.screen).toBe("play");
    expect(openPresses(after)).toEqual(wanted);
  });
});

describe("C4/06 EV-18 and EV-21 Continue", () => {
  it.each([
    ["a retreat", false],
    ["a fall", true],
  ])("keeps an uncleared room and its foe's count after %s", (_, fall) => {
    const run = (save: boolean) => {
      const results = vi.spyOn(tombLoop, "resultUp");
      let state = press(
        visit(build(fall ? { hp: { "hero-a": 1, "hero-b": 1 } } : {})),
        "--bold--right",
      );
      state = nextBattle(state, 7, [false, false, false, false]);
      state = press(state, "--guard--ahead");
      if (save) state = saveAndRestore(state);
      state = fall ? fight(state) : retreat(state);
      if (save) state = saveAndRestore(state);
      const result = results.mock.results.map((r) => r.value);
      results.mockRestore();
      return { state, result };
    };
    const straight = run(false);
    const restored = run(true);
    expect(record(restored.state)).toEqual(record(straight.state));
    expect(record(restored.state).cleared).not.toContain(4);
    expect(record(restored.state).standing[4]?.wounds).toBeGreaterThan(0);
    // The Tomb's result, and what it left behind, are the uninterrupted run's.
    expect(straight.result.map((r) => r?.outcome)).toEqual([fall ? "failed" : "left"]);
    expect(restored.result).toEqual(straight.result);
    expect(quests(restored.state)).toEqual(quests(straight.state));
    expect(groupOf(restored.state)).toEqual(groupOf(straight.state));
    for (const id of ["hero-a", "hero-b"]) {
      expect(sheet(restored.state, id)).toEqual(sheet(straight.state, id));
    }
  });

  it("a trap paid before the save is not paid again", () => {
    const run = (save: boolean): ShellState => {
      let state = press(visit(build({ hp: { "hero-a": 4 } })), "--bold--left");
      state = press(state, "--victim--hero-a");
      return endWait(save ? saveAndRestore(state) : state);
    };
    const straight = run(false);
    const restored = run(true);
    expect(hp(restored, "hero-a")).toBe(1);
    expect(sheet(restored, "hero-a").corruptions).toBe(1);
    expect(offered(restored, "--bold--ahead")).toBe(true);
    expect(record(restored)).toEqual(record(straight));
    expect(tomb(restored)).toEqual(tomb(straight));
    expect(groupOf(restored)).toEqual(groupOf(straight));
    expect(quests(restored)).toEqual(quests(straight));
    for (const id of ["hero-a", "hero-b"]) {
      expect(sheet(restored, id)).toEqual(sheet(straight, id));
    }
    expect(openPresses(restored)).toEqual(openPresses(straight));
  });
});

describe("#1434: backtracking from a non-guardian dead end to the last fork", () => {
  it("does not offer Back at the entrance, a fork, a hallway, the threshold, or the Exit", () => {
    let state = visit();
    expect(offered(state, "--back")).toBe(false);
    // Room 3 is a fork (ahead -> 4, left -> 5 guardian, right -> exit).
    state = press(state, "--bold--right");
    expect(offered(state, "--back")).toBe(false);
    // Threshold at guardian's door: no Back.
    const threshold = press(state, "--bold--left");
    expect(tomb(threshold)?.step.kind).toBe("threshold");
    expect(offered(threshold, "--back")).toBe(false);
    // Exit: Leave only, no Back.
    const atExit = press(press(visit(), "--bold--right"), "--bold--right");
    expect(tomb(atExit)?.at).toBe("exit");
    expect(offered(atExit, "--back")).toBe(false);
    expect(offered(atExit, "--leave")).toBe(true);
  });

  it("backtracks from a dead end to the last fork (not the entrance) and keeps progress", () => {
    let state = visit();
    // 0 -> 3 (fork) -> listen left (guardian) -> 4 (battle) -> win -> 8 (battle dead end) -> win.
    state = press(state, "--bold--right");
    state = press(state, "--listen--left");
    state = fight(press(nextBattle(state, 1), "--bold--ahead"));
    expect(tomb(state)?.at).toBe(4);
    expect(offered(state, "--back")).toBe(false);
    state = fight(press(nextBattle(state, 1), "--bold--ahead"));
    expect(tomb(state)?.at).toBe(8);
    expect(offered(state, "--back")).toBe(true);
    expect(offered(state, "--leave")).toBe(true);

    // Backtrack returns to fork 3 (not entrance 0), keeping found/cleared/listened/guardian.
    const before = {
      found: [...record(state).found],
      cleared: [...record(state).cleared],
      listened: [...(tomb(state)?.listened ?? [])],
    };
    state = press(state, "--back");
    expect(tomb(state)?.at).toBe(3);
    expect(tomb(state)?.outcome).toBeNull();
    expect(record(state).found).toEqual(before.found);
    expect(record(state).cleared).toEqual(before.cleared);
    expect(tomb(state)?.listened).toEqual(before.listened);
    expect(offered(state, "--back")).toBe(false);
    // The listened guardian door still has Bold disabled.
    expect(offered(state, "--bold--left")).toBe(false);
    expect(offered(state, "--guard--left")).toBe(true);
    expect(parses(state).rooms.find((r) => r.current)?.number).toBe(2);
  });

  it("shows a dead-end discovery caption, sets its flag once, and keeps trap/battle math unchanged", () => {
    const custom = handTomb();
    custom.discoveries = {
      "6": { caption: "A cracked lantern lies beneath the dust.", flag: "tomb.dead-end-clue" },
    };
    let state = visit(build({ tomb: custom }));
    // 0 -> 1 (Pit trap, bold -> 4 HP loss) -> 6 (nothing dead end with discovery).
    state = press(state, "--bold--left");
    state = endWait(press(state, "--victim--hero-a"));
    expect(hp(state, "hero-a")).toBe(6);
    state = press(state, "--bold--ahead");
    expect(tomb(state)?.at).toBe(6);
    expect(parses(state).discovery).toBe("A cracked lantern lies beneath the dust.");
    expect(quests(state).flags).toContain("tomb.dead-end-clue");
    expect(offered(state, "--back")).toBe(true);
    expect(offered(state, "--leave")).toBe(true);
    expect(labels(state)).toContain("Back to the last fork");

    // Save/restore while at the dead end still offers Back and Leave.
    const restored = saveAndRestore(state);
    expect(offered(restored, "--back")).toBe(true);
    expect(offered(restored, "--leave")).toBe(true);

    // Backtrack returns to entrance 0 (only fork above 1 -> 6) and keeps the discovery flag.
    state = press(restored, "--back");
    expect(tomb(state)?.at).toBe(0);
    expect(parses(state).discovery).toBeNull();
    expect(quests(state).flags).toEqual(["tomb.dead-end-clue"]);
  });

  it("walks past an exhausted inner fork to an earlier fork with an open branch", () => {
    const custom: TombRecord = {
      layout: {
        rooms: [
          room(0, "nothing", { left: 1, right: 2 }),
          room(1, "nothing", { left: 3, right: 4 }),
          room(2, "guardian"),
          room(3, "nothing"),
          room(4, "nothing"),
        ],
        exit: { x: 3, y: 3 },
      },
      level: 1,
      found: [0],
      cleared: [0],
      standing: {},
      exitFound: false,
    };
    let state = visit(build({ tomb: custom }));
    // 0 -> 1 -> 3 (dead end): fork 1 still has unfound room 4, so Back goes to 1.
    state = press(press(state, "--bold--left"), "--bold--left");
    expect(tomb(state)?.at).toBe(3);
    state = press(state, "--back");
    expect(tomb(state)?.at).toBe(1);
    // 1 -> 4 (dead end): fork 1 now has both 3 and 4 cleared, so Back walks up to 0.
    state = press(state, "--bold--right");
    expect(tomb(state)?.at).toBe(4);
    state = press(state, "--back");
    expect(tomb(state)?.at).toBe(0);
    expect(offered(state, "--bold--right")).toBe(true);
  });
});
