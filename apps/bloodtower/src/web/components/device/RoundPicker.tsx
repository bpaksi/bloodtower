"use client";

import type { BattleScene, DeviceView } from "bloodtower-protocols";
import { useState } from "react";

type Offered = DeviceView["actions"][number];
type BattleHeroView = BattleScene["heroes"][number];

/** Copy table, C4/10 (Loremaster 2026-11-12; rows 29 and 30 filled 2026-11-15). Braces are filled in. */
export const ROUND_COPY = {
  round: (n: number) => `Round ${n}`,
  prompt: "Fight or Retreat?",
  fight: "Fight",
  retreat: "Retreat",
  attack: "Attack",
  cast: "Cast a spell",
  advantage: "Spend an Advantage",
  potion: "Drink a potion",
  guard: "Guard",
  changePick: "Change pick",
  back: "Back",
  summary: (hero: string, action: string) => `${hero}: ${action}`,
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

const find = (view: DeviceView, suffix: string): Offered | undefined =>
  view.actions.find((action) => isBattleButton(action) && action.promptId.endsWith(suffix));

/**
 * UI-027 on the iPad (C4/10). Step 1, the group: Fight or Retreat, the first press from any present
 * iPad decides. Step 2, each hero this iPad holds: Attack, Cast a spell, Spend an Advantage, Drink a
 * potion, Guard, all at once with the other iPads (Q-C4-16), and Change pick until the last hero has
 * picked (Q-C4-18). A hero sat out at 0 has no buttons. PT-20: after the silent seat's seconds, "Pick for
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
  const [casting, setCasting] = useState<string | null>(null);
  /** The hero whose Spend list is open. */
  const [spending, setSpending] = useState<string | null>(null);
  const mine = heldHeroes(view, scene);
  // The total is the spender's to see (DEC-410, DEC-461); the board shows it to the table.
  const total = mine.some((hero) => scene.spendTotal?.heroIds.includes(hero.heroId))
    ? scene.spendTotal
    : undefined;
  const press = (action: Offered) => (
    <button
      key={action.promptId}
      type="button"
      className="bt-secondary"
      data-prompt-id={action.promptId}
      data-action-id={action.actionId}
      data-action={action.actionId}
      disabled={!live || !action.open}
      onClick={() => onAct(action.promptId, action.actionId)}
    >
      {action.label}
    </button>
  );
  const dead = (label: string, key: string) => (
    <button key={key} type="button" className="bt-secondary" disabled data-battle-disabled={key}>
      {label}
    </button>
  );

  if (scene.beat !== null || scene.stage === "closed") {
    // A result shows on the board and moves on by itself: no choice to make (Copy `ipad.see-board`).
    // EV-05: an iPad whose press lost the race sees both buttons off and who won.
    const retreated = scene.choice === "retreat" && mine.length > 0;
    return (
      <section className="bt-round-picker" data-round-picker="beat">
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : null}
        <p data-see-board="">{ROUND_COPY.seeBoard}</p>
      </section>
    );
  }
  if (mine.length === 0) {
    return (
      <section className="bt-round-picker" data-round-picker="board">
        <p data-see-board="">{ROUND_COPY.seeBoard}</p>
      </section>
    );
  }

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
                className="bt-secondary"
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
    if (!guard || !mine.some((hero) => hero.heroId === guard.heroId)) {
      return (
        <section className="bt-round-picker" data-round-picker="board">
          <p data-see-board="">{ROUND_COPY.seeBoard}</p>
        </section>
      );
    }
    const yes = find(view, "--yes");
    const no = find(view, "--no");
    return (
      <section className="bt-round-picker" data-round-picker="retreat-guard">
        <h2 data-round-prompt="" data-retreat-guard={guard.heroId}>
          {ROUND_COPY.coverPrompt(guard.name)}
        </h2>
        {yes ? press(yes) : null}
        {no ? press(no) : null}
      </section>
    );
  }

  if (scene.stage === "choice") {
    const retreated = scene.choice === "retreat";
    const fight = find(view, "--fight");
    const retreat = find(view, "--retreat");
    return (
      <section className="bt-round-picker" data-round-picker="choice">
        <p className="bt-label" data-round-label="">
          {ROUND_COPY.round(scene.round + 1)}
        </p>
        <h2 data-round-prompt="">{ROUND_COPY.prompt}</h2>
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : (
          <>
            {fight ? press(fight) : dead(ROUND_COPY.fight, "fight")}
            {scene.canRetreat
              ? retreat
                ? press(retreat)
                : dead(ROUND_COPY.retreat, "retreat")
              : null}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="bt-round-picker" data-round-picker="actions">
      <p className="bt-label" data-round-label="">
        {ROUND_COPY.round(scene.round)}
      </p>
      {mine.map((hero) => {
        if (hero.out) {
          return (
            <div key={hero.heroId} data-sitting-out={hero.heroId}>
              <p data-ipad-sitting-out="">{ROUND_COPY.sittingOut}</p>
            </div>
          );
        }
        const prefix = `battle-act--${hero.heroId}--r${scene.round}--`;
        const act = (name: string) =>
          view.actions.find((row) => row.promptId === `${prefix}${name}`);
        const change = view.actions.find(
          (row) => row.promptId === `battle-change--${hero.heroId}--r${scene.round}`,
        );
        if (hero.picked) {
          return (
            <div key={hero.heroId} data-hero-picker={hero.heroId} data-picked="true">
              <h2>{hero.name}</h2>
              <p data-pick-summary="">{ROUND_COPY.summary(hero.name, hero.pickLabel ?? "")}</p>
              {change ? press(change) : null}
            </div>
          );
        }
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
        return (
          <div key={hero.heroId} data-hero-picker={hero.heroId}>
            <h2>{hero.name}</h2>
            {attack ? press(attack) : dead(ROUND_COPY.attack, "attack")}
            {casting === hero.heroId ? (
              <div data-spell-list="">
                {spells.map(({ spell, action }) =>
                  action ? press(action) : dead(spell.label, spell.id),
                )}
                <button type="button" className="bt-secondary" onClick={() => setCasting(null)}>
                  {ROUND_COPY.back}
                </button>
              </div>
            ) : spells.length > 0 ? (
              <button
                type="button"
                className="bt-secondary"
                data-battle-cast=""
                disabled={!live}
                onClick={() => setCasting(hero.heroId)}
              >
                {ROUND_COPY.cast}
              </button>
            ) : (
              dead(ROUND_COPY.cast, "cast")
            )}
            {cards.length === 0 ? (
              dead(ROUND_COPY.advantage, "advantage")
            ) : spending === hero.heroId ? (
              <div data-spend-list="">
                <p className="bt-label">{ROUND_COPY.advantage}</p>
                {cards.map(({ card, action }) => (
                  <div key={card.id} data-spend-row={card.id}>
                    <p data-spend-name="">{card.name}</p>
                    <p data-spend-wild="">{ROUND_COPY.spendWild(card.wild)}</p>
                    <button
                      type="button"
                      className="bt-primary"
                      data-prompt-id={action.promptId}
                      data-action-id={action.actionId}
                      data-action={action.actionId}
                      disabled={!live || !action.open}
                      onClick={() => {
                        setSpending(null);
                        onAct(action.promptId, action.actionId);
                      }}
                    >
                      {ROUND_COPY.spend}
                    </button>
                  </div>
                ))}
                <button type="button" className="bt-secondary" onClick={() => setSpending(null)}>
                  {ROUND_COPY.back}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="bt-secondary"
                data-battle-advantage=""
                disabled={!live}
                onClick={() => setSpending(hero.heroId)}
              >
                {ROUND_COPY.advantage}
              </button>
            )}
            {dead(ROUND_COPY.potion, "potion")}
            {guard ? press(guard) : dead(ROUND_COPY.guard, "guard")}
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
