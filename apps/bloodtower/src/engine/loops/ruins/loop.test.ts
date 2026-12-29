import { describe, expect, it } from "vitest";
import type { PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import {
  again,
  atQuest,
  commandsOf,
  drumResult,
  endWait,
  enter,
  giveAdvantage,
  localOf,
  offered,
  press,
  questsOf,
  reload,
  send,
  setHp,
  sheetOf,
  type Table,
  viewOf,
} from "../quest/dungeonTestKit.ts";
import { type DungeonDef, ensureQuests, questsFromPack } from "../quest/store.ts";
import type { RuinsLocal } from "./loop.ts";
import { type RuinsConfig, ruinsRecordOf } from "./record.ts";

const DIALS: RuinsConfig["puzzle"] = {
  kind: "dials",
  dials: [
    { symbols: ["sun", "moon"], answer: "moon" },
    { symbols: ["oak", "ash"], answer: "ash" },
    { symbols: ["wolf", "stag"], answer: "stag" },
  ],
  clues: [
    { text: "Moon.", dial: 0, allows: ["moon"] },
    { text: "Ash.", dial: 1, allows: ["ash"] },
    { text: "Stag.", dial: 2, allows: ["stag"] },
  ],
  extra_clue: { text: "Scratches: moon.", dial: 0, allows: ["moon"] },
};
const NAMES: RuinsConfig["puzzle"] = {
  kind: "deduction",
  candidates: [
    { id: "aldric", name: "Aldric" },
    { id: "brenna", name: "Brenna" },
    { id: "corvin", name: "Corvin" },
  ],
  answer: "corvin",
  clues: [
    { text: "Not Aldric.", rules_out: ["aldric"] },
    { text: "Not Brenna.", rules_out: ["brenna"] },
  ],
};

const POINTS = ["statue", "altar", "well", "arch"].map((id) => ({ id, name: id }));

const ruins = (
  puzzle: RuinsConfig["puzzle"] = DIALS,
  extra: Partial<RuinsConfig> = {},
  item: string | null = null,
): DungeonDef => ({
  id: "ruin",
  chapter: 2,
  item,
  type: "ruins",
  config: { type: "ruins", points: POINTS, puzzle, ...extra },
});

const local = (table: Table) => localOf<RuinsLocal>(table, "ruins");
const record = (table: Table) => ruinsRecordOf(table.state.play!, "ruin")!;
const scene = (table: Table) => viewOf(table)?.ruins ?? null;
const pointsHolding = (table: Table, kind: "clue" | "hazard") =>
  Object.entries(record(table).contents)
    .filter(([, content]) => content.kind === kind)
    .map(([id]) => id);

const markFailed = (play: PlayState) => {
  ensureQuests(play).dungeonEffects = {
    ruin: { failed: [{ kind: "set-flag", flag: "ruin-failed" }] },
  };
};

const spot = (id: string) => POINTS.findIndex((point) => point.id === id);

const answer = (table: Table, picks: string[]): Table => {
  let now = press(table, "--try");
  for (const pick of picks) now = press(now, pick);
  return press(now, "--submit");
};
const RIGHT = ["--dial--0_1", "--dial--1_1", "--dial--2_1"];
const WRONG = ["--dial--0_0", "--dial--1_1", "--dial--2_1"];

describe("ruins: searching", () => {
  it("places the clues by seed and keeps what was found across visits", () => {
    const def = ruins();
    let table = enter(atQuest(def));
    expect(pointsHolding(table, "clue")).toHaveLength(3);
    expect(pointsHolding(table, "hazard")).toHaveLength(1);
    const [first] = pointsHolding(table, "clue");
    table = press(table, `--search--${spot(first!)}`);
    expect(scene(table)?.evidence).toHaveLength(1);
    expect(offered(table, `--search--${spot(first!)}`)).toBeUndefined();
    table = press(table, "--leave");
    expect(local(table)).toBeUndefined();
    const back = enter(again(table, def));
    expect(scene(back)?.evidence).toHaveLength(1);
    expect(record(back).contents).toEqual(record(table).contents);
  });

  it("takes the trap's loss and counts the point once it is paid", () => {
    let table = enter(atQuest(ruins()));
    const [hazard] = pointsHolding(table, "hazard");
    table = press(table, `--search--${spot(hazard!)}`);
    if (local(table)?.step.kind === "victim") {
      expect(record(table).searched).toEqual([]);
      table = press(reload(table), "--victim--hero-a");
    }
    expect(record(table).searched).toEqual([hazard]);
    expect(sheetOf(table).hp?.hp).toBeLessThan(8);
    expect(scene(table)?.view).toBe("trap");
    table = endWait(table);
    expect(scene(table)?.view).toBe("ruins");
  });

  it("offers only Leave while a hero's hit points are unknown", () => {
    const set = (play: PlayState) => {
      const clock = ensureClock(play);
      const { hp: _unknown, ...sheet } = heroSheet(clock, "hero-a");
      setHeroSheet(play, "hero-a", sheet);
    };
    const table = enter(atQuest(ruins(), { set }));
    expect(scene(table)?.points.map((point) => point.promptId)).toEqual([null, null, null, null]);
    expect(scene(table)?.try).toBeNull();
    expect(scene(table)?.hpUnknown).toBe(true);
    expect(offered(table, "--leave")).toBeDefined();
  });

  it("leaves a bought hint off the board once the clues say it", () => {
    let table = enter(atQuest(ruins(NAMES)));
    table = press(table, "--hint");
    expect(scene(table)?.evidence.map((fact) => fact.source)).toEqual(["hint"]);
    for (const id of pointsHolding(table, "clue")) table = press(table, `--search--${spot(id)}`);
    expect(scene(table)?.evidence.map((fact) => fact.source)).toEqual(["clue", "clue"]);
    expect(record(table).facts).toHaveLength(1);
  });

  it("refuses a stale press", () => {
    let table = enter(atQuest(ruins()));
    const old = offered(table, "--try")!;
    table = press(table, "--try");
    table = send(table, old.promptId, old.actionId);
    expect(local(table)?.step.kind).toBe("answer");
    expect(sheetOf(table).hp?.hp).toBe(8);
  });
});

describe("ruins: answering", () => {
  it("is done on the right dials", () => {
    let table = answer(enter(atQuest(ruins())), RIGHT);
    expect(scene(table)?.view).toBe("open");
    table = endWait(table);
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).done).toContain("ruin");
  });

  it("is done on the right name", () => {
    const table = endWait(answer(enter(atQuest(ruins(NAMES))), ["--name--2"]));
    expect(questsOf(table).done).toContain("ruin");
  });

  it("gives the quest's item to the picked hero", () => {
    let table = endWait(answer(enter(atQuest(ruins(DIALS, {}, "signet"))), RIGHT));
    table = press(table, "--pick--hero-a");
    expect(questsOf(table).items["hero-a"]).toContain("signet");
  });

  it("charges a wrong answer 2 hit points and a try", () => {
    let table = answer(enter(atQuest(ruins())), WRONG);
    expect(sheetOf(table).hp?.hp).toBe(6);
    expect(record(table).tries).toBe(2);
    table = endWait(reload(table));
    expect(local(table)?.step.kind).toBe("ruins");
  });

  it("ends the visit on the third, with a corruption and fresh tries", () => {
    let table = enter(atQuest(ruins()));
    for (let at = 0; at < 2; at += 1) table = endWait(answer(table, WRONG));
    table = endWait(answer(table, WRONG));
    expect(local(table)?.step.kind).toBe("corrupt");
    table = press(reload(table), "--corrupt--hero-a");
    expect(sheetOf(table).corruptions).toBe(1);
    expect(local(table)).toBeUndefined();
    expect(record(table).tries).toBe(3);
    expect(questsOf(table).done).not.toContain("ruin");
  });

  it("is failed when a wrong answer fells everyone", () => {
    const set = (play: PlayState) => {
      markFailed(play);
      setHp(play, 2);
    };
    let table = answer(enter(atQuest(ruins(), { set })), WRONG);
    expect(sheetOf(table).hp?.hp).toBe(1);
    expect(sheetOf(table).corruptions).toBe(1);
    table = endWait(table);
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).flags).toContain("ruin-failed");
  });

  it("keeps 'everyone fell' through a Continue at the third answer's pick", () => {
    let table = enter(atQuest(ruins(), { set: markFailed }));
    for (let at = 0; at < 2; at += 1) table = endWait(answer(table, WRONG));
    setHp(table.state.play!, 1);
    table = reload(endWait(answer(table, WRONG)));
    expect(local(table)?.step).toEqual({ kind: "corrupt", allFell: true });
    expect(scene(table)?.tries).toBe(0);
    table = press(table, "--corrupt--hero-a");
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).flags).toContain("ruin-failed");
  });
});

describe("ruins: hints and Stealth", () => {
  it("buys facts until the answer is fully known, and never fells", () => {
    let table = enter(atQuest(ruins(), { set: (play) => setHp(play, 3) }));
    for (let at = 0; at < 3; at += 1) table = press(table, "--hint");
    expect(sheetOf(table).hp?.hp).toBe(1);
    expect(scene(table)?.evidence.map((fact) => fact.source)).toEqual(["hint", "hint", "hint"]);
    expect(offered(table, "--hint")).toBeUndefined();
  });

  it("rules out wrong names one at a time", () => {
    let table = enter(atQuest(ruins(NAMES)));
    table = press(press(table, "--hint"), "--hint");
    expect(scene(table)?.evidence.map((fact) => fact.text)).toEqual([
      "It is not Aldric.",
      "It is not Brenna.",
    ]);
    expect(offered(table, "--hint")).toBeUndefined();
  });

  it("pins the story's extra clue once for an Advantage, spending nothing", () => {
    const def = ruins();
    const stealthy = { set: giveAdvantage };
    const table = enter(atQuest(def, stealthy));
    expect(scene(table)?.evidence).toEqual([{ source: "extra", text: "Scratches: moon." }]);
    expect(sheetOf(table).hp?.hp).toBe(8);
    const back = enter(again(press(table, "--leave"), def, stealthy));
    expect(scene(back)?.evidence).toHaveLength(1);
  });
});

describe("ruins: the Tower", () => {
  const DRUM = { drum: { top: "east" as const, bottom: "south" as const } };
  const solve = (tower: boolean) =>
    endWait(answer(enter(atQuest(ruins(DIALS, DRUM), { tower })), RIGHT));

  it("sounds on entry only with a Tower", () => {
    expect(commandsOf(enter(atQuest(ruins(), { tower: true })))).toMatchObject([
      { capabilityId: "sound.play-stateful", params: { soundIndex: 62 } },
    ]);
    expect(commandsOf(enter(atQuest(ruins())))).toEqual([]);
  });

  it("turns nothing by itself, and skips the vault without a Tower", () => {
    expect(local(solve(false))).toBeUndefined();
    const table = solve(true);
    expect(local(table)?.step.kind).toBe("wake");
    expect(commandsOf(table)).toEqual([]);
    expect(local(press(table, "--skip"))).toBeUndefined();
  });

  it("turns on the press, turns back on the next, and is done once every drum is home", () => {
    let table = press(solve(true), "--wake");
    expect(commandsOf(table)).toEqual([
      { capabilityId: "mechanics.rotate-drum", params: { drumIndex: 0, position: 1 } },
      { capabilityId: "mechanics.rotate-drum", params: { drumIndex: 2, position: 2 } },
    ]);
    expect(offered(table, "--turnback")).toBeUndefined();
    table = drumResult(drumResult(table, 0, 1, true), 2, 2, true);
    expect(commandsOf(table)).toEqual([]);
    table = press(table, "--turnback");
    expect(commandsOf(table).map((command) => command.params)).toEqual([
      { drumIndex: 0, position: 0 },
      { drumIndex: 2, position: 0 },
    ]);
    table = drumResult(table, 0, 0, true);
    expect(local(table)).toBeDefined();
    table = drumResult(table, 2, 0, true);
    expect(local(table)).toBeUndefined();
    expect(table.state.drums).toEqual({ top: 0, middle: 0, bottom: 0 });
  });

  it("waits on a drum that did not come back, and sends it again only on a press", () => {
    let table = press(solve(true), "--wake");
    table = drumResult(drumResult(table, 0, 1, true), 2, 2, false);
    table = press(table, "--turnback");
    table = drumResult(drumResult(table, 0, 0, true), 2, 0, false);
    expect(commandsOf(table)).toEqual([]);
    expect(offered(table, "--goon")).toBeDefined();
    table = press(table, "--turnback");
    expect(commandsOf(table).map((command) => command.params)).toEqual([
      { drumIndex: 2, position: 0 },
    ]);
    table = drumResult(table, 2, 0, true);
    expect(local(table)).toBeUndefined();
  });

  it("lets the table go on when the Tower is gone, sending nothing", () => {
    let table = press(solve(true), "--wake");
    table.state.towerWithout = true;
    table = drumResult(table, 0, 1, false);
    table = press(table, "--goon");
    expect(commandsOf(table)).toEqual([]);
    expect(local(table)).toBeUndefined();
  });

  it("counts a turn still pending at a Continue as not done", () => {
    const table = reload(press(solve(true), "--wake"));
    const step = local(table)?.step;
    expect(step?.kind === "woken" && step.drums.map((drum) => drum.state)).toEqual([
      "failed",
      "failed",
    ]);
    expect(commandsOf(table)).toEqual([]);
    expect(offered(table, "--turnback")).toBeDefined();
  });
});

describe("ruins from a pack", () => {
  it("plays a ruins quest with no dungeon block as its plain scene", () => {
    const loaded = questsFromPack({
      chapters: [{ index: 1, quests: [{ id: "old", quest_type: "ruins", scene: "old" }] }],
      scenes: [{ id: "old", options: [{ id: "go", label: "Go", effects: [] }] }],
    });
    expect(loaded.dungeonDefs).toEqual([]);
    expect(loaded.defs.map((def) => def.id)).toEqual(["old"]);
  });
});
