"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FORTRESS_COPY, type FortressScene } from "../board/FortressBoard.tsx";
import { dungeonPresses } from "./dungeonPress.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the fortress looks like on an iPad. */
export const FORTRESS_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "fortress",
  "choose-hero",
] as const;
export const FORTRESS_PICKER_SCREEN = defineScreen({
  screen: "mec029-fortress-picker",
  role: "device",
  variants: FORTRESS_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/FortressPicker.tsx",
});

export const FORTRESS_ACTION_ID = "fortress";

export const isFortressButton = (action: DeviceView["actions"][number]): boolean =>
  action.actionId === FORTRESS_ACTION_ID;

/** The fortress on the iPad, when this iPad is playing and a group is in one. */
export const fortressSceneFor = (view: DeviceView): FortressScene | null =>
  view.screen === "play" ? (view.table?.fortress ?? null) : null;

/**
 * MEC-029 on the acting group's iPad: each outer position's presses, the rush and Leave.
 */
export function FortressPicker({
  view,
  fortress,
  live,
  onAct,
}: {
  view: DeviceView;
  fortress: FortressScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => fortress.heroIds.includes(hero.id));
  const meta = { view: fortress.view, heroes: view.heroes.length };
  const press = dungeonPresses(view, live, onAct, "data-fortress-press");
  const head = (title: string) => (
    <FightHeading label={FORTRESS_COPY.label}>
      <h2 className="bt-title" data-fight-title="" data-fortress-title="">
        {title}
      </h2>
    </FightHeading>
  );
  const page = (variant: (typeof FORTRESS_PICKER_VISUAL_STATES)[number]) => ({
    ...screenMark(FORTRESS_PICKER_SCREEN, variant, meta),
    className: "bt-tomb-picker",
    "data-fortress-picker": variant,
  });
  // The battle has its own pickers.
  if (fortress.view === "battle") return null;
  const auto = fortress.view === "banner";
  if (!mine || auto) {
    return (
      <section {...page(auto ? "see-board-auto" : "see-board")}>
        {head(FORTRESS_COPY.seeBoard)}
        {auto ? <p className="text-center">{FORTRESS_COPY.auto}</p> : null}
      </section>
    );
  }
  if (fortress.view === "pick") {
    return (
      <section {...page("choose-hero")}>
        {head(FORTRESS_COPY.pick(fortress.item ?? "unavailable"))}
        {fortress.picks.map((pick) => press(pick.promptId, pick.name, `hero-${pick.heroId}`))}
      </section>
    );
  }
  return (
    <section {...page("fortress")}>
      {head(FORTRESS_COPY.choose)}
      <div className="bt-fortress-choices">
        {fortress.positions.map((position) =>
          position.keep ? null : (
            <div key={position.id} className="bt-tomb-card" data-fortress-choice={position.id}>
              <p className="bt-label">{position.name}</p>
              {position.state === "standing" ? null : (
                <p className="bt-fight-note">{FORTRESS_COPY.state[position.state]}</p>
              )}
              {position.benefit ? <p className="bt-fight-note">{position.benefit}</p> : null}
              {press(
                position.assault,
                FORTRESS_COPY.assault(position.name),
                `assault-${position.id}`,
                true,
              )}
              {press(position.key, FORTRESS_COPY.key(position.name), `key-${position.id}`)}
              {press(position.breach, FORTRESS_COPY.breach(position.name), `breach-${position.id}`)}
              {position.breach ? <p className="bt-fight-note">{FORTRESS_COPY.breachNote}</p> : null}
            </div>
          ),
        )}
      </div>
      {press(fortress.rush, FORTRESS_COPY.rush, "rush", true)}
      {fortress.rush ? <p className="bt-fight-note">{FORTRESS_COPY.rushNote}</p> : null}
      {fortress.hpUnknown ? <p className="bt-fight-note">{FORTRESS_COPY.hpUnknown}</p> : null}
      <div className="bt-tomb-leave">
        {press(fortress.leave, FORTRESS_COPY.leave, "leave")}
        <p className="bt-fight-note">{FORTRESS_COPY.leaveNote}</p>
      </div>
    </section>
  );
}
