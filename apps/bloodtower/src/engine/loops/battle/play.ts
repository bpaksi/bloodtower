import type { BattleBeatKind, BattleScene } from "../../../protocols/v2/views.ts";
import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import type { LoopDefinition, LoopFrame } from "../../loop/types.ts";
import { battleTuningFrom, foeWounds } from "../../rules/battle/index.ts";
import { CURSED_ADVANTAGE_LIMIT, countedAdvantages } from "../../rules/corruption/cursed.ts";
import {
  type GoldMap,
  gainPresent,
  payPool,
  poolSides,
  poolTotal,
} from "../../rules/purse/index.ts";
import { GUARD_VIRTUE } from "../../rules/virtues/index.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { CORRUPTION_LOSS_LIMIT } from "../day/rules.ts";
import { recordOffer, requestTowerCommand, shellState } from "../session/shellRef.ts";
import { DEFAULT_TOWER_VOLUME } from "../session/sound.ts";
import { foeEntry, foeInput } from "./foes.ts";
import {
  type Action,
  BATTLE_LOOP_ID,
  type BattleHero,
  type BattleHeroInput,
  type BattleState,
  changePick,
  choose,
  coverRetreat,
  offers,
  pick,
  pickFor,
  type SpellId,
  startBattle,
  tick,
  waitingFor,
} from "./loop.ts";
import { playPorts } from "./ports.ts";

/*
 * The battle as a play loop (C4 / 02, 09, 10): the standalone engine level of `loop.ts` run inside a
 * game. One frame holds the plain `BattleState`, so a Continue restores the same round, wounds, deck
 * position and picks (DEC-675). The loop offers one press per button; the shell's press goes to
 * `handleBattlePress`. Result beats (a round's, the victory) have no Next: each is a wait the host
 * runs (4 s, or the narration's end) and ends with `wait-end`, the same door the building result uses.
 * The engine holds no clock: the silent seat's 30 s is a host timer that sends `battle-silent`.
 */

export const BATTLE_ACTION = "battle";

/** SND-037 Battle Start, the horn; SND-038 Battle Victory (CUE-010). The hit is a light sequence. */
export const BATTLE_HORN_SOUND_INDEX = 37;
export const BATTLE_VICTORY_SOUND_INDEX = 38;
export const BATTLE_HIT_LIGHT_SEQUENCE = "battle-hit";

export type BattleBeat = {
  kind: BattleBeatKind;
  round: number;
  heroId: string | null;
  cut: number | null;
  hit: number | null;
  wait: BattleWait;
  waitDone: boolean;
};

export type BattleWait = { id: string; maxMs: number; lineId: string | null };

export type BattleLocal = {
  groupId: string;
  battle: BattleState;
  /** The battle's foe, for the board (DEC-579). */
  foeName: string;
  /** The foe's wounds at the start, for the strength bar (DEC-563). */
  foeStart: number;
  traits: string[];
  /** Log rows already turned into beats. */
  seen: number;
  /** The result beats still to show, the first one now. No press moves one on. */
  beats: BattleBeat[];
  serial: number;
  /** The reward and the loss are paid once the last beat ends. */
  applied: boolean;
  done: boolean;
  /** The round whose picks the board last showed counted, for Cursed's dimmed row (Q-C4-05). */
  last: { round: number; heroes: { heroId: string; counted: string[]; dimmed: string[] }[] } | null;
  refusal?: string | null;
};

export type BattleDone = {
  groupId: string;
  kind: "won" | "retreated" | "fallen" | "game-lost";
};

/** Words for a press the battle could not take; the shell logs them and tells the iPad. */
const REFUSED = "That press does not fit what the battle is asking.";

const SPELL_LABEL: Record<SpellId, string> = {
  magic_missile: "Magic Missile",
  lightning: "Lightning",
  fireball: "Fireball",
};

const ALL_SPELLS: SpellId[] = ["lightning", "fireball", "magic_missile"];

/** The hero's spells, read from the ability names on the card (Lightning, Fireball, Magic Missile). */
const spellsOf = (ability: string | undefined): SpellId[] =>
  ALL_SPELLS.filter((id) => (ability ?? "").toLowerCase().includes(SPELL_LABEL[id].toLowerCase()));

const heroCardOf = (heroId: string) => {
  for (const story of shellState().stories) {
    const hero = story.heroes.find((row) => row.id === heroId);
    if (hero) return hero;
  }
  return null;
};

export const battleHeroName = (heroId: string): string => heroCardOf(heroId)?.name ?? heroId;

/** The base tuning the story gave the game, or an error that names the missing piece. */
const battleTuning = (play: PlayState) => battleTuningFrom(play.content.tuning);

const hpOf = (play: PlayState, heroId: string): { hp: number; max: number } => {
  const hp = heroSheet(ensureClock(play), heroId).hp;
  if (!hp) {
    throw new Error(
      `The battle needs ${battleHeroName(heroId)}'s hit points, which the game does not know.`,
    );
  }
  return hp;
};

const heroInput = (play: PlayState, heroId: string): BattleHeroInput => {
  const sheet = heroSheet(ensureClock(play), heroId);
  const card = heroCardOf(heroId)?.card;
  const fight = card?.fight ?? null;
  if (fight === null) {
    throw new Error(
      `The battle needs ${battleHeroName(heroId)}'s fight number, which the card lacks.`,
    );
  }
  const hp = hpOf(play, heroId);
  return {
    id: heroId,
    deviceId: shellState().holdings[heroId] ?? "",
    fight,
    hp: hp.hp,
    max: hp.max,
    canGuard: (sheet.virtues ?? []).includes(GUARD_VIRTUE),
    spells: spellsOf(card?.ability),
    corruptions: sheet.corruptions,
    advantages: sheet.advantages ?? [],
    cursed: (sheet.named ?? []).includes("cursed"),
  };
};

const foeLevelOf = (play: PlayState): number => tryChapters(play)?.foeLevel ?? 1;

/** The battle's seed is the game's, the day and the group, so a replay deals the same cards. */
const battleSeed = (play: PlayState, groupId: string): string =>
  `${shellState().seed}:battle:${play.dayNumber}:${groupId}`;

/**
 * A battle cue to the tower. A sound goes out at the volume the table kept on Pick story, like the
 * move-roll cue: the host refuses a `sound.play-stateful` with no volume.
 */
export const towerCueParams = (
  capabilityId: string,
  params: Record<string, unknown>,
  keptVolume: number | null,
): Record<string, unknown> =>
  capabilityId === "sound.play-stateful"
    ? { ...params, volume: keptVolume ?? DEFAULT_TOWER_VOLUME }
    : params;

const towerCue = (capabilityId: string, params: Record<string, unknown>): void => {
  const shell = shellState();
  if (!shell.towerLinked || shell.towerWithout) return;
  requestTowerCommand(capabilityId, towerCueParams(capabilityId, params, shell.keptVolume));
};

/** Writes each hero's hit points back to the sheet, so the party panel and a Continue agree. */
const syncHeroes = (play: PlayState, battle: BattleState): void => {
  const clock = ensureClock(play);
  for (const hero of battle.heroes) {
    const sheet = heroSheet(clock, hero.id);
    setHeroSheet(play, hero.id, { ...sheet, hp: { hp: hero.hp, max: sheet.hp?.max ?? hero.max } });
  }
};

const beatWait = (local: BattleLocal): BattleWait => ({
  id: `battle-${local.groupId}-${local.serial}`,
  maxMs: AUTO_ADVANCE_MS,
  // A beat with narration waits for its audio end, never for the 4 s (Q-C4-17, C4/09 EV-11). No
  // battle clip is packed yet, so only a test seed gives one.
  lineId: ensureClock(playState()).battleLine ?? null,
});

/** Turns the log rows added since the last look into result beats and the cues that go with them. */
const takeBeats = (local: BattleLocal): BattleLocal => {
  const rows = local.battle.log.slice(local.seen);
  if (rows.length === 0) return local;
  let next: BattleLocal = { ...local, seen: local.battle.log.length, beats: [...local.beats] };
  for (const row of rows) {
    let beat: Omit<BattleBeat, "wait" | "waitDone"> | null = null;
    if (row.kind === "round.result") {
      const won = row.data.won === true;
      const round = Number(row.data.round);
      beat = {
        kind: won ? "round-won" : "round-lost",
        round,
        // "{hero} struck for {N}": the first hero in seat order who attacked, else the first standing.
        heroId: won
          ? (local.battle.heroes.find((h) => local.battle.picks[h.id]?.kind === "attack")?.id ??
            local.battle.heroes.find((h) => !h.out)?.id ??
            null)
          : String(row.data.heroId),
        cut: won ? Number(row.data.cut) : null,
        hit: won ? null : Number(row.data.amount),
      };
      const counted = row.data.counted as Record<string, string[]> | undefined;
      const ignored = (row.data.ignored ?? {}) as Record<string, string[]>;
      next = {
        ...next,
        last: {
          round,
          heroes: Object.keys(counted ?? {}).map((heroId) => ({
            heroId,
            counted: counted?.[heroId] ?? [],
            dimmed: ignored[heroId] ?? [],
          })),
        },
      };
      if (!won) towerCue("lighting.sequence", { sequence: BATTLE_HIT_LIGHT_SEQUENCE });
    } else if (row.kind === "battle.close") {
      const kind = String(row.data.kind);
      beat = {
        kind:
          kind === "won"
            ? "victory"
            : kind === "retreated"
              ? "retreat"
              : kind === "fallen"
                ? "fall"
                : "game-lost",
        round: local.battle.round,
        heroId: null,
        cut: null,
        hit: null,
      };
      if (kind === "won")
        towerCue("sound.play-stateful", { soundIndex: BATTLE_VICTORY_SOUND_INDEX });
    }
    if (!beat) continue;
    // A game lost here ends the loop at once: no beat holds it (DEC-676).
    if (beat.kind === "game-lost") continue;
    next = { ...next, serial: next.serial + 1 };
    next.beats.push({ ...beat, wait: beatWait(next), waitDone: false });
  }
  return next;
};

const change = (local: BattleLocal, battle: BattleState): BattleLocal => {
  syncHeroes(playState(), battle);
  return takeBeats({ ...local, battle, refusal: null });
};

const refused = (local: BattleLocal, text: string = REFUSED): BattleLocal => ({
  ...local,
  refusal: text,
});

/** Prompt ids. The round rides in each, so a press left over from an earlier round matches nothing. */
export const battleChoosePrompt = (groupId: string, round: number, choice: string) =>
  `battle-choose--${groupId}--r${round}--${choice}`;
export const battleActPrompt = (heroId: string, round: number, action: string) =>
  `battle-act--${heroId}--r${round}--${action}`;
export const battleChangePrompt = (heroId: string, round: number) =>
  `battle-change--${heroId}--r${round}`;
export const battlePickForPrompt = (heroId: string, round: number) =>
  `battle-pickfor--${heroId}--r${round}`;
export const battleCoverPrompt = (heroId: string, round: number, answer: "yes" | "no") =>
  `battle-cover--${heroId}--r${round}--${answer}`;

export const isBattlePrompt = (promptId: string): boolean => promptId.startsWith("battle-");

/** The exact button labels (C4/10 Copy: button.fight, button.retreat, button.attack, ...). */
export const battleLabel = (promptId: string, nameOf: (heroId: string) => string): string => {
  const parts = promptId.split("--");
  const verb = parts[0];
  const last = parts.at(-1) ?? "";
  if (verb === "battle-choose") return last === "retreat" ? "Retreat" : "Fight";
  if (verb === "battle-change") return "Change pick";
  // DEC-680: the guard's question before a retreat. No Copy row yet, so these stand in (C4/11).
  if (verb === "battle-cover") return last === "yes" ? "Cover the last attack" : "Do not cover it";
  if (verb === "battle-pickfor") return `Pick for ${nameOf(parts[1] ?? "")}`;
  if (last === "attack") return "Attack";
  if (last === "guard") return "Guard";
  if (last.startsWith("spell-")) return SPELL_LABEL[last.slice("spell-".length) as SpellId] ?? last;
  return "Choose";
};

/**
 * The action a prompt's last part names: `attack`, `guard` or `spell-<id>`. A prompt id is letters,
 * digits, `_` and `-` only (64 at most), so the spell is joined with a hyphen, never a colon.
 */
const actionOf = (name: string): Action | null => {
  if (name === "attack") return { kind: "attack" };
  if (name === "guard") return { kind: "guard" };
  if (name.startsWith("spell-")) {
    const spell = name.slice("spell-".length) as SpellId;
    return ALL_SPELLS.includes(spell) ? { kind: "spell", spell } : null;
  }
  return null;
};

const offerBattle = (
  local: BattleLocal,
  ctx: { offerPrompt: (promptId: string, actionId: string) => void },
): void => {
  const s = local.battle;
  const offer = (promptId: string) => {
    ctx.offerPrompt(promptId, BATTLE_ACTION);
    recordOffer(promptId, BATTLE_ACTION);
  };
  if (s.node === "choice") {
    offer(battleChoosePrompt(local.groupId, s.round, "fight"));
    if (s.canRetreat) offer(battleChoosePrompt(local.groupId, s.round, "retreat"));
    return;
  }
  if (s.node === "retreat-guard" && s.retreatGuard) {
    offer(battleCoverPrompt(s.retreatGuard, s.round, "yes"));
    offer(battleCoverPrompt(s.retreatGuard, s.round, "no"));
    return;
  }
  if (s.node !== "actions") return;
  for (const hero of s.heroes) {
    if (hero.out) continue;
    if (s.picks[hero.id]) {
      offer(battleChangePrompt(hero.id, s.round));
      continue;
    }
    offer(battleActPrompt(hero.id, s.round, "attack"));
    if (hero.canGuard) offer(battleActPrompt(hero.id, s.round, "guard"));
    for (const spell of hero.spells) {
      if (hero.usedSpells.includes(spell)) continue;
      offer(battleActPrompt(hero.id, s.round, `spell-${spell}`));
    }
  }
  // A solo board offer (no other iPad) has no button to press, so no prompt (DEC-928).
  for (const row of offers(s)) {
    if (row.shownOn.length > 0) offer(battlePickForPrompt(row.heroId, s.round));
  }
};

const rewardHeroes = (play: PlayState, local: BattleLocal): void => {
  const result = local.battle.result;
  const group = groupById(play, local.groupId);
  if (!result || !group) return;
  const clock = ensureClock(play);
  const present = group.heroIds.filter((id) => heroSheet(clock, id).gold !== undefined);
  if (present.length === 0) return;
  const gold = (id: string) => heroSheet(clock, id).gold ?? 0;
  if (result.reward) {
    const held: GoldMap = Object.fromEntries(present.map((id) => [id, gold(id)]));
    const next = gainPresent(held, present, result.reward.gold);
    for (const id of present) {
      setHeroSheet(play, id, { ...heroSheet(clock, id), gold: next[id] ?? gold(id) });
    }
  }
  if (result.goldLoss > 0) {
    // DEC-177, DEC-179: the loss comes off the purse, never below 0.
    const sides = poolSides(play, local.groupId);
    const before: GoldMap = Object.fromEntries(
      [...sides.present, ...sides.absent].map((id) => [id, gold(id)]),
    );
    const owed = Math.min(result.goldLoss, poolTotal(before));
    const paid = payPool(before, sides.present, sides.absent, owed);
    for (const id of [...sides.present, ...sides.absent]) {
      setHeroSheet(play, id, { ...heroSheet(clock, id), gold: paid.gold[id] ?? gold(id) });
    }
  }
};

export const battleLoop: LoopDefinition<BattleLocal, BattleDone> = {
  id: BATTLE_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "battle") {
      throw new Error("The battle needs childInput from the event.");
    }
    play.childInput = null;
    const group = groupById(play, input.groupId);
    if (!group) throw new Error(`Unknown group ${input.groupId}.`);
    const level = foeLevelOf(play);
    const entry = foeEntry(level);
    const seed = battleSeed(play, input.groupId);
    const battle = startBattle(
      {
        seed,
        tuning: battleTuning(play),
        foe: foeInput(level, input.disaster),
        heroes: group.heroIds.map((id) => heroInput(play, id)),
        canRetreat: input.canRetreat,
      },
      playPorts(play, seed),
    );
    // CUE-010: the horn is on the tower when one is linked; the board plays it otherwise (Q-C4-14).
    towerCue("sound.play-stateful", { soundIndex: BATTLE_HORN_SOUND_INDEX });
    syncHeroes(play, battle);
    return takeBeats({
      groupId: input.groupId,
      battle,
      foeName: entry.name,
      foeStart: foeWounds(battleTuning(play), level, group.heroIds.length),
      traits: [...entry.traits],
      seen: 0,
      beats: [],
      serial: 0,
      applied: false,
      done: false,
      last: null,
    });
  },
  body: (local, ctx) => {
    const play = playState();
    // An iPad that rejoined holds its hero under a new id: the battle follows the holdings (DEC-952).
    const holdings = shellState().holdings;
    if (local.battle.heroes.some((h) => holdings[h.id] && holdings[h.id] !== h.deviceId)) {
      local = {
        ...local,
        battle: {
          ...local.battle,
          heroes: local.battle.heroes.map((h) => {
            const held = holdings[h.id];
            return held && held !== h.deviceId ? { ...h, deviceId: held } : h;
          }),
        },
      };
    }
    // DEC-676: a third corruption (or any loss) stops the battle at once.
    if (isGameLost(play)) return { local: { ...local, done: true }, passComplete: true };
    if (local.done) return { local, passComplete: true };
    if (local.beats.length > 0) return { local, passComplete: false };
    if (local.battle.node === "closed") {
      if (!local.applied) rewardHeroes(play, local);
      return { local: { ...local, applied: true, done: true }, passComplete: true };
    }
    offerBattle(local, ctx);
    return { local, passComplete: false };
  },
  exit: (local) => local.done || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    kind: local.battle.result?.kind ?? "game-lost",
  }),
};

type Parsed = { verb: string; parts: string[]; round: number };

const parse = (promptId: string): Parsed | null => {
  const parts = promptId.split("--");
  const verb = parts[0];
  const roundPart = parts.find((part) => /^r\d+$/.test(part));
  if (!verb || !roundPart) return null;
  return {
    verb,
    parts: parts.filter((part) => part !== verb && part !== roundPart),
    round: Number(roundPart.slice(1)),
  };
};

const holds = (local: BattleLocal, deviceId: string | undefined, heroId: string): boolean => {
  const hero = local.battle.heroes.find((row) => row.id === heroId);
  return Boolean(hero && deviceId && hero.deviceId === deviceId);
};

/**
 * One press on the battle's own buttons (action `battle`). A press that does not fit the step it
 * names is refused, not ignored: `refusal` carries the words, and the shell logs and tells the iPad.
 */
export const handleBattlePress = (
  local: BattleLocal,
  promptId: string,
  deviceId?: string,
): BattleLocal => {
  const press = parse(promptId);
  const s = local.battle;
  if (!press || press.round !== s.round)
    return refused(local, "That press is for a round the battle has moved past.");
  const play = playState();
  const ports = playPorts(play, s.seed);
  try {
    if (press.verb === "battle-choose") {
      const choice = press.parts[1];
      if (s.node !== "choice" || (choice !== "fight" && choice !== "retreat") || !deviceId) {
        return refused(local);
      }
      return change(local, choose(s, deviceId, choice, ports));
    }
    const heroId = press.parts[0];
    if (!heroId) return refused(local);
    if (press.verb === "battle-act") {
      const action = actionOf(press.parts[1] ?? "");
      if (!action || s.node !== "actions" || !holds(local, deviceId, heroId)) return refused(local);
      return change(local, pick(s, heroId, action, ports));
    }
    if (press.verb === "battle-cover") {
      const answer = press.parts[1];
      if (s.node !== "retreat-guard" || (answer !== "yes" && answer !== "no"))
        return refused(local);
      if (!holds(local, deviceId, heroId)) return refused(local);
      return change(local, coverRetreat(s, heroId, answer === "yes", ports));
    }
    if (press.verb === "battle-change") {
      if (s.node !== "actions" || !holds(local, deviceId, heroId)) return refused(local);
      return change(local, changePick(s, heroId));
    }
    if (press.verb === "battle-pickfor") {
      if (!deviceId) return refused(local);
      const next = pickFor(s, { deviceId, heroId }, ports);
      return next === s
        ? refused(local, "That Pick for is no longer offered.")
        : change(local, next);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return refused(local, detail.trim() === "" ? REFUSED : detail);
  }
  return refused(local);
};

const battleFrame = (stack: readonly { loopId: string; local: unknown }[]) =>
  stack.find((row) => row.loopId === BATTLE_LOOP_ID) as
    | { loopId: string; local: BattleLocal }
    | undefined;

/** The wait of the result beat on now, or null. The host runs it with the day's other waits. */
export const openBattleWait = (
  stack: readonly { loopId: string; local: unknown }[],
): BattleWait | null => {
  const beat = battleFrame(stack)?.local.beats[0];
  return beat && !beat.waitDone ? beat.wait : null;
};

/** Ends the open beat when `waitId` names it. False means nothing was open for it. */
export const endBattleWait = (
  stack: { loopId: string; local: unknown }[],
  waitId: string,
): boolean => {
  const frame = battleFrame(stack);
  const beat = frame?.local.beats[0];
  if (!frame || !beat || beat.waitDone || beat.wait.id !== waitId) return false;
  frame.local = { ...frame.local, beats: frame.local.beats.slice(1) };
  return true;
};

/** The words a refused press left on the battle frame, cleared once taken. */
export const takeBattleRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = battleFrame(stack);
  if (!frame?.local.refusal) return null;
  const words = frame.local.refusal;
  frame.local = { ...frame.local, refusal: null };
  return words;
};

/**
 * PT-20: the silence clock of the open action step, or null. The host times `silentSeconds`, from 0
 * at each action step and again at 0 after a Continue (Bob, 2026-11-14), and sends `battle-silent`.
 */
export const openBattleSilence = (
  stack: readonly { loopId: string; local: unknown }[],
): { key: string; seconds: number } | null => {
  const local = battleFrame(stack)?.local;
  if (!local || local.beats.length > 0 || local.battle.node !== "actions") return null;
  if (waitingFor(local.battle).length === 0) return null;
  return {
    key: `battle-${local.groupId}-r${local.battle.round}`,
    seconds: local.battle.tuning.silentSeatSeconds,
  };
};

/** The host's `battle-silent`: the step has been silent for the tuned seconds. False when stale. */
export const applyBattleSilence = (stack: LoopFrame[], key: string): boolean => {
  const frame = battleFrame(stack);
  const open = openBattleSilence(stack);
  if (!frame || !open || open.key !== key) return false;
  frame.local = {
    ...frame.local,
    battle: tick(frame.local.battle, open.seconds),
  };
  return true;
};

/** A Continue starts the silence clock at 0 and offers everything again (DEC-675, Bob 2026-11-14). */
export const restoreBattleFrame = (local: BattleLocal): BattleLocal => ({
  ...local,
  battle: { ...local.battle, silence: { elapsed: 0, paused: false } },
  refusal: null,
});

const PICK_LABEL: Record<string, string> = { attack: "Attack", guard: "Guard" };

const pickLabelOf = (hero: BattleHero, battle: BattleState): string | null => {
  const action = battle.picks[hero.id];
  if (!action) return null;
  if (action.kind === "spell") return SPELL_LABEL[action.spell];
  return PICK_LABEL[action.kind] ?? action.kind;
};

/** The battle as the board and the iPads read it. Null when the stack holds no battle. */
export const battleSceneOf = (
  play: PlayState,
  stack: readonly { loopId: string; local: unknown }[],
  nameOf: (heroId: string) => string,
): BattleScene | null => {
  const local = battleFrame(stack)?.local;
  if (!local) return null;
  const s = local.battle;
  const beat = local.beats[0] ?? null;
  const clock = ensureClock(play);
  const lastRow = (heroId: string) => local.last?.heroes.find((row) => row.heroId === heroId);
  const pickForOffers = offers(s).map((row) => ({
    heroId: row.heroId,
    name: nameOf(row.heroId),
    promptId: battlePickForPrompt(row.heroId, s.round),
    shownTo: s.heroes.filter((h) => row.shownOn.includes(h.deviceId)).map((h) => h.id),
  }));
  return {
    battleId: `${local.groupId}-day-${play.dayNumber}`,
    groupId: local.groupId,
    stage: beat
      ? "beat"
      : s.node === "closed"
        ? "closed"
        : s.node === "actions"
          ? "actions"
          : s.node === "retreat-guard"
            ? "retreat-guard"
            : "choice",
    round: s.round,
    canRetreat: s.canRetreat,
    guard: s.node === "retreat-guard" ? (s.retreatGuard ?? null) : null,
    foe: {
      id: s.foe.id,
      name: local.foeName,
      level: s.foe.level,
      wounds: s.foe.wounds,
      start: local.foeStart,
      traits: local.traits.slice(0, 2),
    },
    heroes: s.heroes.map((hero) => {
      const sheet = heroSheet(clock, hero.id);
      const advantages = sheet.advantages ?? [];
      const cursed = hero.cursed === true;
      const round = lastRow(hero.id);
      const split = countedAdvantages(advantages);
      return {
        heroId: hero.id,
        name: nameOf(hero.id),
        hp: { hp: hero.hp, max: hero.max },
        out: hero.out,
        corruptions: hero.corruptions,
        picked: Boolean(s.picks[hero.id]),
        pickLabel: pickLabelOf(hero, s),
        canGuard: hero.canGuard,
        spells: hero.spells.map((id) => ({
          id,
          label: SPELL_LABEL[id],
          used: hero.usedSpells.includes(id),
        })),
        cursed: cursed
          ? {
              total: advantages.length,
              limit: CURSED_ADVANTAGE_LIMIT,
              counted: round?.counted ?? split.counted.map((a) => a.id),
              dimmed: round?.dimmed ?? split.ignored.map((a) => a.id),
            }
          : null,
        marked: !hero.out && hero.corruptions === CORRUPTION_LOSS_LIMIT - 1,
      };
    }),
    waiting: waitingFor(s),
    choice: s.choice,
    warn: s.heroes
      .filter((hero) => !hero.out && hero.corruptions === CORRUPTION_LOSS_LIMIT - 1)
      .map((hero) => hero.id),
    pickFor: pickForOffers,
    beat: beat
      ? {
          kind: beat.kind,
          round: beat.round,
          heroId: beat.heroId,
          cut: beat.cut,
          hit: beat.hit,
          holdMs: beat.wait.maxMs,
          lineId: beat.wait.lineId,
        }
      : null,
    horn: s.horn,
    lastRound: local.last,
  };
};
