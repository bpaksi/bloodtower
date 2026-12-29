import { describe, expect, it } from "vitest";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import {
  again,
  atQuest,
  commandsOf,
  endWait,
  enter,
  giveAdvantage,
  localOf,
  offered,
  playOf,
  press,
  questsOf,
  reload,
  setHp,
  sheetOf,
  type Table,
  viewOf,
} from "../quest/dungeonTestKit.ts";
import { type DungeonDef, ensureQuests, questsFromPack } from "../quest/store.ts";
import type { ShrineLocal } from "./loop.ts";
import { type ShrineConfig, shrineRecordOf } from "./record.ts";

type Altar = ShrineConfig["altars"][number];
const altar = (
  id: string,
  offering: Altar["offering"],
  blessing: Altar["blessing"] = { kind: "gold", amount: 1 },
  extra: Partial<Altar> = {},
): Altar => ({ id, name: id, offering, blessing, flag: `${id}-lit`, ...extra });

const ALTARS: Altar[] = [
  altar("gold", { kind: "gold", amount: 3 }),
  altar(
    "blood",
    { kind: "hp", amount: 5 },
    { kind: "heal-full" },
    {
      rival: "oath",
      hidden: "The oath goes cold.",
    },
  ),
  altar("oath", { kind: "oath", flag: "sworn" }, { kind: "gold", amount: 10 }),
];
const TRIALS: Altar[] = [
  altar("beggar", { kind: "item", item: "oath-blade" }),
  altar("serpent", { kind: "corruption" }, { kind: "item", item: "tomas-map" }),
  altar("judge", { kind: "oath", flag: "judged" }),
];

const shrine = (altars = ALTARS, item: string | null = null, flames = 2): DungeonDef => ({
  id: "fane",
  chapter: 2,
  item,
  type: "shrine",
  config: { type: "shrine", flames, altars },
});

// A press names an altar by its place in its list.
const AT = { gold: "0", blood: "1", oath: "2", beggar: "0", serpent: "1", judge: "2" } as const;
const local = (table: Table) => localOf<ShrineLocal>(table, "shrine");
const record = (table: Table) => shrineRecordOf(playOf(table), "fane")!;
const scene = (table: Table) => viewOf(table)?.shrine ?? null;
const light = (table: Table, id: keyof typeof AT): Table =>
  press(press(table, `--altar--${AT[id]}`), "--offer");

describe("shrine offerings", () => {
  it("takes gold on Offer only, and Back costs nothing", () => {
    let table = press(enter(atQuest(shrine())), "--altar--0");
    table = press(table, "--back");
    expect(sheetOf(table).gold).toBe(20);
    table = light(table, "gold");
    expect(sheetOf(table).gold).toBe(18);
    expect(record(table).lit).toEqual(["gold"]);
    expect(questsOf(table).flags).toContain("gold-lit");
    expect(scene(table)?.view).toBe("flame");
  });

  it("never takes a hero below 1 hit point, and heals to full", () => {
    const table = light(enter(atQuest(shrine(), { set: (play) => setHp(play, 3) })), "blood");
    expect(sheetOf(table).hp?.hp).toBe(10);
    const plain = altar("blood", { kind: "hp", amount: 5 });
    // "blood" is first in this list, the place "gold" has in ALTARS.
    const low = light(
      enter(atQuest(shrine([plain, ...TRIALS.slice(1)]), { set: (play) => setHp(play, 3) })),
      "gold",
    );
    expect(sheetOf(low).hp?.hp).toBe(1);
  });

  it("records a binding oath and closes the rival for good", () => {
    const def = shrine();
    let table = endWait(light(enter(atQuest(def)), "oath"));
    expect(questsOf(table).flags).toEqual(expect.arrayContaining(["sworn", "oath-lit"]));
    expect(record(table).closed).toEqual(["blood"]);
    expect(offered(table, "--altar--1")).toBeUndefined();
    table = press(table, "--leave");
    expect(local(table)).toBeUndefined();
    const back = enter(again(table, def));
    expect(scene(back)?.altars.map((row) => row.state)).toEqual(["unlit", "closed", "lit"]);
  });

  it("is done at the limit, and then gives the quest's item", () => {
    let table = endWait(light(enter(atQuest(shrine(ALTARS, "signet"))), "gold"));
    table = endWait(light(table, "oath"));
    table = press(reload(table), "--pick--hero-a");
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).done).toContain("fane");
    expect(questsOf(table).items["hero-a"]).toContain("signet");
  });

  it("gives up a story item, and greys the offering nobody carries", () => {
    const bare = enter(atQuest(shrine(TRIALS)));
    expect(scene(bare)?.altars[0]?.blocked).toBe("item");
    expect(offered(bare, "--altar--0")).toBeUndefined();
    let table = enter(
      atQuest(shrine(TRIALS), {
        set: (play) => {
          ensureQuests(play).items["hero-a"] = ["oath-blade"];
        },
      }),
    );
    table = light(table, "beggar");
    expect(questsOf(table).items["hero-a"]).toEqual([]);
  });

  it("asks who takes the corruption and who carries the gift before anything is paid", () => {
    let table = light(enter(atQuest(shrine(TRIALS))), "serpent");
    expect(local(table)?.step.kind).toBe("corrupt");
    table = press(table, "--corrupt--hero-a");
    expect(sheetOf(table).corruptions).toBe(0);
    table = press(reload(table), "--holder--hero-a");
    expect(sheetOf(table).corruptions).toBe(1);
    expect(questsOf(table).items["hero-a"]).toContain("tomas-map");
    expect(record(table).lit).toEqual(["serpent"]);
  });

  it("greys a corruption that would lose the game", () => {
    const marked = (play: Parameters<typeof ensureQuests>[0]) => {
      const sheet = heroSheet(ensureClock(play), "hero-a");
      setHeroSheet(play, "hero-a", { ...sheet, corruptions: 2 });
    };
    const table = enter(atQuest(shrine(TRIALS), { set: marked }));
    expect(scene(table)?.altars[1]?.blocked).toBe("corruption");
    expect(offered(table, "--altar--1")).toBeUndefined();
  });

  it("shows what is hidden only to an Advantage", () => {
    expect(scene(enter(atQuest(shrine())))?.altars[1]?.hidden).toBeNull();
    const magic = enter(atQuest(shrine(), { set: giveAdvantage }));
    expect(scene(magic)?.altars[1]?.hidden).toBe("The oath goes cold.");
  });

  it("sounds on entry and lights softly with a Tower, and sends nothing without", () => {
    const table = enter(atQuest(shrine(), { tower: true }));
    expect(commandsOf(table)).toMatchObject([
      { capabilityId: "sound.play-stateful", params: { soundIndex: 63 } },
    ]);
    expect(commandsOf(light(table, "gold"))).toEqual([
      { capabilityId: "lighting.sequence", params: { sequence: "slowFlareThenFade" } },
    ]);
    const without = enter(atQuest(shrine()));
    expect(commandsOf(without)).toEqual([]);
    expect(commandsOf(light(without, "gold"))).toEqual([]);
  });
});

describe("shrine prize from a pack", () => {
  const load = (items: string[]) =>
    questsFromPack({
      chapters: [
        {
          index: 1,
          quests: [
            {
              id: "fane",
              quest_type: "shrine",
              dungeon: { type: "shrine", flames: 1, altars: TRIALS },
            },
          ],
        },
      ],
      items: items.map((id) => ({ id, from: { quest: "fane" } })),
    }).dungeonDefs[0]?.item;

  it("never makes a blessing's item the prize", () => {
    expect(load(["tomas-map"])).toBeNull();
    expect(load(["tomas-map", "signet"])).toBe("signet");
  });
});
