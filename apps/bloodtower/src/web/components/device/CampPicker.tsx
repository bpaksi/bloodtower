"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { CAMP_COPY, type CampScene } from "../board/EncampmentBoard.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the camp looks like on an iPad. A battle draws its own picker. */
export const CAMP_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "camp",
  "die",
  "pick",
] as const;
export const CAMP_PICKER_SCREEN = defineScreen({
  screen: "mec028-camp-picker",
  role: "device",
  variants: CAMP_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/CampPicker.tsx",
});

/** Every camp button rides the one action id: the prompt id says which. */
export const CAMP_ACTION_ID = "camp";

export const isCampButton = (action: DeviceView["actions"][number]): boolean =>
  action.actionId === CAMP_ACTION_ID;

/** The camp on the iPad, when this iPad is playing and a group is at one. */
export const campSceneFor = (view: DeviceView): CampScene | null =>
  view.screen === "play" ? (view.table?.camp ?? null) : null;

/**
 * MEC-028 on the acting group's iPad: each choice with its price and temper change, Calm them and
 * Leave; the die's face; and who takes what. The buttons are the host's offered actions, so a press
 * the host did not offer cannot be sent.
 */
export function CampPicker({
  view,
  camp,
  live,
  onAct,
}: {
  view: DeviceView;
  camp: CampScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => camp.heroIds.includes(hero.id));
  const meta = { view: camp.view, temper: camp.temper, heroes: view.heroes.length };
  const press = (promptId: string | null, label: string, kind: string, primary = false) => {
    const action = view.actions.find((row) => row.promptId === promptId);
    if (!action) return null;
    return (
      <button
        key={kind}
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-camp-press={kind}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        disabled={!live || !action.open}
        onClick={() => onAct(action.promptId, action.actionId)}
      >
        {label}
      </button>
    );
  };
  const head = (title: string) => (
    <FightHeading label={CAMP_COPY.label}>
      <h2 className="bt-title" data-fight-title="" data-camp-title="">
        {title}
      </h2>
    </FightHeading>
  );

  // The battle's picker draws itself; this one stays out of the way.
  if (camp.view === "battle") return null;
  const auto = camp.view === "hostile" || camp.view === "fled";
  if (!mine || auto) {
    return (
      <section
        {...screenMark(CAMP_PICKER_SCREEN, auto ? "see-board-auto" : "see-board", meta)}
        className="bt-tomb-picker"
        data-camp-picker="board"
      >
        {head(CAMP_COPY.seeBoard)}
        {auto ? <p className="text-center">{CAMP_COPY.auto}</p> : null}
      </section>
    );
  }
  if (camp.view === "die" && camp.die) {
    return (
      <section
        {...screenMark(CAMP_PICKER_SCREEN, "die", meta)}
        className="bt-tomb-picker"
        data-camp-picker="die"
      >
        {head(CAMP_COPY.dieTitle)}
        <p className="text-center">{camp.die.label}</p>
        {camp.die.faces.map(({ face, promptId }) =>
          press(promptId, CAMP_COPY.face(face, camp.die?.discounts === true), `face-${face}`),
        )}
      </section>
    );
  }
  if (camp.view === "pick" && camp.pick) {
    return (
      <section
        {...screenMark(CAMP_PICKER_SCREEN, "pick", meta)}
        className="bt-tomb-picker"
        data-camp-picker="pick"
      >
        {head(CAMP_COPY.pick(camp.pick.name))}
        {camp.pick.picks.map((pick) => press(pick.promptId, pick.name, `pick-${pick.heroId}`))}
      </section>
    );
  }
  return (
    <section
      {...screenMark(CAMP_PICKER_SCREEN, "camp", meta)}
      className="bt-tomb-picker"
      data-camp-picker="camp"
    >
      {head(CAMP_COPY.choose)}
      <p className="text-center" data-camp-picker-temper={camp.temper}>
        {CAMP_COPY.temper(camp.temper, camp.steps)}
      </p>
      {/* @bt-visual-ignore: what just happened, repeated from the TV */}
      {camp.note ? (
        <p className="text-center" data-camp-picker-note="">
          {CAMP_COPY.note[camp.note.kind](camp.note.name ?? "")}
        </p>
      ) : null}
      {camp.choices.map((choice) => (
        <div key={choice.id} className="bt-tomb-card" data-camp-choice={choice.id}>
          {/* The button carries the name; a blocked choice has none, so it is said here. */}
          {choice.blocked ? <p className="bt-label">{choice.label}</p> : null}
          <p className="bt-fight-note">{CAMP_COPY.choiceNote(choice)}</p>
          {choice.blocked ? (
            <p className="bt-fight-note" data-camp-blocked={choice.blocked}>
              {CAMP_COPY.blocked[choice.blocked]}
            </p>
          ) : (
            press(choice.promptId, choice.label, `choice-${choice.id}`, true)
          )}
        </div>
      ))}
      {/* @bt-visual-ignore: Calm them shows only while a hero holds an Advantage */}
      {camp.calm ? (
        <div className="bt-tomb-leave">
          {press(camp.calm, CAMP_COPY.calm, "calm")}
          <p className="bt-fight-note">{CAMP_COPY.calmNote}</p>
        </div>
      ) : null}
      <div className="bt-tomb-leave">
        {press(camp.leave, CAMP_COPY.leave, "leave")}
        <p className="bt-fight-note">{CAMP_COPY.leaveNote}</p>
      </div>
    </section>
  );
}
