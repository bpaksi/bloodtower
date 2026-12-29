"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { SHRINE_COPY, type ShrineScene } from "../board/ShrineBoard.tsx";
import { dungeonPresses } from "./dungeonPress.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the shrine looks like on an iPad. */
export const SHRINE_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "altars",
  "confirm",
  "choose-hero",
] as const;
export const SHRINE_PICKER_SCREEN = defineScreen({
  screen: "mec031-shrine-picker",
  role: "device",
  variants: SHRINE_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/ShrinePicker.tsx",
});

export const SHRINE_ACTION_ID = "shrine";

export const isShrineButton = (action: DeviceView["actions"][number]): boolean =>
  action.actionId === SHRINE_ACTION_ID;

/** The shrine on the iPad, when this iPad is playing and a group is at one. */
export const shrineSceneFor = (view: DeviceView): ShrineScene | null =>
  view.screen === "play" ? (view.table?.shrine ?? null) : null;

/**
 * MEC-031 on the acting group's iPad: the three altars with what each asks and gives, Offer or
 * Back, who pays or carries, and Leave.
 */
export function ShrinePicker({
  view,
  shrine,
  live,
  onAct,
}: {
  view: DeviceView;
  shrine: ShrineScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => shrine.heroIds.includes(hero.id));
  const meta = { view: shrine.view, lit: shrine.lit, heroes: view.heroes.length };
  const press = dungeonPresses(view, live, onAct, "data-shrine-press");
  const head = (title: string) => (
    <FightHeading label={SHRINE_COPY.label}>
      <h2 className="bt-title" data-fight-title="" data-shrine-title="">
        {title}
      </h2>
    </FightHeading>
  );
  const page = (variant: (typeof SHRINE_PICKER_VISUAL_STATES)[number]) => ({
    ...screenMark(SHRINE_PICKER_SCREEN, variant, meta),
    className: "bt-tomb-picker",
    "data-shrine-picker": variant,
  });
  const auto = shrine.view === "flame";

  if (!mine || auto) {
    return (
      <section {...page(auto ? "see-board-auto" : "see-board")}>
        {head(SHRINE_COPY.seeBoard)}
        {auto ? <p className="text-center">{SHRINE_COPY.auto}</p> : null}
      </section>
    );
  }
  const altar = shrine.altars.find((row) => row.id === shrine.altarId);
  const terms = (row: ShrineScene["altars"][number]) => (
    <>
      <p className="bt-fight-note">
        {SHRINE_COPY.asks}: {row.asks}
      </p>
      <p className="bt-fight-note">
        {SHRINE_COPY.gives}: {row.gives}
      </p>
      {row.hidden ? (
        <p className="bt-fight-note" data-shrine-hidden="">
          {SHRINE_COPY.magic}: {row.hidden}
        </p>
      ) : null}
    </>
  );
  if (shrine.view === "confirm" && altar) {
    return (
      <section {...page("confirm")}>
        {head(SHRINE_COPY.confirmTitle)}
        <div className="bt-tomb-card">
          <p className="bt-label">{altar.name}</p>
          {terms(altar)}
          {press(shrine.offer, SHRINE_COPY.offer, "offer", true)}
        </div>
        <p className="bt-fight-note">{SHRINE_COPY.confirm}</p>
        <div className="bt-tomb-leave">{press(shrine.back, SHRINE_COPY.back, "back")}</div>
      </section>
    );
  }
  if (shrine.view === "corrupt" || shrine.view === "holder" || shrine.view === "pick") {
    const title =
      shrine.view === "corrupt"
        ? SHRINE_COPY.corrupt
        : shrine.view === "holder"
          ? SHRINE_COPY.holder
          : SHRINE_COPY.pick(shrine.item ?? "unavailable");
    return (
      <section {...page("choose-hero")}>
        {head(title)}
        {shrine.picks.map((pick) => press(pick.promptId, pick.name, `hero-${pick.heroId}`))}
        <div className="bt-tomb-leave">{press(shrine.back, SHRINE_COPY.back, "back")}</div>
      </section>
    );
  }
  return (
    <section {...page("altars")}>
      {head(SHRINE_COPY.choose)}
      <p className="text-center">{SHRINE_COPY.flames(shrine.lit, shrine.flames)}</p>
      {shrine.altars.map((row) => (
        <div key={row.id} className="bt-tomb-card" data-shrine-choice={row.id}>
          {/* The button carries the name; an altar with none says it here. */}
          {row.promptId ? null : (
            <p className="bt-label">
              {row.name} ({SHRINE_COPY.state[row.state]})
            </p>
          )}
          {terms(row)}
          {row.blocked ? (
            <p className="bt-fight-note" data-shrine-blocked={row.blocked}>
              {SHRINE_COPY.blocked[row.blocked]}
            </p>
          ) : (
            press(row.promptId, row.name, `altar-${row.id}`, true)
          )}
        </div>
      ))}
      <div className="bt-tomb-leave">
        {press(shrine.leave, SHRINE_COPY.leave, "leave")}
        <p className="bt-fight-note">{SHRINE_COPY.leaveNote}</p>
      </div>
    </section>
  );
}
