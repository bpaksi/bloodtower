import { type BattleScene, type DeviceView, deviceViewPayloadSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreDeviceScreen } from "./CoreDeviceScreen.tsx";
import { HELP_LINES, helpScreenFor } from "./gearMenu.ts";
import {
  battleHelpFor,
  battleSceneFor,
  handsFit,
  isShortWide,
  liveList,
  previewPick,
  ROUND_COPY,
  showsRoundPicker,
} from "./RoundPicker.tsx";

/** C4/10: the round picker on the iPad, drawn from the structured scene and the host's offers. */

const hero = (id: string, over: Partial<BattleScene["heroes"][number]> = {}) => ({
  heroId: id,
  name: id.toUpperCase(),
  hp: { hp: 10, max: 10 },
  out: false,
  corruptions: 0,
  picked: false,
  pickLabel: null,
  canGuard: false,
  spells: [],
  cursed: null,
  marked: false,
  ...over,
});

const scene = (over: Record<string, unknown> = {}) => ({
  battleId: "g-day-1",
  groupId: "g",
  stage: "actions",
  round: 1,
  canRetreat: true,
  guard: null,
  foe: {
    id: "foe-level-1",
    name: "Road Raiders",
    level: 1,
    wounds: 7,
    start: 7,
    traits: ["Beast", "Melee"],
  },
  heroes: [hero("a"), hero("b"), hero("c"), hero("d")],
  waiting: [] as string[],
  choice: null,
  warn: [],
  pickFor: [],
  beat: null,
  horn: true,
  lastRound: null,
  end: null,
  ...over,
});

const offer = (promptId: string, label: string) => ({
  promptId,
  actionId: "battle",
  label,
  open: true,
});

const view = (
  held: string[],
  battle: ReturnType<typeof scene>,
  actions: ReturnType<typeof offer>[],
): DeviceView =>
  deviceViewPayloadSchema.parse({
    deviceId: "device-1",
    screen: "play",
    shows: "A battle",
    heroes: held.map((id) => ({ id, name: id.toUpperCase(), lines: [] })),
    actions,
    table: {
      chapter: "Proving Grounds",
      day: 1,
      health: "unavailable",
      purse: "unavailable",
      actingGroup: null,
      actingHeroId: null,
      movesLeft: null,
      moveRoll: null,
      modifier: "none",
      waitingFor: null,
      groups: [],
      battle,
    },
    gear: undefined,
  });

const html = (next: DeviceView) =>
  renderToStaticMarkup(
    createElement(CoreDeviceScreen, { live: true, view: next, onAct: () => undefined }),
  );

const choose = (round = 0) => [
  offer(`battle-choose--g--r${round}--fight`, "Fight"),
  offer(`battle-choose--g--r${round}--retreat`, "Retreat"),
];
const picks = (id: string, round = 1, extra: string[] = []) => [
  offer(`battle-act--${id}--r${round}--attack`, "Attack"),
  ...extra.map((name) =>
    offer(`battle-act--${id}--r${round}--${name}`, name === "guard" ? "Guard" : "Lightning"),
  ),
];

describe("C4/10 EV-01, EV-22 Fight or Retreat first", () => {
  it("offers Fight and Retreat and no action yet", () => {
    const markup = html(view(["a"], scene({ stage: "choice", round: 0 }), choose()));
    expect(markup).toContain("Fight or Retreat?");
    expect(markup).toMatch(/data-prompt-id="battle-choose--g--r0--fight"[^>]*>Fight</);
    expect(markup).toMatch(/data-prompt-id="battle-choose--g--r0--retreat"[^>]*>Retreat</);
    expect(markup).not.toContain(">Attack<");
  });
  it("with no Retreat offered, the choice shows only Fight (the action picks open at once)", () => {
    const markup = html(
      view(["a"], scene({ stage: "choice", canRetreat: false }), [
        choose()[0] as ReturnType<typeof offer>,
      ]),
    );
    expect(markup).not.toContain(">Retreat<");
  });
  it("no Pick for at Fight or Retreat, whatever the clock (EV-21)", () => {
    expect(html(view(["a"], scene({ stage: "choice" }), choose()))).not.toContain("data-pick-for");
  });
});

describe("#1190, #1401 each way says what it costs, beside its own press", () => {
  it("has no roster or strength list over the two presses", () => {
    const markup = html(view(["a"], scene({ stage: "choice", round: 0 }), choose()));
    expect(markup).not.toContain("data-fight-stakes");
    expect(markup).not.toContain("strength 7");
    expect(markup).toContain(ROUND_COPY.fightNote);
    expect(markup).toContain(ROUND_COPY.retreatNote);
    expect(markup).not.toContain("data-corruption-warning");
  });
  it("says nothing about a Retreat that is not offered", () => {
    const markup = html(
      view(["a"], scene({ stage: "choice", canRetreat: false }), choose().slice(0, 1)),
    );
    expect(markup).not.toContain(ROUND_COPY.retreatNote);
  });
  it("warns of a hero with two corruptions", () => {
    const markup = html(view(["a"], scene({ stage: "choice", warn: ["b"] }), choose()));
    expect(markup).toContain("B: two corruptions. A third ends the game.");
  });
});

describe("C4/10 EV-05 the group's first press decides", () => {
  it("after Retreat won, the other iPad's buttons are disabled and say so", () => {
    const markup = html(view(["b"], scene({ stage: "choice", choice: "retreat" }), []));
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Fight</);
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Retreat</);
    expect(markup).toContain("The group chose Retreat.");
  });
});

describe("C4/10 EV-05 the other iPad after the group's Retreat", () => {
  it("shows both buttons off and `The group chose Retreat.` once the retreat's result shows", () => {
    const retreating = scene({
      stage: "beat",
      choice: "retreat",
      beat: {
        kind: "retreat",
        round: 0,
        heroId: null,
        cut: null,
        hit: null,
        holdMs: 4000,
        lineId: null,
        waitsForPick: false,
      },
    });
    const markup = html(view(["a"], retreating, []));
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Fight</);
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Retreat</);
    expect(markup).toContain("The group chose Retreat.");
    expect(markup).toContain("See the Story board.");
  });
});

describe("C4/10 the actions (Q-C4-16, Q-C4-18)", () => {
  it("draws no action that can never apply to the hero (#1398)", () => {
    const markup = html(view(["a"], scene(), picks("a")));
    expect(markup).toMatch(/data-prompt-id="battle-act--a--r1--attack"/);
    for (const label of ["Cast a spell", "Spend an Advantage", "Drink a potion", "Guard"]) {
      expect(markup).not.toContain(label);
    }
  });
  it("tags a used spell as spent, with no Cast a spell once all are used", () => {
    const used = scene({
      heroes: [
        hero("a", { spells: [{ id: "lightning", label: "Lightning", used: true }] }),
        hero("b"),
      ],
    });
    const markup = html(view(["a"], used, picks("a")));
    expect(markup).toContain("Lightning spent");
    expect(markup).not.toContain("data-battle-cast");
  });
  it("shows no action as the recommended one", () => {
    const rich = scene({ heroes: [hero("a", { canGuard: true }), hero("b")] });
    const markup = html(view(["a"], rich, picks("a", 1, ["guard"])));
    expect(markup).not.toContain("bt-primary");
  });
  const holding = scene({
    heroes: [
      hero("a", { spendable: [{ id: "tomas-map", name: "Tomas's Map", wild: 5 }] }),
      hero("b"),
    ],
  });
  const mapOffer = offer("battle-act--a--r1--spend-tomas-map", "Spend Tomas's Map");

  it("C4/10 EV-27: a held spend card opens Spend an Advantage; the card waits in its list", () => {
    const markup = html(view(["a"], holding, [...picks("a"), mapOffer]));
    expect(markup).toMatch(/<button(?![^>]*disabled)[^>]*data-battle-advantage=""/);
    expect(markup).toContain("Spend an Advantage");
    expect(markup).not.toContain("Tomas");
  });

  it("C4/10 EV-27: shows the round total with the card's Wild to the spender's iPad only", () => {
    const spent = scene({
      heroes: [hero("a", { picked: true, pickLabel: "Tomas's Map" }), hero("b")],
      waiting: ["b"],
      spendTotal: { fight: 2, wild: 5, heroIds: ["a"] },
    });
    expect(html(view(["a"], spent, []))).toContain("2 + 5 Wild");
    expect(html(view(["b"], spent, picks("b")))).not.toContain("+ 5 Wild");
  });
  it("a hero with a guard virtue and a spell gets Guard and Cast a spell", () => {
    const rich = scene({
      heroes: [
        hero("a", {
          canGuard: true,
          spells: [{ id: "lightning", label: "Lightning", used: false }],
        }),
        hero("b"),
      ],
    });
    const markup = html(view(["a"], rich, picks("a", 1, ["guard", "spell-lightning"])));
    expect(markup).toMatch(/data-prompt-id="battle-act--a--r1--guard"/);
    expect(markup).toMatch(/data-battle-cast=""/);
    expect(markup).toContain(">Guard<");
    expect(markup).toContain("Cast a spell");
  });
  it("after picking, the iPad shows the summary and Change pick", () => {
    const picked = scene({
      heroes: [hero("a", { picked: true, pickLabel: "Attack" }), hero("b")],
      waiting: ["b"],
    });
    const markup = html(view(["a"], picked, [offer("battle-change--a--r1", "Change pick")]));
    expect(markup).toContain("A: Attack");
    expect(markup).toMatch(/data-prompt-id="battle-change--a--r1"[^>]*>Change pick</);
    expect(markup).not.toContain(">Attack<");
  });
  it("a sat-out hero's iPad shows the sitting-out line and no buttons (EV-03)", () => {
    const down = scene({ heroes: [hero("a", { out: true, hp: { hp: 0, max: 10 } }), hero("b")] });
    const markup = html(view(["a"], down, []));
    expect(markup).toContain("You are sitting out this battle. Watch the board.");
    expect(markup).not.toContain('data-hero-picker="a"');
  });
});

describe("C4/10 EV-13 to EV-17 Pick for (PT-20)", () => {
  const silent = scene({
    heroes: [
      hero("a", { picked: true, pickLabel: "Attack" }),
      hero("b", { picked: true, pickLabel: "Attack" }),
      hero("c"),
      hero("d", { out: true }),
    ],
    waiting: ["c"],
    pickFor: [
      { heroId: "c", name: "C", promptId: "battle-pickfor--c--r1", shownTo: ["a", "b", "d"] },
    ],
  });
  const pickFor = offer("battle-pickfor--c--r1", "Pick for C");
  it("shows on the other iPads, with the note, never on the silent hero's own", () => {
    for (const held of [["a"], ["b"]]) {
      const markup = html(view(held, silent, [pickFor]));
      expect(markup).toMatch(/data-pick-for="c"[^>]*>Pick for C</);
      expect(markup).toContain("Sets Guard, or a normal attack if they cannot Guard.");
    }
    expect(html(view(["c"], silent, []))).not.toContain("data-pick-for");
  });
  it("a sat-out hero's iPad shows the sitting-out line and the button (EV-13)", () => {
    const markup = html(view(["d"], silent, [pickFor]));
    expect(markup).toContain("You are sitting out this battle. Watch the board.");
    expect(markup).toMatch(/data-pick-for="c"/);
  });
  it("two silent seats give two buttons, each for its own hero (EV-16)", () => {
    const two = scene({
      heroes: [hero("a"), hero("b"), hero("c"), hero("d")],
      waiting: ["c", "d"],
      pickFor: [
        { heroId: "c", name: "C", promptId: "battle-pickfor--c--r1", shownTo: ["a", "b", "d"] },
        { heroId: "d", name: "D", promptId: "battle-pickfor--d--r1", shownTo: ["a", "b", "c"] },
      ],
    });
    const actions = [pickFor, offer("battle-pickfor--d--r1", "Pick for D")];
    expect(html(view(["a"], two, actions)).match(/data-pick-for=/g)).toHaveLength(2);
    const own = html(view(["c"], two, actions));
    expect(own.match(/data-pick-for=/g)).toHaveLength(1);
    expect(own).toContain('data-pick-for="d"');
  });
  it("keeps the toolbar and this screen's help (EV-17)", () => {
    const markup = html(view(["a"], silent, [pickFor]));
    expect(markup).toContain('aria-label="Help"');
    expect(markup).toContain('aria-label="Menu"');
  });
});

describe("C4/10 EV-23 the guard's question before a retreat", () => {
  const asking = scene({
    stage: "retreat-guard",
    round: 2,
    guard: "a",
    choice: "retreat",
    heroes: [hero("a", { canGuard: true }), hero("b")],
  });
  const cover = [
    offer("battle-cover--a--r2--yes", "Cover the retreat"),
    offer("battle-cover--a--r2--no", "No cover"),
  ];
  it("shows the guard's iPad one prompt with its two answers", () => {
    const markup = html(view(["a"], asking, cover));
    expect(markup).toContain("Does A cover the retreat?");
    expect(markup).toMatch(/data-prompt-id="battle-cover--a--r2--yes"/);
    expect(markup).toMatch(/data-prompt-id="battle-cover--a--r2--no"/);
  });
  it("shows every other iPad `See the Story board.`", () => {
    const markup = html(view(["b"], asking, cover));
    expect(markup).toContain("See the Story board.");
    expect(markup).not.toContain("battle-cover");
  });
});

describe("C5/08 EV-05, EV-07: The Warden's battle has its own help on every state", () => {
  const warden = {
    id: "warden",
    name: "The Warden",
    level: 5,
    wounds: 20,
    start: 20,
    traits: ["Melee", "Humanoid"],
    boss: { phase: 1, cardsLeft: 8, rendsLeft: 2, abilities: ["Crushing blow", "Ward"] },
  };
  const beatOf = (kind: string, extra: Record<string, unknown> = {}) => ({
    kind,
    round: 1,
    heroId: null,
    cut: null,
    hit: null,
    holdMs: 4000,
    lineId: null,
    waitsForPick: false,
    ...extra,
  });
  const states: [string, ReturnType<typeof scene>][] = [
    ["Fight or Retreat (he arrives)", scene({ foe: warden, stage: "choice", round: 0 })],
    ["picking", scene({ foe: warden, stage: "actions" })],
    [
      "a phase change",
      scene({
        foe: warden,
        stage: "beat",
        beat: beatOf("boss-phase", { phase: 2, show: "board" }),
      }),
    ],
    [
      "the round result",
      scene({ foe: warden, stage: "beat", beat: beatOf("round-won", { cut: 4 }) }),
    ],
    ["The Warden falls", scene({ foe: warden, stage: "beat", beat: beatOf("victory") })],
  ];
  it("names boss-screen at every state, and the line is Loremaster's exactly", () => {
    for (const [name, battle] of states) {
      const next = view(["a"], battle, picks("a"));
      const found = battleSceneFor(next);
      expect(found && battleHelpFor(next, found), name).toBe("boss-screen");
    }
    expect(HELP_LINES["boss-screen"]).toBe(
      "The Warden's last battle. Pick Fight or Retreat on your iPad, then your action.",
    );
  });
  it("heads Fight or Retreat and the picks with `The Warden` (Copy `ipad.warden`), not the round", () => {
    for (const [battle, offers] of [
      [states[0]?.[1], choose()],
      [states[1]?.[1], picks("a")],
    ] as const) {
      if (!battle) throw new Error("Missing state.");
      const markup = html(view(["a"], battle, [...offers]));
      expect(markup).toMatch(/data-fight-label=""[^>]*>The Warden</);
      expect(markup).not.toContain("data-round-label");
    }
    expect(html(view(["a"], scene(), picks("a")))).toMatch(/data-fight-label=""[^>]*>Round 1</);
  });
  it("an ordinary foe keeps the battle's own two sheets", () => {
    const picking = view(["a"], scene(), picks("a"));
    const found = battleSceneFor(picking);
    expect(found && battleHelpFor(picking, found)).toBe("round-picker");
  });
  it("the phase change and The Warden falls show no button, only `See the Story board.` and the tick", () => {
    for (const battle of [states[2]?.[1], states[4]?.[1]]) {
      if (!battle) throw new Error("Missing state.");
      const markup = html(view(["a"], battle, []));
      expect(markup).toContain("See the Story board.");
      expect(markup).toContain("Moves on by itself.");
      expect(markup).not.toMatch(/data-action-id="battle"/);
    }
  });
});

describe("C4/09 EV-09, C4/10 EV-08 help names this screen", () => {
  const beat = scene({
    stage: "beat",
    beat: {
      kind: "round-won",
      round: 1,
      heroId: "a",
      cut: 2,
      hit: null,
      holdMs: 4000,
      lineId: null,
      waitsForPick: false,
    },
  });
  it("a state with a choice to make shows round-picker help; a result beat shows battle-board's", () => {
    const picking = view(["a"], scene(), picks("a"));
    const board = battleSceneFor(picking);
    expect(board && showsRoundPicker(picking, board)).toBe(true);
    const resting = view(["a"], beat, []);
    const resultScene = battleSceneFor(resting);
    expect(resultScene && showsRoundPicker(resting, resultScene)).toBe(false);
    expect(html(resting)).toContain("See the Story board.");
  });
  it("the help ids pick the Loremaster lines exactly", () => {
    expect(helpScreenFor({ screen: "play" }, false, "round-picker")).toBe("round-picker");
    expect(helpScreenFor({ screen: "play" }, false, "battle-board")).toBe("battle-board");
    expect(HELP_LINES["round-picker"]).toBe(
      "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked.",
    );
    expect(HELP_LINES["battle-board"]).toBe(
      "Pick Fight or Retreat on your iPad, then Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard.",
    );
  });
});

describe("#1401 ruling 6a: the hands on one iPad", () => {
  const hands = (markup: string) => markup.match(/data-hero-picker=/g)?.length ?? 0;
  const all = ["a", "b", "c", "d"].flatMap((id) => picks(id));
  it("one hero has one page, with its own title", () => {
    const markup = html(view(["a"], scene(), picks("a")));
    expect(hands(markup)).toBe(1);
    expect(markup).not.toContain("data-hands");
    expect(markup).toContain('data-fight-title=""');
  });
  it.each([[["a", "b"]], [["a", "b", "c", "d"]]])("%j are all asked at once", (held) => {
    const markup = html(view(held, scene(), all));
    expect(markup).toContain("data-hands");
    expect(hands(markup)).toBe(held.length);
    expect(markup.match(/--attack"/g)).toHaveLength(held.length);
  });
  it("a picked hero keeps their hand, with Change pick", () => {
    const next = scene({
      heroes: [hero("a", { picked: true, pickLabel: "Attack" }), hero("b")],
      waiting: ["b"],
    });
    const markup = html(
      view(["a", "b"], next, [...picks("b"), offer("battle-change--a--r1", "Change pick")]),
    );
    expect(markup).toContain("data-hands");
    expect(markup).toContain("A: Attack");
    expect(markup).toMatch(/data-prompt-id="battle-change--a--r1"/);
    expect(markup).toMatch(/data-prompt-id="battle-act--b--r1--attack"/);
  });
  it("holds the hands only on a screen with room for what they hold", () => {
    const upright = { width: 768, height: 1024 };
    const sideways = { width: 1180, height: 820 };
    const short = scene().heroes as unknown as BattleScene["heroes"];
    const full = ["a", "b", "c", "d"].map((id) =>
      hero(id, { canGuard: true, spells: [{ id: "lightning", label: "Lightning", used: false }] }),
    ) as unknown as BattleScene["heroes"];
    expect(handsFit(short, upright)).toBe(true);
    expect(handsFit(short, sideways)).toBe(true);
    expect(handsFit(full, upright)).toBe(true);
    expect(handsFit(full, sideways)).toBe(false);
    expect(handsFit(full.slice(0, 2), sideways)).toBe(true);
    expect(handsFit(short, { width: 768, height: 700 })).toBe(false);
    expect(handsFit(short.slice(0, 2), { width: 390, height: 844 })).toBe(false);
    expect(handsFit(short.slice(0, 1), upright)).toBe(false);
  });
});

describe("#1467 an iPad on its side asks one hero two buttons to a row", () => {
  it("is only the wide and short screen", () => {
    expect(isShortWide({ width: 1024, height: 768 })).toBe(true);
    expect(isShortWide({ width: 1194, height: 834 })).toBe(true);
    // Upright, and Split View: the column fits.
    expect(isShortWide({ width: 768, height: 1024 })).toBe(false);
    expect(isShortWide({ width: 690, height: 1024 })).toBe(false);
    expect(isShortWide({ width: 1366, height: 1024 })).toBe(false);
    // Too narrow for two buttons to a row.
    expect(isShortWide({ width: 690, height: 600 })).toBe(false);
  });
});

describe("#1401 the local preview under each action", () => {
  const tuning = {
    oddsTuning: {
      minPercent: 10,
      maxPercent: 90,
      heroesDivisor: 1,
      grimMax: 0.42,
      evenMax: 0.64,
    },
    spellCuts: { magic_missile: 2, lightning: 4, fireball: 4 },
  };
  const bolt = { id: "lightning" as const, label: "Lightning", used: false };
  const dart = { id: "magic_missile" as const, label: "Magic Missile", used: false };
  const two = (foe: Record<string, unknown> = {}, over: Record<string, unknown>[] = []) =>
    scene({
      ...tuning,
      foe: { id: "f", name: "F", level: 1, wounds: 7, start: 7, traits: [], ...foe },
      heroes: [
        hero("a", { fight: 3, canGuard: true, spells: [bolt], ...over[0] }),
        hero("b", { fight: 1, spells: [dart], ...over[1] }),
      ],
    }) as unknown as BattleScene;

  it("reads the odds each press would give, unpicked heroes attacking", () => {
    // Against level 1 and two heroes: 4 strength is Good, 1 is Grim.
    expect(previewPick(two(), "a", { kind: "attack" }).odds).toBe("Good");
    expect(previewPick(two(), "a", { kind: "guard" }).odds).toBe("Grim");
    expect(previewPick(two(), "a", { kind: "spend", wild: 5 }).odds).toBe("Good");
  });
  it("leaves odds unsaid when a number is missing", () => {
    expect(previewPick(two({}, [{ fight: undefined }]), "b", { kind: "attack" }).odds).toBeNull();
  });
  it("calls a killing spell the Finisher, with the casts already committed", () => {
    const committed = two({ wounds: 6 }, [
      {},
      { picked: true, pickKind: "spell", pickLabel: "Magic Missile" },
    ]);
    expect(previewPick(committed, "a", { kind: "spell", spell: "lightning" }).finisher).toBe(true);
    expect(
      previewPick(two({ wounds: 6 }), "a", { kind: "spell", spell: "lightning" }).finisher,
    ).toBe(false);
  });
  it("does not call other presses the Finisher once the casts have it", () => {
    const lethal = two({ wounds: 4 }, [
      { picked: true, pickKind: "spell", pickLabel: "Lightning" },
    ]);
    for (const candidate of [{ kind: "attack" }, { kind: "guard" }] as const) {
      expect(previewPick(lethal, "b", candidate)).toMatchObject({
        finisher: false,
        settled: true,
        odds: null,
      });
    }
  });
  it("shuts a list once its hero has picked or its round has gone", () => {
    const list = { kind: "cast", heroId: "a", battleId: "g-day-1", round: 1 } as const;
    expect(liveList(list, two())).toBe(list);
    expect(liveList(list, two({}, [{ picked: true }]))).toBeNull();
    expect(liveList({ ...list, round: 0 }, two())).toBeNull();
    expect(liveList({ ...list, battleId: "g-day-2" }, two())).toBeNull();
    expect(liveList({ ...list, kind: "spend" }, { ...two(), stage: "beat" })).toBeNull();
  });
  it("warns that the Ward stops the weakest spell, once, and halves for a Colossus", () => {
    const cast = { kind: "spell", spell: "lightning" } as const;
    expect(previewPick(two({ ward: true, wounds: 4 }), "a", cast)).toMatchObject({
      ward: true,
      finisher: false,
    });
    expect(previewPick(two({ ward: true, wardUsed: true, wounds: 4 }), "a", cast)).toMatchObject({
      ward: false,
      finisher: true,
    });
    expect(previewPick(two({ colossus: true, wounds: 4 }), "a", cast).finisher).toBe(false);
  });
  it("draws the preview on the buttons", () => {
    const next = two({ ward: true }) as unknown as ReturnType<typeof scene>;
    const markup = html(view(["a"], next, picks("a", 1, ["guard", "spell-lightning"])));
    expect(markup).toContain("+3 fight · Good odds");
    expect(markup).toContain("Take the hit · Grim odds");
    expect(markup).toContain("Ward stops it");
  });
  it("says how many Advantages count for a Cursed hero, and marks two corruptions", () => {
    const next = scene({
      heroes: [
        hero("a", {
          marked: true,
          cursed: { total: 6, limit: 4, counted: [], dimmed: [] },
        }),
        hero("b"),
      ],
    });
    const markup = html(view(["a"], next, picks("a")));
    expect(markup).toContain("Cursed: 4 of 6 count");
    expect(markup).toContain("A: two corruptions. A third ends the game.");
  });
});

describe("Strike (#1402, DEC-331, DEC-560)", () => {
  const prompt = "battle-strike--g--r1";
  const waiting = (shownTo: string[]) =>
    scene({
      stage: "strike",
      heroes: [
        hero("a", { picked: true, pickLabel: "Attack" }),
        hero("b", { picked: true, pickLabel: "Guard", canGuard: true }),
      ],
      strike: { promptId: prompt, shownTo },
    });
  const render = (held: string[], shownTo: string[]) =>
    renderToStaticMarkup(
      createElement(CoreDeviceScreen, {
        view: view(held, waiting(shownTo), [offer(prompt, "Strike")]),
        live: true,
        onAct: () => {},
      }),
    );

  it("is drawn on the iPad it is shown to, with that iPad's picks", () => {
    const html = render(["b"], ["b"]);
    expect(html).toContain('data-strike=""');
    expect(html).toContain("B: Guard");
    expect(html).not.toContain("battle-change");
  });

  it("is not drawn on another hero's iPad, which keeps its own pick up", () => {
    const html = render(["a"], ["b"]);
    expect(html).not.toContain('data-strike=""');
    expect(html).toContain("A: Attack");
    expect(html).toContain(ROUND_COPY.seeBoard);
  });

  it("keeps the sitting-out line on an iPad whose hero has fallen", () => {
    const html = renderToStaticMarkup(
      createElement(CoreDeviceScreen, {
        view: view(
          ["b"],
          scene({
            stage: "strike",
            heroes: [hero("a", { picked: true, pickLabel: "Attack" }), hero("b", { out: true })],
            strike: { promptId: prompt, shownTo: ["a"] },
          }),
          [],
        ),
        live: true,
        onAct: () => {},
      }),
    );
    expect(html).toContain(ROUND_COPY.sittingOut);
    expect(html).not.toContain('data-strike=""');
    expect(html).not.toContain("data-pick-summary");
  });
});
