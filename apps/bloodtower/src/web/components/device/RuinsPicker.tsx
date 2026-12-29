"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { RUINS_COPY, type RuinsScene } from "../board/RuinsBoard.tsx";
import { dungeonPresses } from "./dungeonPress.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the ruins look like on an iPad. */
export const RUINS_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "ruins",
  "answer",
  "choose-hero",
  "wake",
  "woken",
] as const;
export const RUINS_PICKER_SCREEN = defineScreen({
  screen: "mec030-ruins-picker",
  role: "device",
  variants: RUINS_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/RuinsPicker.tsx",
});

export const RUINS_ACTION_ID = "ruins";

export const isRuinsButton = (action: DeviceView["actions"][number]): boolean =>
  action.actionId === RUINS_ACTION_ID;

/** The ruins on the iPad, when this iPad is playing and a group is in one. */
export const ruinsSceneFor = (view: DeviceView): RuinsScene | null =>
  view.screen === "play" ? (view.table?.ruins ?? null) : null;

/**
 * MEC-030 on the acting group's iPad: search a point, try an answer, buy a hint or leave; the
 * dials or the names; who a pit or a mark takes; and the vault's two presses.
 */
export function RuinsPicker({
  view,
  ruins,
  live,
  onAct,
}: {
  view: DeviceView;
  ruins: RuinsScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => ruins.heroIds.includes(hero.id));
  const meta = { view: ruins.view, tries: ruins.tries, heroes: view.heroes.length };
  const press = dungeonPresses(view, live, onAct, "data-ruins-press");
  const head = (title: string) => (
    <FightHeading label={RUINS_COPY.label}>
      <h2 className="bt-title" data-fight-title="" data-ruins-title="">
        {title}
      </h2>
    </FightHeading>
  );
  const page = (variant: (typeof RUINS_PICKER_VISUAL_STATES)[number]) => ({
    ...screenMark(RUINS_PICKER_SCREEN, variant, meta),
    className: "bt-tomb-picker",
    "data-ruins-picker": variant,
  });
  const auto = ruins.view === "trap" || ruins.view === "wrong" || ruins.view === "open";

  if (!mine || auto) {
    return (
      <section {...page(auto ? "see-board-auto" : "see-board")}>
        {head(RUINS_COPY.seeBoard)}
        {auto ? <p className="text-center">{RUINS_COPY.auto}</p> : null}
      </section>
    );
  }
  if (ruins.view === "victim" || ruins.view === "corrupt" || ruins.view === "pick") {
    const title =
      ruins.view === "victim"
        ? RUINS_COPY.victim
        : ruins.view === "corrupt"
          ? RUINS_COPY.corrupt
          : RUINS_COPY.pick(ruins.item ?? "unavailable");
    return (
      <section {...page("choose-hero")}>
        {head(title)}
        {ruins.picks.map((pick) => press(pick.promptId, pick.name, `hero-${pick.heroId}`))}
      </section>
    );
  }
  if (ruins.view === "answer") {
    return (
      <section {...page("answer")}>
        {head(RUINS_COPY.answer)}
        {ruins.dials.map((dial, at) => (
          <div key={RUINS_COPY.dial[at]} className="bt-tomb-card" data-ruins-dial={at}>
            <p className="bt-label">
              {RUINS_COPY.dial[at]}: {dial.chosen ?? "?"}
            </p>
            <div className="bt-dungeon-grid">
              {dial.symbols.map((symbol) =>
                press(symbol.promptId, symbol.name, `dial-${at}-${symbol.id}`, symbol.chosen),
              )}
            </div>
          </div>
        ))}
        {ruins.candidates.length > 0 ? (
          <div className="bt-dungeon-grid">
            {ruins.candidates.map((candidate) =>
              press(candidate.promptId, candidate.name, `name-${candidate.id}`, candidate.chosen),
            )}
          </div>
        ) : null}
        {press(ruins.submit, RUINS_COPY.submit, "submit", true)}
        <p className="bt-fight-note">{RUINS_COPY.submitNote}</p>
        <div className="bt-tomb-leave">{press(ruins.back, RUINS_COPY.back, "back")}</div>
      </section>
    );
  }
  if (ruins.view === "wake") {
    return (
      <section {...page("wake")}>
        {head(RUINS_COPY.wake)}
        {press(ruins.wake, RUINS_COPY.wakePress, "wake", true)}
        <p className="bt-fight-note">{RUINS_COPY.wakeNote}</p>
        <div className="bt-tomb-leave">{press(ruins.skip, RUINS_COPY.skip, "skip")}</div>
      </section>
    );
  }
  if (ruins.view === "woken") {
    return (
      <section {...page("woken")}>
        {head(RUINS_COPY.woken)}
        {press(ruins.turnBack, RUINS_COPY.turnBack, "turn-back", true)}
        {ruins.goOn ? (
          <div className="bt-tomb-leave">
            {press(ruins.goOn, RUINS_COPY.goOn, "go-on")}
            <p className="bt-fight-note">{RUINS_COPY.goOnNote}</p>
          </div>
        ) : null}
      </section>
    );
  }
  return (
    <section {...page("ruins")}>
      {head(RUINS_COPY.choose)}
      <p className="text-center">{RUINS_COPY.tries(ruins.tries)}</p>
      {/* @bt-visual-ignore: what just happened, repeated from the TV */}
      {ruins.note ? <p className="text-center">{RUINS_COPY.note[ruins.note]}</p> : null}
      <div className="bt-dungeon-grid">
        {ruins.points.map((point) => press(point.promptId, point.name, `search-${point.id}`))}
      </div>
      {press(ruins.try, RUINS_COPY.tryAnswer, "try", true)}
      {/* @bt-visual-ignore: the hint goes once the answer is fully known */}
      {ruins.hint ? (
        <>
          {press(ruins.hint, RUINS_COPY.hint, "hint")}
          <p className="bt-fight-note">{RUINS_COPY.hintNote}</p>
        </>
      ) : null}
      {ruins.hpUnknown ? <p className="bt-fight-note">{RUINS_COPY.hpUnknown}</p> : null}
      <div className="bt-tomb-leave">
        {press(ruins.leave, RUINS_COPY.leave, "leave")}
        <p className="bt-fight-note">{RUINS_COPY.leaveNote}</p>
      </div>
    </section>
  );
}
