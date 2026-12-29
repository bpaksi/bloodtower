import { describe, expect, it } from "vitest";
import * as battlePlay from "../../engine/loops/battle/play.ts";
import { type BattleLocal, battleSceneOf } from "../../engine/loops/battle/play.ts";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import { ensureClock, heroSheet } from "../../engine/loops/day/clock.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { activeOutcome, isOnOutcome, openOutcomeWait } from "../../engine/loops/game/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { enterWithoutEvents } from "../../engine/loops/session/enterKit.ts";
import { bindShellState, clearShellState } from "../../engine/loops/session/shellRef.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { project } from "../../engine/views/project.ts";
import { OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";

/**
 * C5 / 02 EV-09 (moved from C4 / 04): the Ward and the boss deck end to end through the session step
 * shell, on the real packs. Every change after the start is a press or an ended wait.
 */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);

type Event = Parameters<typeof stepShell>[1];

/** Every tower command the steps asked for, so the show a test plays can be read after (C5/08). */
const towerSent: { capabilityId: string; params: Record<string, unknown> }[] = [];
/** The beats and the Tower cues with their beats, in the order the steps made them (#1325). */
const moments: { made: string[]; cues: string[][] }[] = [];
/** The phase each of his beats is made in, for a pack that binds a timeline to it (#1412). */
const phasesMade: string[] = [];

const step = (state: ShellState, ...events: Event[]) => {
  let cursor = state;
  for (const event of events) {
    const stepped = stepShell(cursor, event);
    moments.push({
      made: stepped.effects.flatMap((effect) => (effect.kind === "beat" ? [effect.beat] : [])),
      cues: stepped.effects.flatMap((effect) =>
        effect.kind === "tower-command" && effect.beats ? [effect.beats] : [],
      ),
    });
    for (const effect of stepped.effects) {
      if (effect.kind === "beat" && /^boss\.(reveal|phase_change)$/.test(effect.beat)) {
        phasesMade.push(`${effect.beat} ${effect.context.phase}`);
      }
      if (effect.kind === "tower-command") {
        towerSent.push({ capabilityId: effect.capabilityId, params: effect.params });
      }
    }
    cursor = stepped.state;
  }
  return cursor;
};

const open = (state: ShellState) => state.offered.filter((offer) => offer.open);

const press = (state: ShellState, suffix: string, deviceId = "ipad-0"): ShellState => {
  const offer = open(state).find((row) => row.promptId.endsWith(suffix));
  if (!offer) {
    throw new Error(`No offer ends with ${suffix}: ${open(state).map((row) => row.promptId)}`);
  }
  const { promptId, actionId } = offer;
  return strike(step(state, { kind: "press", v: 1, deviceId, promptId, actionId }));
};

/** Taps Strike if the round waits for it (DEC-331), through `step`, so its cues are recorded. */
const strike = (state: ShellState): ShellState => {
  const offer = open(state).find((row) => row.promptId.startsWith("battle-strike--"));
  const [heroId] = projectShellView(state).table?.battle?.strike?.shownTo ?? [];
  if (!offer || !heroId) return state;
  const { promptId, actionId } = offer;
  const deviceId = state.holdings[heroId] ?? "";
  return step(state, { kind: "press", v: 1, deviceId, promptId, actionId });
};

const endWaits = (start: ShellState): ShellState => {
  let state = start;
  for (let turns = 0; turns < 40; turns += 1) {
    const wait = openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack);
    if (!wait) return state;
    state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
  }
  throw new Error("The waits never ended.");
};

const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

/** Pick story to the first group turn: four heroes in one group, one iPad each. */
const toDayOne = (markers: string, hitPoints = "60/60"): ShellState => {
  const hp = `~test-hp:${HEROES.map((id) => `${id}=${hitPoints}`).join(",")}`;
  const seed = `c502-ev09${hp}${markers}~test-seat-together`;
  let state = stepShell(initialShellState({ sessionId: "s", seed, stories: catalog.stories }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;
  state = step(state, ...enterWithoutEvents());
  state = press(press(state, "continue-pick-story-test"), "continue-game-settings");
  for (const [at, heroId] of HEROES.entries()) {
    const deviceId = `ipad-${at}`;
    state = step(
      state,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId, action: "take" },
    );
  }
  state = press(state, "continue-claim-heroes");
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = press(state, `spin-setup-${setup.id}`);
    state = press(state, `continue-setup-${setup.id}`);
  }
  state = press(state, OPENING_SKIP_PROMPT);
  return endWaits(state);
};

const battle = (state: ShellState): BattleLocal => {
  const found = state.loops.stack.find((row) => row.loopId === "battle")?.local;
  if (!found) {
    throw new Error(`There is no battle: ${open(state).map((row) => row.promptId)}`);
  }
  return found as BattleLocal;
};

const sceneFoe = (state: ShellState) => {
  if (!state.play) throw new Error("There is no running game.");
  const scene = battleSceneOf(state.play, state.loops.stack, (id) => id);
  if (!scene) throw new Error("There is no battle scene.");
  return scene.foe;
};

/** The pick of one hero on their own iPad, by the action's name. */
const act = (state: ShellState, heroId: string, action: string): ShellState =>
  press(
    state,
    `${heroId}--r${battle(state).battle.round}--${action}`,
    `ipad-${HEROES.indexOf(heroId)}`,
  );

const standing = (state: ShellState): string[] =>
  battle(state)
    .battle.heroes.filter((hero) => !hero.out)
    .map((hero) => hero.id);

/** Into the Tower, open The Warden's door and press the room panel's Fight (C5/07 EV-14). */
const meetTheWarden = (state: ShellState): ShellState =>
  press(press(press(state, "--enter"), "--open"), "--fight");

const allAttack = (state: ShellState): ShellState => {
  let next = press(state, "--fight");
  for (const heroId of standing(next)) next = act(next, heroId, "attack");
  return endWaits(next);
};

describe("C5/02 EV-09 the Ward and the boss deck through the session", () => {
  it("(a) The Warden's Ward cancels the Missile: Lightning and Missile in round 1 cut 4", () => {
    let state = toDayOne(
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:rolls=l+cards=claw-1",
    );
    state = meetTheWarden(state);
    expect(sceneFoe(state)).toMatchObject({ id: "warden", wounds: 23 });
    expect(battle(state).battle.foe.ward).toBe(true);
    state = press(state, "--fight");
    state = act(state, "hero-a", "attack");
    state = act(state, "hero-b", "spell-lightning");
    state = act(state, "hero-c", "spell-magic_missile");
    state = act(state, "hero-d", "attack");
    expect(sceneFoe(state).wounds).toBe(23 - 4);
    const spells = battle(state).battle.log.find((row) => row.kind === "round.spells");
    expect(spells?.data).toMatchObject({
      total: 4,
      cancelled: { heroId: "hero-c", spell: "magic_missile" },
    });
  });

  it("(b) a won round crosses The Warden's line with 3 cards in the draw pile", () => {
    // Four heroes start at 23, so the first line is 15. Rounds 1 to 4 lost; round 5 won cuts 4 from 19.
    let state = toDayOne(
      // The cards named come first, so no Howl lifts the count before the line.
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=19+rolls=llllw+cards=claw-1.claw-2.sweep.trait-melee.trait-humanoid",
    );
    state = meetTheWarden(state);
    expect(sceneFoe(state)).toMatchObject({ id: "warden", name: "The Warden", level: 5 });
    for (let lost = 0; lost < 4; lost += 1) state = allAttack(state);
    expect([sceneFoe(state).wounds, sceneFoe(state).boss?.phase]).toEqual([19, 1]);

    state = press(state, "--fight");
    const atReveal = sceneFoe(state).boss;
    expect(atReveal?.cardsLeft).toBe(3);
    const faceUp = battle(state).battle.deck[battle(state).battle.deckPos - 1];
    for (const heroId of standing(state)) state = act(state, heroId, "attack");
    state = endWaits(state);

    expect([sceneFoe(state).wounds, sceneFoe(state).level]).toEqual([15, 5]);
    expect(sceneFoe(state).boss).toEqual({
      phase: 2,
      crushing: 2,
      cardsLeft: 3 + 1,
      rendsLeft: (atReveal?.rendsLeft ?? 0) + 1,
      abilities: ["Crushing blow", "Ward"],
      openingLine: "boss.opening~vo-01",
    });
    // The face-up card was resolved as the round's card, and the phase left it where it lay.
    const after = battle(state).battle;
    expect(after.deck[after.deckPos - 1]).toBe(faceUp);
    expect(after.log.findLast((row) => row.kind === "round.card")?.data).toEqual({
      round: 5,
      card: faceUp,
      lands: false,
    });
    expect(after.log.filter((row) => row.kind === "boss.phase")).toHaveLength(1);
  });
});

/** The Warden at 2 wounds with a won round next, then that round fought: he falls. */
const toFall = (): ShellState =>
  allAttack(
    meetTheWarden(
      toDayOne(
        "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
      ),
    ),
  );

const SHATTER = "break-the-seal";
const SWEAR = "swear-the-oath";

const votes = (state: ShellState) => open(state).filter((row) => row.actionId === "last-choice");

/** One hero's vote, pressed on their own iPad. */
const vote = (state: ShellState, heroId: string, option: string): ShellState =>
  press(state, `--${heroId}--${option}`, `ipad-${HEROES.indexOf(heroId)}`);

/** Every hero's vote in turn, then the day's and the chapter's own beats. */
const voteAll = (state: ShellState, options: readonly string[]): ShellState =>
  endWaits(HEROES.reduce((next, heroId, at) => vote(next, heroId, options[at] ?? SHATTER), state));

const flags = (state: ShellState): string[] => {
  if (!state.play) throw new Error("There is no running game.");
  return ensureQuests(state.play).flags;
};

const restart = (state: ShellState): ShellState => {
  const restored = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(restored);
  return restored;
};

const iPad = (state: ShellState, at: number) =>
  project(projectShellView(state), { kind: "device", deviceId: `ipad-${at}` })
    .actions.filter((row) => row.actionId === "last-choice")
    .map((row) => row.label);

describe("C5/03 the last choice runs in the Tower's end hook", () => {
  it("EV-01: The Warden's fall asks every hero for a vote before the game ends", () => {
    const state = toFall();
    expect(votes(state)).toHaveLength(HEROES.length * 2);
    expect(isOnOutcome(state.loops.stack)).toBe(false);
    expect(state.loops.stack.at(-1)?.loopId).toBe("tower");
    // The first battle's hint holds the iPads for its beat; then each is offered its own hero's two
    // options, and nobody else's.
    const hint = state.hint ? step(state, { kind: "hint-end", v: 1, hintId: state.hint }) : state;
    for (const at of HEROES.keys()) {
      expect(iPad(hint, at)).toEqual(["Shatter the shard", "Swear the oath"]);
    }
  });

  for (const [option, set, unset, closing] of [
    [SHATTER, "seal-broken", "oath-sworn", "win-break"],
    [SWEAR, "oath-sworn", "seal-broken", "win-oath"],
  ] as const) {
    it(`EV-02: ${option} sets ${set} and the game ends on its own line`, () => {
      const state = voteAll(
        toFall(),
        HEROES.map(() => option),
      );
      expect(flags(state)).toContain(set);
      expect(flags(state)).not.toContain(unset);
      expect(activeOutcome(state.loops.stack)?.closing?.id).toBe(closing);
      expect(votes(state)).toEqual([]);
    });
  }

  it("EV-03: a split vote is asked once more, and a second split is drawn", () => {
    const split = [SHATTER, SHATTER, SWEAR, SWEAR];
    const again = voteAll(toFall(), split);
    expect(votes(again)).toHaveLength(HEROES.length * 2);
    expect(isOnOutcome(again.loops.stack)).toBe(false);
    expect(flags(again)).not.toContain("seal-broken");
    expect(flags(again)).not.toContain("oath-sworn");

    const decided = voteAll(again, split);
    expect(isOnOutcome(decided.loops.stack)).toBe(true);
    expect(
      ["seal-broken", "oath-sworn"].filter((flag) => flags(decided).includes(flag)),
    ).toHaveLength(1);
    if (!decided.play) throw new Error("There is no running game.");
    expect(ensureQuests(decided.play).log.filter((row) => row.startsWith("last-choice:"))).toEqual([
      "last-choice:revote",
      "last-choice:drawn",
    ]);
  });

  it("refuses a vote pressed on another hero's iPad and counts nothing", () => {
    const state = press(toFall(), `--hero-a--${SHATTER}`, "ipad-1");
    expect(votes(state)).toHaveLength(HEROES.length * 2);
  });

  it("EV-04: a vote cast before a restart is kept", () => {
    const state = restart(vote(toFall(), "hero-a", SWEAR));
    expect(votes(state).map((row) => row.promptId)).not.toContain(`vote--1--hero-a--${SWEAR}`);
    expect(votes(state)).toHaveLength((HEROES.length - 1) * 2);
  });

  it("EV-04: the resolved flag survives a restart and no new vote is asked", () => {
    const state = restart(
      voteAll(
        toFall(),
        HEROES.map(() => SHATTER),
      ),
    );
    expect(flags(state)).toContain("seal-broken");
    expect(flags(state)).not.toContain("oath-sworn");
    expect(votes(state)).toEqual([]);
    expect(activeOutcome(state.loops.stack)?.closing?.id).toBe("win-break");
  });
});

describe("C5/04 EV-06 the Tower's end hook, then the flag, then the outcome (DEC-689)", () => {
  const order = (state: ShellState): string[] => {
    if (!state.play) throw new Error("There is no running game.");
    return ensureQuests(state.play).log.filter(
      (row) => row === "tower-end:hook" || row.startsWith("flag:") || row.startsWith("game-end:"),
    );
  };

  it("logs the hook, the finale flag and the won outcome, each once, in that order", () => {
    const state = voteAll(
      toFall(),
      HEROES.map(() => SHATTER),
    );
    expect(order(state)).toEqual(["tower-end:hook", "flag:seal-broken", "game-end:won"]);
  });

  it("the outcome is not logged while the last choice is still asking", () => {
    const asking = toFall();
    expect(order(asking)).toEqual(["tower-end:hook"]);
  });

  it("the oath's flag takes the same place in the order", () => {
    const state = voteAll(
      toFall(),
      HEROES.map(() => SWEAR),
    );
    expect(order(state)).toEqual(["tower-end:hook", "flag:oath-sworn", "game-end:won"]);
  });
});

describe("C5/02 EV-15 The Warden's fall wins the game", () => {
  it("plays the ending's line, the win scene and then the end, once the last choice is made", () => {
    let state = voteAll(
      toFall(),
      HEROES.map(() => SHATTER),
    );

    const seen: string[] = [];
    for (let turns = 0; turns < 40 && state.loops.stack.length > 0; turns += 1) {
      const outcome = openOutcomeWait(state.loops.stack);
      const wait =
        outcome ?? openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack);
      if (!wait) break;
      seen.push(outcome ? `outcome:${outcome.id}` : `other:${wait.id}`);
      state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
    }
    // The chosen line, the win scene (C5/09), then the summary, with nothing more asked.
    expect(seen).toEqual([
      "outcome:outcome-closing",
      "outcome:outcome-scene",
      "outcome:outcome-summary",
    ]);
    // The game is over: no Tower, turn or day is left, only the table's next-game presses.
    expect(state.loops.stack.map((row) => row.loopId)).toEqual(["session"]);
    expect(open(state).map((row) => row.actionId)).toEqual(["play-again", "back"]);
  });
});

/** The battle scene the board is sent, or null once the battle has left the stack. */
const sceneNow = (state: ShellState) => {
  if (!state.play || !state.loops.stack.some((row) => row.loopId === "battle")) return null;
  return battleSceneOf(state.play, state.loops.stack, (id) => id);
};

const endOne = (state: ShellState): ShellState => {
  const wait =
    openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack) ?? null;
  if (!wait) throw new Error("No wait is open.");
  return step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
};

/** Every beat the battle shows from here, each ended on its own wait: its kind and the painting's phase. */
const walkBeats = (start: ShellState): { state: ShellState; seen: string[] } => {
  let state = start;
  const seen: string[] = [];
  for (let turns = 0; turns < 12; turns += 1) {
    const scene = sceneNow(state);
    if (!scene?.beat) break;
    seen.push(`${scene.beat.kind}:${scene.foe.boss?.phase}`);
    state = endOne(state);
  }
  return { state, seen };
};

/** One fought round: Fight, then every standing hero attacks. The result beat waits. */
const fightRound = (state: ShellState): ShellState => {
  let next = press(state, "--fight");
  for (const heroId of standing(next)) next = act(next, heroId, "attack");
  return next;
};

const bossEvents = (state: ShellState, kind: string): number =>
  state.play ? ensureClock(state.play).events.filter((row) => row.kind === kind).length : 0;

const WARDEN_AT_16 =
  "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1";

/** The Warden at 16 wounds with a won round next (cut 4): 12 left, past the line at 15 only. */
const towardPhaseTwo = (): ShellState => meetTheWarden(toDayOne(WARDEN_AT_16));

/** The Warden at 2 wounds with a won round next: that blow crosses both lines to 0. */
const towardTheFall = (): ShellState =>
  meetTheWarden(
    toDayOne(
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
    ),
  );

/** What the tower was asked to play, in order: a light sequence or a sound, by its number. */
const cues = (): string[] =>
  towerSent.map(({ capabilityId, params }) =>
    capabilityId === "lighting.sequence"
      ? [params.sequence, params.soundIndex].filter((part) => part !== undefined).join(" ")
      : capabilityId === "sound.play-stateful"
        ? `sound ${params.soundIndex}`
        : capabilityId,
  );

const tower = (state: ShellState): ShellState => {
  state.towerLinked = true;
  state.towerWithout = false;
  state.keptVolume = 1;
  return state;
};

describe("C5/08 The Warden on screen", () => {
  it("EV-01, EV-08: a won round that crosses his line shows the result, then The Warden changes, then goes on by itself", () => {
    const fought = fightRound(towardPhaseTwo());
    const beat = sceneNow(fought)?.beat;
    expect(beat).toMatchObject({ kind: "round-won", round: 1 });
    expect(sceneNow(fought)?.foe.boss?.phase).toBe(1);
    const changed = endOne(fought);
    const scene = sceneNow(changed);
    expect(scene?.beat).toMatchObject({ kind: "boss-phase", phase: 2, holdMs: 4000 });
    expect(scene?.foe.boss?.phase).toBe(2);
    // No Next and no press: the beat only waits (Q-C4-17).
    expect(open(changed).filter((row) => row.actionId === "battle")).toEqual([]);
    const after = endOne(changed);
    expect(sceneNow(after)?.beat).toBeNull();
    expect(sceneNow(after)?.stage).toBe("choice");
    expect(sceneNow(after)?.foe.boss?.phase).toBe(2);
  });

  it("EV-02: with no tower the phase beat is the board's own show", () => {
    const changed = endOne(fightRound(towardPhaseTwo()));
    expect(sceneNow(changed)?.beat).toMatchObject({ kind: "boss-phase", show: "board" });
    expect(towerSent.filter((row) => row.capabilityId === "lighting.sequence")).toEqual([]);
  });

  it("EV-03: with a tower he arrives with a light show and each phase plays another", () => {
    towerSent.length = 0;
    const arrived = meetTheWarden(
      tower(
        toDayOne(
          "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
        ),
      ),
    );
    const horn = "sound 37";
    const arrival = [horn, "wholeTowerBreathing"];
    // DEC-331: the lights breathe for Strike, then the tap puts them out and flashes the won round.
    const round = ["lighting.all-on", "lighting.all-off", "flareThenFade"];
    const phaseShow = "flareThenFlicker 65";
    expect(cues()).toEqual(arrival);
    // One blow over both lines. Nothing more is sent while the round result still shows him unchanged.
    let state = fightRound(arrived);
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    expect(cues()).toEqual([...arrival, ...round]);
    // Each show goes out with its own beat, and the win's sound only once he falls.
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2, show: "tower" });
    expect(cues()).toEqual([...arrival, ...round, phaseShow]);
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 3, show: "tower" });
    expect(cues()).toEqual([...arrival, ...round, phaseShow, phaseShow]);
    state = endOne(state);
    expect(sceneNow(state)?.beat?.kind).toBe("victory");
    expect(cues()).toEqual([...arrival, ...round, phaseShow, phaseShow, "sound 38"]);
    walkBeats(state);
    expect(cues()).toEqual([...arrival, ...round, phaseShow, phaseShow, "sound 38"]);
    towerSent.length = 0;
  });

  it("EV-13: a restart during the round result keeps the show for the phase beat, sent once", () => {
    let state = fightRound(
      meetTheWarden(
        tower(
          toDayOne(
            "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1",
          ),
        ),
      ),
    );
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    towerSent.length = 0;
    state = tower(restart(state));
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    expect(cues()).toEqual([]);
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2, show: "tower" });
    expect(cues()).toEqual(["flareThenFlicker 65"]);
    expect(sceneNow(state)?.foe.wounds).toBe(12);
    towerSent.length = 0;
  });

  it("EV-04, EV-15: one blow over both lines plays phases 2 and 3 in order, then The Warden falls, and the win is written once", () => {
    phasesMade.length = 0;
    const fought = fightRound(towardTheFall());
    // The round's result still shows him unchanged, so no phase beat is made before he is seen to turn.
    expect(phasesMade).toEqual(["boss.reveal 1"]);
    const walked = walkBeats(fought);
    expect(phasesMade).toEqual(["boss.reveal 1", "boss.phase_change 2", "boss.phase_change 3"]);
    expect(walked.seen[0]).toBe("round-won:1");
    expect(walked.seen.slice(1, 3)).toEqual(["boss-phase:2", "boss-phase:3"]);
    expect(walked.seen[3]).toBe("victory:3");
    expect(bossEvents(walked.state, "boss.defeated")).toBe(1);
  });

  it("EV-13, EV-15: a restart during the falls beat shows it again and writes the win once", () => {
    let state = fightRound(towardTheFall());
    // Walk to the victory beat, then restart on it.
    for (let turns = 0; turns < 6 && sceneNow(state)?.beat?.kind !== "victory"; turns += 1) {
      state = endOne(state);
    }
    expect(sceneNow(state)?.beat?.kind).toBe("victory");
    expect(bossEvents(state, "boss.defeated")).toBe(1);
    const again = restart(state);
    expect(sceneNow(again)?.beat?.kind).toBe("victory");
    expect(bossEvents(again, "boss.defeated")).toBe(1);
    const walked = walkBeats(again);
    expect(bossEvents(walked.state, "boss.defeated")).toBe(1);
  });

  it("EV-13: a restart during a phase beat shows it again and plays no second show", () => {
    towerSent.length = 0;
    let state = endOne(
      fightRound(
        meetTheWarden(
          tower(
            toDayOne(
              "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1",
            ),
          ),
        ),
      ),
    );
    expect(sceneNow(state)?.beat?.kind).toBe("boss-phase");
    // A restore with a tower still linked: its own effects must ask the tower for nothing.
    const restored = tower(deserializeShellState(serializeShellState(state)));
    const effects = refreshOffersAfterRestore(restored);
    expect(effects.filter((effect) => effect.kind === "tower-command")).toEqual([]);
    state = restored;
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2 });
    expect(sceneNow(state)?.foe.boss?.phase).toBe(2);
    expect(sceneNow(endOne(state))?.beat).toBeNull();
    towerSent.length = 0;
  });
});

/** A save from before #463: its play data carries none of the board's new clips. */
const unvoiced = (state: ShellState): ShellState => {
  if (!state.play) throw new Error("There is no running game.");
  const narration = state.play.content.narration;
  if (narration) {
    const old = (id: string) => !id.startsWith("board.") && !id.startsWith("boss.");
    state.play.content = {
      ...state.play.content,
      narration: { lines: narration.lines.filter(old), clips: narration.clips.filter(old) },
    };
  }
  return state;
};

describe("one moment has one voice (#1325)", () => {
  it("each cue of his fight names a beat its moment has made by then, so the host can match them", () => {
    const made = new Set<string>();
    const matched = new Set<string>();
    for (const moment of moments) {
      for (const beat of moment.made) made.add(beat);
      for (const cue of moment.cues) {
        const own = cue.filter((beat) => made.has(beat));
        expect(own, cue.join(" or ")).not.toEqual([]);
        matched.add(cue.join(" "));
      }
    }
    expect([...matched].sort()).toEqual([
      "battle.start",
      "battle.victory boss.defeat",
      "boss.phase_change",
      "boss.reveal battle.start",
    ]);
  });
});

describe("#463 The Warden's voiced lines (C5/08 EV-09, EV-11)", () => {
  it("boss.opening: his scene carries the packed opening line for the board to speak", () => {
    const met = meetTheWarden(toDayOne(WARDEN_AT_16));
    expect(sceneNow(met)).toMatchObject({ stage: "choice", round: 0, beat: null });
    expect(sceneNow(met)?.foe.boss?.openingLine).toBe("boss.opening~vo-01");
    // A save from before the line was packed: the caption shows, with no voice.
    expect(sceneNow(unvoiced(met))?.foe.boss?.openingLine).toBeUndefined();
  });

  it("board.phase: the phase beat waits for its packed line's end, and the round result does not speak", () => {
    const fought = fightRound(towardPhaseTwo());
    expect(sceneNow(fought)?.beat).toMatchObject({ kind: "round-won", lineId: null });
    expect(sceneNow(fought)?.beat?.clip).toBeUndefined();
    const changed = endOne(fought);
    expect(sceneNow(changed)?.beat).toMatchObject({
      kind: "boss-phase",
      lineId: "board.phase~vo-01",
      clip: true,
    });
    // The host runs no 4 s timer for a wait with a line: only its audio end ends it.
    expect(openDayWait(changed.loops.stack)?.lineId).toBe("board.phase~vo-01");
    const other = step(changed, {
      kind: "wait-end",
      v: 1,
      waitId: "not-this-one",
      cause: "audio-end",
    });
    expect(sceneNow(other)?.beat?.kind).toBe("boss-phase");
    expect(sceneNow(endOne(changed))?.beat).toBeNull();
  });

  it("board.phase: a restart on the phase beat keeps its line", () => {
    const changed = endOne(fightRound(towardPhaseTwo()));
    expect(sceneNow(restart(changed))?.beat).toMatchObject({
      kind: "boss-phase",
      lineId: "board.phase~vo-01",
      clip: true,
    });
  });

  it("board.falls: the victory beat speaks his fall, and the reward after it does not", () => {
    let state = fightRound(towardTheFall());
    for (let turns = 0; turns < 6 && sceneNow(state)?.beat?.kind !== "victory"; turns += 1) {
      expect(sceneNow(state)?.beat?.lineId).toBe(
        sceneNow(state)?.beat?.kind === "boss-phase" ? "board.phase~vo-01" : null,
      );
      state = endOne(state);
    }
    expect(sceneNow(state)?.beat).toMatchObject({
      kind: "victory",
      lineId: "board.falls~vo-01",
      clip: true,
    });
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "reward", lineId: null });
  });

  it("a save from before the lines were packed keeps the 4 s beats and shows the captions only", () => {
    const changed = endOne(fightRound(unvoiced(towardPhaseTwo())));
    expect(sceneNow(changed)?.beat).toMatchObject({ kind: "boss-phase", lineId: null });
    expect(sceneNow(changed)?.beat?.clip).toBeUndefined();
    expect(openDayWait(changed.loops.stack)?.lineId).toBeNull();
  });
});

describe("#463 the last choice's voiced lines (C5/09 last-choice.line, tie.line)", () => {
  const lastChoice = (state: ShellState) => {
    const ready = state.hint ? step(state, { kind: "hint-end", v: 1, hintId: state.hint }) : state;
    return projectShellView(ready).table?.lastChoice ?? null;
  };
  it("the first vote carries last-choice.line, and the re-vote after a tie carries tie.line", () => {
    const asked = toFall();
    expect(lastChoice(asked)).toMatchObject({ round: 1, line: "last-choice.line~vo-01" });
    const again = voteAll(asked, [SHATTER, SHATTER, SWEAR, SWEAR]);
    expect(lastChoice(again)).toMatchObject({ round: 2, line: "tie.line~vo-01" });
  });
  it("a vote cast keeps the round's line: the step goes on until every hero has voted", () => {
    expect(lastChoice(vote(toFall(), "hero-a", SWEAR))?.line).toBe("last-choice.line~vo-01");
  });
  it("names no line when the pack has no file for it", () => {
    const state = toFall();
    if (!state.play?.content.narration) throw new Error("No narration.");
    state.play.content = {
      ...state.play.content,
      narration: { lines: state.play.content.narration.lines, clips: [] },
    };
    expect(lastChoice(state)?.line).toBeUndefined();
  });
});

/** #1404: the Battle & encounter UI scenarios, through the same step shell on the real packs. */

const clockOf = (state: ShellState) => {
  if (!state.play) throw new Error("There is no running game.");
  return ensureClock(state.play);
};
const sheetOf = (state: ShellState, heroId: string) => heroSheet(clockOf(state), heroId);
const logRows = (state: ShellState, kind: string) =>
  battle(state).battle.log.filter((row) => row.kind === kind);
const inBattle = (state: ShellState) => state.loops.stack.some((row) => row.loopId === "battle");

/** A foes event in the wild on day one: the first group's turn ends, then Fight at the event. */
const toOutdoor = (markers: string, hitPoints = "9/9"): ShellState => {
  const state = toDayOne(`~test-event:foes~test-at:N-the-tundra${markers}`, hitPoints);
  const end = open(state).find((row) => row.actionId === "end-turn");
  if (!end) throw new Error("The first group cannot end its turn.");
  return press(press(state, end.promptId), "--fight");
};

/** Ends the battle's beats, and takes nothing by hand, until it leaves the stack. */
const toTheDay = (start: ShellState): ShellState => {
  let state = start;
  for (let turns = 0; turns < 8 && inBattle(state); turns += 1) state = endOne(state);
  return state;
};

/** The same outdoor frame, entered again as the battle of a Tomb room with its stance (DEC-607). */
const asBarrowRoom = (
  state: ShellState,
  stance: "bold" | "on-guard",
  script: { cards?: string[]; rolls?: boolean[] } = {},
): ShellState => {
  const frame = state.loops.stack.find((row) => row.loopId === "battle");
  const groupId = state.play?.groups[0]?.id;
  if (!frame || !state.play || !groupId) throw new Error("There is no battle to enter again.");
  bindShellState(state);
  try {
    // The first entry consumed the test seed's battle part, so the second is given its own.
    state.play.testBattle = { level: 2, stepUp: false, ...script };
    state.play.childInput = {
      kind: "battle",
      groupId,
      canRetreat: true,
      disaster: false,
      tomb: { stance, guardianOf: "barrow", usedSpells: {}, fight: "barrow:1" },
    };
    frame.local = battlePlay.battleLoop.enter({} as never);
  } finally {
    clearShellState();
  }
  refreshOffersAfterRestore(state);
  return state;
};

describe("#1404 the outdoor fight", () => {
  it("a won round that fells the foe pays its gold to the group, split", () => {
    let state = toOutdoor("~test-battle:wounds=1+rolls=w");
    const before = HEROES.reduce((sum, id) => sum + (sheetOf(state, id).gold ?? 0), 0);
    state = allAttack(state);
    state = toTheDay(state);
    expect(inBattle(state)).toBe(false);
    const after = HEROES.reduce((sum, id) => sum + (sheetOf(state, id).gold ?? 0), 0);
    expect(after - before).toBe(2);
  });

  it("DEC-680: a covered retreat asks the guard first and the guard takes the hit", () => {
    let state = toOutdoor("~test-virtue-ids:hero-a=guard~test-battle:level=2+step=no+cards=claw-1");
    state = press(state, "--retreat");
    expect(battle(state).battle.node).toBe("retreat-guard");
    state = press(state, "--yes", "ipad-0");
    const rows = logRows(state, "battle.last-attack");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data).toMatchObject({ heroId: "hero-a", guarded: true });
    expect(battle(state).battle.result?.kind).toBe("retreated");
    // A guarded hit is a quarter to half of the level's 2, rounded up (DEC-556).
    expect(sheetOf(state, "hero-a").hp?.hp).toBe(8);
    for (const id of HEROES.slice(1)) expect(sheetOf(state, id).hp?.hp).toBe(9);
  });

  it("DEC-643: a spell that takes the last strength asks no Strike and rolls nothing", () => {
    let state = toOutdoor("~test-battle:wounds=4");
    state = press(state, "--fight");
    for (const id of HEROES.filter((hero) => hero !== "hero-b")) state = act(state, id, "attack");
    state = act(state, "hero-b", "spell-lightning");
    expect(battle(state).battle.node).toBe("closed");
    expect(battle(state).battle.log.map((row) => row.kind)).not.toContain("round.strike-ready");
    expect(logRows(state, "round.card")).toEqual([]);
    expect(battle(state).battle.result?.kind).toBe("won");
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "round-won", bySpell: true });
  });
});

describe("#1404 the Barrow door", () => {
  const outdoor = (hitPoints = "9/9") => toOutdoor("~test-battle:level=2+step=no", hitPoints);

  it("Bold: the party's first strike cuts 1 before the first choice", () => {
    const state = asBarrowRoom(outdoor(), "bold");
    const { wounds } = sceneFoe(state);
    expect(logRows(state, "battle.stance")[0]?.data).toMatchObject({ stance: "bold", cut: 1 });
    expect(wounds).toBe(battle(state).battle.foe.wounds);
    expect(sceneNow(state)?.firstStrike).toMatchObject({ by: "party" });
    expect(sceneNow(state)?.stage).toBe("choice");
  });

  it("On guard: the foe strikes first, and one hero's hit points are already down", () => {
    const state = asBarrowRoom(outdoor(), "on-guard", { cards: ["claw-1"] });
    expect(sceneNow(state)?.firstStrike).toMatchObject({ by: "foe" });
    const lost = HEROES.map((id) => 9 - (sheetOf(state, id).hp?.hp ?? 9)).filter((hp) => hp > 0);
    expect(lost).toEqual([2]);
    expect(sceneNow(state)?.stage).toBe("choice");
  });

  it("a Guard shields the party from Sweep: only the guard is hurt", () => {
    let state = asBarrowRoom(
      toOutdoor("~test-virtue-ids:hero-a=guard~test-battle:level=2+step=no"),
      "bold",
      { cards: ["sweep"], rolls: [false] },
    );
    state = press(state, "--fight");
    state = act(state, "hero-a", "guard");
    for (const id of HEROES.slice(1)) state = act(state, id, "attack");
    expect(sceneNow(state)?.beat).toMatchObject({
      kind: "round-lost",
      guarded: true,
      shieldedHeroIds: ["hero-b", "hero-c", "hero-d"],
    });
    for (const id of HEROES.slice(1)) expect(sheetOf(state, id).hp?.hp).toBe(9);
    expect(sheetOf(state, "hero-a").hp?.hp).toBeLessThan(9);
  });
});

/*
 * DEC-1011 (#1224, not built yet): a landed Magic or Humanoid card moves its skull at once. These
 * lock in today's behaviour; #1224 replaces the "no message after the battle" half.
 */
describe("#1404 the Tower gate: the skulls a Magic or Humanoid card costs, as they stand today", () => {
  for (const linked of [false, true]) {
    for (const trait of ["magic", "humanoid"] as const) {
      it(`${trait} with ${linked ? "the Tower linked" : "no Tower"}: one skull leaves the reserve`, () => {
        let state = toOutdoor(`~test-battle:level=4+step=no+rolls=l+cards=trait-${trait}`, "20/20");
        if (linked) state = tower(state);
        const before = clockOf(state).supply;
        const tonight = clockOf(state).night.battle;
        state = allAttack(state);
        const [row] = logRows(state, "round.trait");
        expect(row?.data).toMatchObject({
          effect: trait === "magic" ? "skull" : "building-skull",
          applied: true,
          lost: false,
        });
        expect(clockOf(state).supply).toBe(before - 1);
        // Only a Magic skull goes through the Tower, which senses it as the battle's, not tonight's.
        expect(clockOf(state).night.battle - tonight).toBe(linked && trait === "magic" ? 1 : 0);
        // Without the Tower the game places it itself; with it, where it stands is the table's.
        expect(typeof row?.data.spaceId).toBe(linked ? "object" : "string");
      });
    }
  }
});

describe("#1404 The Warden's cuts and hits", () => {
  const warden = (markers: string) =>
    meetTheWarden(
      toDayOne(`~test-event:none~test-at:N-tower-scar-desert~test-tower-warden${markers}`),
    );

  it("the Ward cancels the cheaper spell, whichever hero picked first", () => {
    let state = press(warden("~test-battle:rolls=w"), "--fight");
    state = act(state, "hero-c", "spell-magic_missile");
    state = act(state, "hero-b", "spell-lightning");
    state = act(state, "hero-a", "attack");
    state = act(state, "hero-d", "attack");
    expect(logRows(state, "round.spells")[0]?.data).toMatchObject({
      total: 4,
      cancelled: { heroId: "hero-c", spell: "magic_missile" },
    });
    expect(battle(state).battle.foe.wardUsed).toBe(true);
  });

  for (const [phase, wounds, rolls] of [
    [1, 19, "l"],
    // A won round cuts 4 across the next line, then the lost round lands his Claw.
    [2, 16, "wl"],
    [3, 10, "wl"],
  ] as const) {
    it(`phase ${phase}: Crushing blow adds ${phase} to a Claw of his level`, () => {
      let state = warden(`~test-battle:wounds=${wounds}+rolls=${rolls}+cards=claw-1.claw-2`);
      if (rolls === "wl") state = allAttack(state);
      expect(sceneFoe(state).boss).toMatchObject({ phase, crushing: phase });
      // A phase shuffles its Rend into the draw pile, so the Claw is put back on top.
      const { deck, deckPos } = battle(state).battle;
      deck.splice(deckPos, 0, "claw-1");
      state = allAttack(state);
      expect(logRows(state, "hero.hit").at(-1)?.data).toMatchObject({ amount: 5 + phase });
    });
  }
});

describe("#1404 the edges: falls, losses, the horn", () => {
  const fell = "~test-battle:level=3+step=no+rolls=llllllll+cards=claw-1.claw-2.claw-3.claw-4";

  it("DEC-119: a party that falls in the wild comes back; the game is not lost", () => {
    let state = toOutdoor(fell, "1/9");
    for (let round = 0; round < 6 && sceneNow(state)?.beat?.kind !== "fall"; round += 1) {
      state = fightRound(state);
      if (sceneNow(state)?.beat?.kind === "round-lost") state = endOne(state);
    }
    expect(battle(state).battle.result?.kind).toBe("fallen");
    expect(clockOf(state).outcome).toBeNull();
    for (const id of HEROES) {
      expect(sheetOf(state, id).hp?.hp).toBe(1);
      expect(sheetOf(state, id).corruptions).toBe(1);
    }
  });

  it("DEC-956: the same fall inside the Tower loses the game", () => {
    let state = meetTheWarden(
      toDayOne(
        "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:rolls=llllllll",
        "1/9",
      ),
    );
    for (let round = 0; round < 6 && !clockOf(state).outcome; round += 1) state = allAttack(state);
    expect(clockOf(state).outcome).toMatchObject({ lost: true, reason: "tower" });
  });

  it("a third corruption loses the game on the fall that gives it", () => {
    let state = toOutdoor(`~test-corruption:hero-a=2${fell}`, "1/9");
    for (let round = 0; round < 6 && !clockOf(state).outcome; round += 1) state = allAttack(state);
    expect(clockOf(state).outcome).toMatchObject({ lost: true, reason: "corruption" });
    expect(sheetOf(state, "hero-a").corruptions).toBe(3);
  });

  it("an emptied skull reserve mid-battle loses at once", () => {
    let state = toOutdoor(
      "~test-supply:1~test-battle:level=4+step=no+rolls=l+cards=trait-magic",
      "20/20",
    );
    state = allAttack(state);
    expect(clockOf(state).supply).toBe(0);
    expect(clockOf(state).outcome).toMatchObject({ lost: true, reason: "skulls" });
    expect(open(state).filter((row) => row.actionId === "battle")).toEqual([]);
  });

  it("the horn: one per battle, none on a restart, a new id for a second battle the same day", () => {
    const horns = () => cues().filter((cue) => cue === "sound 37").length;
    towerSent.length = 0;
    let state = toDayOne("~test-event:foes~test-at:N-the-tundra~test-battle:wounds=30+rolls=w");
    state = tower(state);
    const end = open(state).find((row) => row.actionId === "end-turn");
    if (!end) throw new Error("The first group cannot end its turn.");
    state = press(press(state, end.promptId), "--fight");
    const first = sceneNow(state)?.battleId;
    expect(horns()).toBe(1);
    // A restart (Continue) and a whole round send no second horn and keep the same battle.
    state = tower(restart(state));
    state = endWaits(allAttack(state));
    expect(horns()).toBe(1);
    expect(sceneNow(state)?.battleId).toBe(first);
    const again = sceneNow(asBarrowRoom(state, "bold"))?.battleId;
    expect(again).not.toBe(first);
    towerSent.length = 0;
  });
});
