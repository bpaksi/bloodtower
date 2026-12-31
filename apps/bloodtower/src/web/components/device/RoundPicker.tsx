"use client";

import type { BattleScene, DeviceView } from "bloodtower-protocols";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { BATTLE_TICK_COPY, isEndBeat } from "../../lib/battleEnd.ts";
import { REWARD_HELP_SCREEN, showsBattleEnd } from "./RewardTaker.tsx";
import { FightTowerMark } from "./TowerMark.tsx";

/** How long a newly asked hero's buttons hold, so a double tap cannot pick for them. */
const PICK_GUARD_MS = 500;

type Offered = DeviceView["actions"][number];
type BattleHeroView = BattleScene["heroes"][number];

/** Copy table, C4/10 (Loremaster 2026-11-12; rows 29 and 30 filled 2026-11-15). Braces are filled in. */
export const ROUND_COPY = {
  round: (n: number) => `Round ${n}`,
  warden: "The Warden",
  prompt: "Fight or Retreat?",
  fight: "Fight",
  retreat: "Retreat",
  attack: "Attack",
  strike: "Strike",
  cast: "Cast a spell",
  advantage: "Spend an Advantage",
  potion: "Drink a potion",
  guard: "Guard",
  changePick: "Change pick",
  /** UI-027 (#1398): a used spell keeps a compact tag; an action that can never apply is not drawn. */
  spent: (spell: string) => `${spell} spent`,
  /** The local preview under each action, from the Council of Four study (#1401, ruling 6a). */
  fightPlus: (fight: number) => `+${fight} fight`,
  guardNote: "Take the hit",
  /** DEC-122: Magic Missile is unlimited, so only the other two say "once". */
  cutNote: (cut: number, spell: string) =>
    spell === "magic_missile" ? `Cut ${cut}` : `Cut ${cut}, once`,
  odds: (odds: string) => `${odds} odds`,
  finisher: "Finisher",
  settled: "Spells finish it",
  wardStops: "Ward stops it",
  cursed: (limit: number, total: number) => `Cursed: ${limit} of ${total} count`,
  /** The Story board's own warning (`BattleScene.tsx`), beside the choice and on the hero (PT-17). */
  warning: (names: string) => `${names}: two corruptions. A third ends the game.`,
  hp: (hp: number, max: number) => `${hp} of ${max} HP`,
  back: "Back",
  summary: (hero: string, action: string) => `${hero}: ${action}`,
  /** #1190: what each way costs, beside its own press (DEC-703, DEC-313). */
  fightNote: "Win to cut its strength. Lose, and it hits back.",
  retreatNote: "It strikes once more as you go, and may return stronger.",
  sittingOut: "You are sitting out this battle. Watch the board.",
  groupChoseRetreat: "The group chose Retreat.",
  seeBoard: "See the Story board.",
  pickFor: (hero: string) => `Pick for ${hero}`,
  pickForNote: "Sets Guard, or a normal attack if they cannot Guard.",
  // DEC-680: `ipad.cover.prompt` (packs/base/COPY-battle-and-quest.md).
  coverPrompt: (hero: string) => `Does ${hero} cover the retreat?`,
  // C4/10 mockup `#spend` (DEC-461): the Spend list's row, its button and the round total.
  spend: "Spend",
  spendWild: (wild: number) => `+${wild} Wild this round`,
  roundTotal: "Round total",
  total: (fight: number, wild: number) => `${fight} + ${wild} Wild`,
} as const;

/** Every battle button rides the one action id (C4/10): the prompt id says which. */
export const BATTLE_ACTION_ID = "battle";

export const isBattleButton = (action: Offered): boolean => action.actionId === BATTLE_ACTION_ID;

/** The battle on the iPad, when this iPad is playing and a battle runs. */
export const battleSceneFor = (view: DeviceView): BattleScene | null =>
  view.screen === "play" ? (view.table?.battle ?? null) : null;

/** The iPad holds this hero of the battle (DEC-019: only a holder answers for them). */
const heldHeroes = (view: DeviceView, scene: BattleScene): BattleHeroView[] =>
  scene.heroes.filter((hero) => view.heroes.some((held) => held.id === hero.heroId));

/** True when this iPad shows the round picker's own states, not the beat's "See the Story board." */
export const showsRoundPicker = (view: DeviceView, scene: BattleScene): boolean =>
  scene.beat === null && scene.stage !== "closed" && heldHeroes(view, scene).length > 0;

/** C5/08: the help sheet of every state of The Warden's battle (Copy `help.boss-screen`). */
export const BOSS_HELP_SCREEN = "boss-screen";

/**
 * The help sheet of the battle on this iPad: C4/11's for its close, The Warden's own for every other
 * state of his battle (C5/08), else the picker's while this iPad has a choice, the board's after.
 */
export const battleHelpFor = (view: DeviceView, scene: BattleScene): string =>
  showsBattleEnd(scene)
    ? REWARD_HELP_SCREEN
    : scene.foe.boss
      ? BOSS_HELP_SCREEN
      : showsRoundPicker(view, scene)
        ? "round-picker"
        : "battle-board";

const find = (view: DeviceView, suffix: string): Offered | undefined =>
  view.actions.find((action) => isBattleButton(action) && action.promptId.endsWith(suffix));

type SpellId = BattleHeroView["spells"][number]["id"];

/** What a hero would do this round, were that button pressed. */
export type Candidate =
  | { kind: "attack" }
  | { kind: "guard" }
  | { kind: "spell"; spell: SpellId }
  | { kind: "spend"; wild: number };

/**
 * `finisher`: this press is what fells the foe. `settled`: the casts already committed fell it, so
 * nothing this hero presses brings a roll (DEC-643) and no odds are said.
 */
export type Preview = {
  finisher: boolean;
  settled: boolean;
  ward: boolean;
  odds: BattleScene["odds"] | null;
};

/**
 * The round as it would stand if `heroId` pressed `candidate`, over the picks the host already has:
 * the engine's own sums (`roundActiveStrength`, `roundOdds` DEC-701, the Ward DEC-908, Colossus
 * DEC-655) on the numbers the host sends. It reads only, so the TV's odds move on a committed pick and
 * not before. A number the host did not send leaves the odds unsaid, never guessed.
 */
export const previewPick = (scene: BattleScene, heroId: string, candidate: Candidate): Preview => {
  const standing = scene.heroes.filter((hero) => !hero.out);
  const cuts: { heroId: string; cut: number }[] = [];
  let strength: number | null = 0;
  for (const hero of standing) {
    const mine = hero.heroId === heroId;
    const kind = mine ? candidate.kind : hero.picked ? hero.pickKind : "attack";
    if (kind === "attack") {
      strength = strength === null || hero.fight === undefined ? null : strength + hero.fight;
    } else if (kind === "spend") {
      const wild = mine && candidate.kind === "spend" ? candidate.wild : hero.pickWild;
      strength = strength === null || wild === undefined ? null : strength + wild;
    } else if (kind === "spell") {
      const spell =
        mine && candidate.kind === "spell"
          ? candidate.spell
          : hero.spells.find((row) => row.label === hero.pickLabel)?.id;
      const cut = spell ? scene.spellCuts?.[spell] : undefined;
      if (cut !== undefined) cuts.push({ heroId: hero.heroId, cut });
    } else if (kind !== "guard") {
      strength = null;
    }
  }
  const all = spellTotal(scene, cuts);
  const others = spellTotal(
    scene,
    cuts.filter((row) => row.heroId !== heroId),
  );
  const fells = (total: number) => total > 0 && total >= scene.foe.wounds;
  const settled = fells(others.total);
  const tuning = scene.oddsTuning;
  let odds: Preview["odds"] = null;
  if (tuning && strength !== null) {
    const against = (scene.foe.level * standing.length) / tuning.heroesDivisor;
    const raw = strength + against > 0 ? strength / (strength + against) : tuning.minPercent / 100;
    const chance = Math.min(tuning.maxPercent / 100, Math.max(tuning.minPercent / 100, raw));
    odds = chance < tuning.grimMax ? "Grim" : chance < tuning.evenMax ? "Even" : "Good";
  }
  return {
    finisher: !settled && fells(all.total),
    settled,
    ward: candidate.kind === "spell" && all.warded === heroId,
    odds: settled ? null : odds,
  };
};

/** The wounds these casts cut, and whose the Ward stops (DEC-908, DEC-655). */
const spellTotal = (scene: BattleScene, cuts: { heroId: string; cut: number }[]) => {
  // DEC-908: the Ward cancels the weakest spell once, a tie going to the first in seat order.
  let left = cuts;
  let warded: string | null = null;
  if (scene.foe.ward && !scene.foe.wardUsed && cuts.length > 0) {
    const weakest = Math.min(...cuts.map((row) => row.cut));
    const stopped = cuts.find((row) => row.cut === weakest);
    warded = stopped?.heroId ?? null;
    left = cuts.filter((row) => row !== stopped);
  }
  const total = left.reduce(
    (sum, row) => sum + (scene.foe.colossus ? Math.floor(row.cut / 2) : row.cut),
    0,
  );
  return { total, warded };
};

export type Viewport = { width: number; height: number };

/**
 * #1467: wide enough for two buttons to a row, too short for one hero's buttons in a column (an iPad
 * on its side, up to the 11 inch ones). The page then draws as the hands do: no tower, two to a row.
 */
export const isShortWide = ({ width, height }: Viewport): boolean =>
  width >= 700 && height < 900 && width > height;

/** The heights a hand is made of, in CSS pixels, as the iPad draws them with its full-size buttons. */
const HAND = { head: 90, buttonRow: 115, line: 40 } as const;
/** The round's head, the corners and toolbar, and room for one Pick for under the hands. */
const AROUND_HANDS = 365;

/**
 * Ruling 6a (#1401): a shared iPad keeps every hand at once while the screen can hold them, two
 * hands and two buttons to a row. A smaller screen asks one hero at a time. The sum reads what each
 * hand holds, so four short hands fit a screen that four full ones would not.
 */
export const handsFit = (heroes: BattleHeroView[], { width, height }: Viewport): boolean => {
  if (heroes.length < 2 || heroes.length > 4 || width < 700) return false;
  const tall = heroes.map((hero) => {
    const buttons = [
      true,
      hero.spells.some((spell) => !spell.used),
      (hero.spendable?.length ?? 0) > 0,
      hero.canGuard,
    ].filter(Boolean).length;
    const lines = (hero.marked ? 1 : 0) + hero.spells.filter((spell) => spell.used).length;
    return HAND.head + HAND.buttonRow * Math.ceil(buttons / 2) + HAND.line * lines;
  });
  const rows = [tall.slice(0, 2), tall.slice(2)].filter((row) => row.length > 0);
  return height >= AROUND_HANDS + rows.reduce((sum, row) => sum + Math.max(...row), 0);
};

/** A spell or Spend list the player opened, and the pick it belongs to. */
export type OpenList = {
  kind: "cast" | "spend";
  heroId: string;
  battleId: string;
  round: number;
};

/** The list, while its hero still has that round's pick to make; else null. */
export const liveList = (list: OpenList | null, scene: BattleScene): OpenList | null =>
  list &&
  list.battleId === scene.battleId &&
  list.round === scene.round &&
  scene.stage === "actions" &&
  scene.beat === null &&
  scene.heroes.some((hero) => hero.heroId === list.heroId && !hero.out && !hero.picked)
    ? list
    : null;

/** An iPad held upright, for a render with no window (the server, a unit test). */
const UPRIGHT_IPAD = "768x1024";

const watchViewport = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

const useViewport = (): Viewport => {
  const size = useSyncExternalStore(
    watchViewport,
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => UPRIGHT_IPAD,
  );
  const [width = 0, height = 0] = size.split("x").map(Number);
  return { width, height };
};

/**
 * A button that takes the place of the one just pressed holds for a moment (#673): a double tap
 * would otherwise undo the pick it made.
 */
function ChangePick({
  live,
  children,
}: {
  live: boolean;
  children: (ready: boolean) => ReactNode;
}) {
  const [held, setHeld] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(false), PICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  return children(live && !held);
}

/**
 * Strike takes the place of the last pick's button, so it holds for a moment (#673): a double tap
 * on that pick must not resolve the round.
 */
function StrikeButton({
  action,
  live,
  onAct,
}: {
  action: Offered;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  return (
    <ChangePick live={live}>
      {(ready) => (
        <button
          type="button"
          className="bt-primary"
          data-strike=""
          data-prompt-id={action.promptId}
          data-action-id={action.actionId}
          data-action={action.actionId}
          disabled={!ready || !action.open}
          onClick={() => onAct(action.promptId, action.actionId)}
        >
          {ROUND_COPY.strike}
        </button>
      )}
    </ChangePick>
  );
}

/** One line of a preview, the words that matter first. */
const previewLine = (lead: string | null, preview: Preview): string =>
  [
    preview.ward ? ROUND_COPY.wardStops : lead,
    preview.finisher
      ? ROUND_COPY.finisher
      : preview.settled
        ? ROUND_COPY.settled
        : preview.odds
          ? ROUND_COPY.odds(preview.odds)
          : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

/**
 * UI-027 on the iPad (C4/10). Step 1, the group: Fight or Retreat, the first press from any present
 * iPad decides. Step 2, each hero this iPad holds: Attack, Cast a spell, Spend an Advantage, Drink a
 * potion, Guard, all at once with the other iPads (Q-C4-16), and Change pick until the last hero has
 * picked (Q-C4-18). A shared iPad draws its heroes' hands at once while they fit (ruling 6a), else one
 * hero at a time. A hero sat out at 0 has no buttons. PT-20: after the silent seat's seconds, "Pick for
 * <hero>" for a hero who has not picked, on every other iPad of the group, round pick only.
 * The buttons are the host's offered actions, so a press the host did not offer cannot be sent.
 */
export function RoundPicker({
  view,
  scene,
  live,
  onAct,
}: {
  view: DeviceView;
  scene: BattleScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  /** The open spell or Spend list, for one hero's pick of one round. */
  const [open, setOpen] = useState<OpenList | null>(null);
  const mine = heldHeroes(view, scene);
  const standing = mine.filter((hero) => !hero.out);
  const unpicked = standing.filter((hero) => !hero.picked);
  // An open list keeps its own hero's page, until that hero has picked.
  // A list whose hero has picked (their own press or Pick for), or whose round has gone, is shut.
  const list = liveList(open, scene);
  if (list !== open) setOpen(list);
  const listed = unpicked.find((hero) => hero.heroId === list?.heroId);
  const openList = (kind: OpenList["kind"], heroId: string) =>
    setOpen({ kind, heroId, battleId: scene.battleId, round: scene.round });
  const current = listed ?? unpicked[0];
  // #673: the next hero's buttons take the place of the last one's, so they hold for a moment and
  // a second tap meant for the hero before picks nobody.
  // Ruling 6a: every hand at once while the screen holds them; an open list takes one hero's page.
  const viewport = useViewport();
  const hands =
    listed === undefined &&
    scene.stage === "actions" &&
    scene.beat === null &&
    handsFit(standing, viewport);
  const tight = !hands && scene.stage === "actions" && scene.beat === null && isShortWide(viewport);
  const twoToARow = hands || tight;
  // A button left alone on the last row takes the whole of it, on the one-hero page.
  const rows = `grid grid-cols-2 gap-2 [&>button]:px-1!${
    tight ? " [&>button:last-child:nth-child(odd)]:col-span-2" : ""
  }`;
  const asked = hands ? null : (current?.heroId ?? null);
  const [armedFor, setArmedFor] = useState(asked);
  useEffect(() => {
    if (armedFor === asked) return;
    const timer = setTimeout(() => setArmedFor(asked), PICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [armedFor, asked]);
  // A pick made from a list puts other heroes' buttons where it was: they hold too.
  const [closedList, setClosedList] = useState(false);
  useEffect(() => {
    if (!closedList) return;
    const timer = setTimeout(() => setClosedList(false), PICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [closedList]);
  const ready = live && armedFor === asked && !closedList;
  // The total is the spender's to see (DEC-410, DEC-461); the board shows it to the table.
  const total = mine.some((hero) => scene.spendTotal?.heroIds.includes(hero.heroId))
    ? scene.spendTotal
    : undefined;
  const press = (
    action: Offered,
    primary = false,
    enabled = live,
    note?: string,
    onPress?: () => void,
  ) => (
    <button
      key={action.promptId}
      type="button"
      className={primary ? "bt-primary" : "bt-secondary"}
      data-prompt-id={action.promptId}
      data-action-id={action.actionId}
      data-action={action.actionId}
      disabled={!enabled || !action.open}
      onClick={() => {
        onPress?.();
        onAct(action.promptId, action.actionId);
      }}
    >
      {noted(action.label, note)}
    </button>
  );
  const noted = (label: string, note?: string) =>
    note ? (
      <span className="flex flex-col items-center">
        <span>{label}</span>
        <small className="text-balance text-sm font-medium tracking-normal" data-battle-preview="">
          {note}
        </small>
      </span>
    ) : (
      label
    );
  const dead = (label: string, key: string) => (
    <button key={key} type="button" className="bt-secondary" disabled data-battle-disabled={key}>
      {label}
    </button>
  );

  /**
   * The head the mockups draw: the round, the tower, then the state's title. `See the Story board.`
   * over a result has no round: the mockups' label is empty there.
   */
  const head = (round: number | null, title?: ReactNode) => (
    <div className="flex flex-col items-center gap-2 text-center" data-fight-heading="">
      {round === null ? (
        <p className="bt-label" data-fight-label="" aria-hidden="true" />
      ) : scene.foe.boss ? (
        // C5/08 Copy `ipad.warden`: his battle is headed with his name, not the round.
        <p className="bt-label" data-fight-label="">
          {ROUND_COPY.warden}
        </p>
      ) : (
        <p className="bt-label" data-round-label="" data-fight-label="">
          {ROUND_COPY.round(round)}
        </p>
      )}
      {twoToARow ? null : <FightTowerMark />}
      {title}
    </div>
  );
  const seeBoard = (
    <h2 className="bt-title" data-fight-title="" data-see-board="">
      {ROUND_COPY.seeBoard}
    </h2>
  );
  const board = (
    <section className="bt-round-picker" data-round-picker="board">
      {head(Math.max(1, scene.round), seeBoard)}
    </section>
  );

  if (scene.beat !== null || scene.stage === "closed") {
    // A result shows on the board and moves on by itself: no choice to make (Copy `ipad.see-board`).
    // EV-05: an iPad whose press lost the race sees both buttons off and who won.
    const retreated = scene.choice === "retreat" && mine.length > 0;
    // A result moves on by itself and says so (mockup `#round-won`); a C4/11 close has its own tick.
    const movesOn = !retreated && scene.beat !== null && !isEndBeat(scene.beat.kind);
    return (
      <section className="bt-round-picker" data-round-picker="beat">
        {head(movesOn ? null : Math.max(1, scene.beat?.round ?? scene.round), seeBoard)}
        {movesOn ? (
          <div className="bt-round-tick">
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" className="bt-round-tick__next" />
            <span data-battle-tick="">{BATTLE_TICK_COPY}</span>
          </div>
        ) : null}
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : null}
      </section>
    );
  }
  if (mine.length === 0) return board;

  const pickFor = scene.pickFor.filter((offer) =>
    offer.shownTo.some((heroId) => mine.some((hero) => hero.heroId === heroId)),
  );
  const pickForButtons =
    pickFor.length > 0 ? (
      <div className="bt-round-pickfor" data-pick-for-list="">
        {pickFor.map((offer) => {
          const action = view.actions.find((row) => row.promptId === offer.promptId);
          return (
            <div key={offer.promptId}>
              <button
                type="button"
                className="bt-primary"
                data-pick-for={offer.heroId}
                data-prompt-id={offer.promptId}
                data-action-id={BATTLE_ACTION_ID}
                data-action={BATTLE_ACTION_ID}
                disabled={!live || !action?.open}
                onClick={() => onAct(offer.promptId, BATTLE_ACTION_ID)}
              >
                {ROUND_COPY.pickFor(offer.name)}
              </button>
              <p data-pick-note="">{ROUND_COPY.pickForNote}</p>
            </div>
          );
        })}
      </div>
    ) : null;

  if (scene.stage === "retreat-guard") {
    // DEC-680, UI-027: the guard is asked, on their own iPad, before the retreat result.
    const guard = scene.heroes.find((hero) => hero.heroId === scene.guard);
    if (!guard || !mine.some((hero) => hero.heroId === guard.heroId)) return board;
    const yes = find(view, "--yes");
    const no = find(view, "--no");
    return (
      <section className="bt-round-picker" data-round-picker="retreat-guard">
        {head(
          Math.max(1, scene.round),
          <h2
            className="bt-title"
            data-fight-title=""
            data-round-prompt=""
            data-retreat-guard={guard.heroId}
          >
            {ROUND_COPY.coverPrompt(guard.name)}
          </h2>,
        )}
        {yes ? press(yes, true) : null}
        {no ? press(no) : null}
      </section>
    );
  }

  if (scene.stage === "strike") {
    // DEC-331, DEC-560: Strike for the last picker, then every standing hero; the picks stay up.
    const action = view.actions.find((row) => row.promptId === scene.strike?.promptId);
    const shown = scene.strike?.shownTo.some((id) => mine.some((hero) => hero.heroId === id));
    return (
      <section className="bt-round-picker" data-round-picker="strike">
        {head(
          scene.round,
          shown ? undefined : (
            <h2 className="bt-title" data-fight-title="" data-see-board="">
              {ROUND_COPY.seeBoard}
            </h2>
          ),
        )}
        {mine
          .filter((hero) => !hero.out)
          .map((hero) => (
            <p key={hero.heroId} data-pick-summary="" data-hero-picker={hero.heroId}>
              {ROUND_COPY.summary(hero.name, hero.pickLabel ?? "")}
            </p>
          ))}
        {mine
          .filter((hero) => hero.out)
          .map((hero) => (
            <div key={hero.heroId} data-sitting-out={hero.heroId}>
              <p className="text-center" data-ipad-sitting-out="">
                {ROUND_COPY.sittingOut}
              </p>
            </div>
          ))}
        {shown && action ? <StrikeButton action={action} live={live} onAct={onAct} /> : null}
      </section>
    );
  }

  if (scene.stage === "choice") {
    const marked = scene.heroes
      .filter((hero) => scene.warn.includes(hero.heroId))
      .map((hero) => hero.name);
    const retreated = scene.choice === "retreat";
    const fight = find(view, "--fight");
    const retreat = find(view, "--retreat");
    return (
      <section className="bt-round-picker" data-round-picker="choice">
        {head(
          scene.round + 1,
          <h2 className="bt-title" data-fight-title="" data-round-prompt="">
            {ROUND_COPY.prompt}
          </h2>,
        )}
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : (
          <>
            {fight ? press(fight, true) : dead(ROUND_COPY.fight, "fight")}
            <p className="bt-fight-note">{ROUND_COPY.fightNote}</p>
            {scene.canRetreat ? (
              <>
                {retreat ? press(retreat) : dead(ROUND_COPY.retreat, "retreat")}
                <p className="bt-fight-note">{ROUND_COPY.retreatNote}</p>
              </>
            ) : null}
            {marked.length > 0 ? (
              <p className="bt-fight-note" data-corruption-warning="">
                {ROUND_COPY.warning(marked.join(", "))}
              </p>
            ) : null}
          </>
        )}
      </section>
    );
  }

  const changeOf = (heroId: string) =>
    view.actions.find((row) => row.promptId === `battle-change--${heroId}--r${scene.round}`);
  /**
   * One hero's actions. An action that can never apply to them is not drawn (UI-027, #1398); in a
   * hand they sit two to a row, so four hands fit the page.
   */
  const actionsOf = (hero: BattleHeroView) => {
    const prefix = `battle-act--${hero.heroId}--r${scene.round}--`;
    const act = (name: string) => view.actions.find((row) => row.promptId === `${prefix}${name}`);
    const note = (lead: string | null, candidate: Candidate) =>
      previewLine(lead, previewPick(scene, hero.heroId, candidate)) || undefined;
    const attack = act("attack");
    const guard = act("guard");
    // DEC-461, DEC-922: the one-use cards the host offers this hero to spend, as a list.
    const cards = (hero.spendable ?? []).flatMap((card) => {
      const action = act(`spend-${card.id}`);
      return action ? [{ card, action }] : [];
    });
    const spells = hero.spells
      .filter((spell) => !spell.used)
      .map((spell) => ({ spell, action: act(`spell-${spell.id}`) }));
    const spent = hero.spells.filter((spell) => spell.used);
    const spellNote = (spell: SpellId) => {
      const cut = scene.spellCuts?.[spell];
      return note(cut === undefined ? null : ROUND_COPY.cutNote(cut, spell), {
        kind: "spell",
        spell,
      });
    };
    /** Cast a spell speaks for its list: a killing spell first, then the Ward, then the first. */
    const castNote = () => {
      const rows = spells.map(({ spell }) => ({
        spell: spell.id,
        preview: previewPick(scene, hero.heroId, { kind: "spell", spell: spell.id }),
      }));
      const best =
        rows.find((row) => row.preview.finisher) ??
        rows.find((row) => !row.preview.ward) ??
        rows[0];
      return best ? previewLine(null, best.preview) || undefined : undefined;
    };
    const [only] = cards.length === 1 ? cards : [];
    const showing = list?.heroId === hero.heroId ? list.kind : null;
    const cursed = hero.cursed && hero.cursed.total > hero.cursed.limit ? hero.cursed : null;
    return (
      <div key={hero.heroId} className="bt-round-hero" data-hero-picker={hero.heroId}>
        <h2
          className={hands ? "text-center text-2xl" : "bt-title"}
          data-fight-title={hands ? undefined : ""}
        >
          {hero.name}
        </h2>
        <p className="m-0 text-center text-base" data-hero-state="">
          {ROUND_COPY.hp(hero.hp.hp, hero.hp.max)}
          {cursed ? (
            <span data-cursed-count="">
              {" · "}
              {ROUND_COPY.cursed(cursed.limit, cursed.total)}
            </span>
          ) : null}
        </p>
        {hero.marked ? (
          <p className="m-0 text-center text-base" data-corruption-warning="">
            {ROUND_COPY.warning(hero.name)}
          </p>
        ) : null}
        {showing === "cast" ? (
          <div className={tight ? rows : "bt-round-hero"} data-spell-list="">
            {spells.map(({ spell, action }) =>
              action
                ? press(action, false, ready, spellNote(spell.id), () => {
                    setOpen(null);
                    setClosedList(true);
                  })
                : dead(spell.label, spell.id),
            )}
            <button type="button" className="bt-secondary" onClick={() => setOpen(null)}>
              {ROUND_COPY.back}
            </button>
          </div>
        ) : showing === "spend" ? (
          <div className="bt-round-hero" data-spend-list="">
            <p className="bt-label">{ROUND_COPY.advantage}</p>
            {cards.map(({ card, action }) => (
              <div key={card.id} data-spend-row={card.id}>
                <p data-spend-name="">{card.name}</p>
                <p data-spend-wild="">{ROUND_COPY.spendWild(card.wild)}</p>
                <p data-battle-preview="">{note(null, { kind: "spend", wild: card.wild })}</p>
                <button
                  type="button"
                  className="bt-primary"
                  data-prompt-id={action.promptId}
                  data-action-id={action.actionId}
                  data-action={action.actionId}
                  disabled={!ready || !action.open}
                  onClick={() => {
                    setOpen(null);
                    setClosedList(true);
                    onAct(action.promptId, action.actionId);
                  }}
                >
                  {ROUND_COPY.spend}
                </button>
              </div>
            ))}
            <button type="button" className="bt-secondary" onClick={() => setOpen(null)}>
              {ROUND_COPY.back}
            </button>
          </div>
        ) : (
          <div className={twoToARow ? rows : "bt-round-hero"} data-battle-actions="">
            {attack
              ? press(
                  attack,
                  false,
                  ready,
                  note(hero.fight === undefined ? null : ROUND_COPY.fightPlus(hero.fight), {
                    kind: "attack",
                  }),
                )
              : dead(ROUND_COPY.attack, "attack")}
            {spells.length > 0 ? (
              <button
                type="button"
                className="bt-secondary"
                data-battle-cast=""
                disabled={!ready}
                onClick={() => openList("cast", hero.heroId)}
              >
                {noted(ROUND_COPY.cast, castNote())}
              </button>
            ) : null}
            {cards.length > 0 ? (
              <button
                type="button"
                className="bt-secondary"
                data-battle-advantage=""
                disabled={!ready}
                onClick={() => openList("spend", hero.heroId)}
              >
                {noted(
                  ROUND_COPY.advantage,
                  only
                    ? note(ROUND_COPY.spendWild(only.card.wild).replace(" this round", ""), {
                        kind: "spend",
                        wild: only.card.wild,
                      })
                    : undefined,
                )}
              </button>
            ) : null}
            {hero.canGuard
              ? guard
                ? press(guard, false, ready, note(ROUND_COPY.guardNote, { kind: "guard" }))
                : dead(ROUND_COPY.guard, "guard")
              : null}
          </div>
        )}
        {spent.map((spell) => (
          <p key={spell.id} className="m-0 text-center text-base italic" data-spent-tag={spell.id}>
            {ROUND_COPY.spent(spell.label)}
          </p>
        ))}
      </div>
    );
  };
  const picked = standing.filter((hero) => hero.picked);
  const sittingOut = mine.filter((hero) => hero.out);
  // With nobody left to ask here, each pick is a title, as the mockup's `#pick-for` draws "Hero A: Attack".
  const alone = !hands && !current && picked.length > 0;

  return (
    <section className="bt-round-picker" data-round-picker="actions">
      {head(scene.round)}
      {hands ? (
        <div className="grid grid-cols-2 items-start gap-x-4 gap-y-3" data-hands="">
          {standing.map((hero) => {
            if (!hero.picked) return actionsOf(hero);
            const change = changeOf(hero.heroId);
            return (
              <div
                key={hero.heroId}
                className="bt-round-hero"
                data-hero-picker={hero.heroId}
                data-picked="true"
              >
                <h2 className="text-center text-2xl">{hero.name}</h2>
                <p className="m-0 text-center text-xl" data-pick-summary="">
                  {ROUND_COPY.summary(hero.name, hero.pickLabel ?? "")}
                </p>
                {change ? (
                  <ChangePick live={live}>{(ok) => press(change, false, ok)}</ChangePick>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : current ? (
        actionsOf(current)
      ) : null}
      {(hands ? [] : picked).map((hero) => {
        const change = changeOf(hero.heroId);
        return (
          <div
            key={hero.heroId}
            className={alone ? "bt-round-hero" : "bt-round-picked"}
            data-hero-picker={hero.heroId}
            data-picked="true"
          >
            <p
              className={alone ? "bt-title text-center" : undefined}
              data-fight-title={alone ? "" : undefined}
              data-pick-summary=""
            >
              {ROUND_COPY.summary(hero.name, hero.pickLabel ?? "")}
            </p>
            {change ? press(change) : null}
          </div>
        );
      })}
      {sittingOut.map((hero) => {
        const only = !current && picked.length === 0 && sittingOut.length === 1;
        return (
          <div key={hero.heroId} data-sitting-out={hero.heroId}>
            <p
              className={only ? "bt-title text-center" : "text-center"}
              data-fight-title={only ? "" : undefined}
              data-ipad-sitting-out=""
            >
              {ROUND_COPY.sittingOut}
            </p>
          </div>
        );
      })}
      {total ? (
        <div data-round-total="">
          <p className="bt-label">{ROUND_COPY.roundTotal}</p>
          <p>{ROUND_COPY.total(total.fight, total.wild)}</p>
        </div>
      ) : null}
      {pickForButtons}
    </section>
  );
}

/** The sat-out hero's iPad still shows Pick for (EV-13): the buttons draw under the sitting-out line. */
export const pickForOnly = (view: DeviceView, scene: BattleScene): boolean =>
  heldHeroes(view, scene).every((hero) => hero.out);
