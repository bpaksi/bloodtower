"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { CAVE_COPY, type CaveScene } from "../board/CaveBoard.tsx";
import { dungeonPresses } from "./dungeonPress.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the cave looks like on an iPad. */
export const CAVE_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "cave",
  "choose-hero",
] as const;
export const CAVE_PICKER_SCREEN = defineScreen({
  screen: "mec027-cave-picker",
  role: "device",
  variants: CAVE_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/CavePicker.tsx",
});

export const CAVE_ACTION_ID = "cave";

export const isCaveButton = (action: DeviceView["actions"][number]): boolean =>
  action.actionId === CAVE_ACTION_ID;

/** The cave on the iPad, when this iPad is playing and a group is in one. */
export const caveSceneFor = (view: DeviceView): CaveScene | null =>
  view.screen === "play" ? (view.table?.cave ?? null) : null;

/**
 * MEC-027 on the acting group's iPad: Track, Advance, Lure and Leave, and who takes the prize.
 */
export function CavePicker({
  view,
  cave,
  live,
  onAct,
}: {
  view: DeviceView;
  cave: CaveScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => cave.heroIds.includes(hero.id));
  const meta = { view: cave.view, heroes: view.heroes.length };
  const press = dungeonPresses(view, live, onAct, "data-cave-press");
  const head = (title: string) => (
    <FightHeading label={CAVE_COPY.label}>
      <h2 className="bt-title" data-fight-title="" data-cave-title="">
        {title}
      </h2>
    </FightHeading>
  );
  const page = (variant: (typeof CAVE_PICKER_VISUAL_STATES)[number]) => ({
    ...screenMark(CAVE_PICKER_SCREEN, variant, meta),
    className: "bt-tomb-picker",
    "data-cave-picker": variant,
  });
  // The battle has its own pickers.
  if (cave.view === "battle") return null;
  const auto = cave.view === "found";
  if (!mine || auto) {
    return (
      <section {...page(auto ? "see-board-auto" : "see-board")}>
        {head(CAVE_COPY.seeBoard)}
        {auto ? <p className="text-center">{CAVE_COPY.auto}</p> : null}
      </section>
    );
  }
  if (cave.view === "pick") {
    return (
      <section {...page("choose-hero")}>
        {head(CAVE_COPY.pick(cave.item ?? "unavailable"))}
        {cave.picks.map((pick) => press(pick.promptId, pick.name, `hero-${pick.heroId}`))}
      </section>
    );
  }
  return (
    <section {...page("cave")}>
      {head(CAVE_COPY.choose)}
      <p className="text-center">{CAVE_COPY.scent(cave.scent, cave.scentFull)}</p>
      {cave.sign ? (
        <p className="text-center" data-cave-sign="">
          {CAVE_COPY.toward(cave.sign.toward)}
          {cave.sign.creature !== null ? ` ${CAVE_COPY.here(cave.sign.creature)}` : null}
          {cave.sign.next !== null && cave.sign.next !== cave.sign.creature
            ? ` ${CAVE_COPY.next(cave.sign.next)}`
            : null}
        </p>
      ) : null}
      {press(cave.track, CAVE_COPY.track, "track", true)}
      {cave.advance.map((way) =>
        press(way.promptId, CAVE_COPY.advance(way.number), `advance-${way.number}`),
      )}
      {press(cave.lure, CAVE_COPY.lure, "lure")}
      {cave.hpUnknown ? <p className="bt-fight-note">{CAVE_COPY.hpUnknown}</p> : null}
      <div className="bt-tomb-leave">
        {press(cave.leave, CAVE_COPY.leave, "leave")}
        <p className="bt-fight-note">{CAVE_COPY.leaveNote}</p>
      </div>
    </section>
  );
}
