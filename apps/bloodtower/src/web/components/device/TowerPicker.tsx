"use client";

import type { DeviceView, TowerScene } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { TOWER_COPY } from "../board/TowerBoard.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the Tower looks like on an iPad. A battle draws its own picker. */
export const TOWER_PICKER_VISUAL_STATES = [
  "see-board",
  "rooms",
  "stairs",
  "trap",
  "warden",
] as const;
export const TOWER_PICKER_SCREEN = defineScreen({
  screen: "c5.07-tower-picker",
  role: "device",
  variants: TOWER_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/TowerPicker.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C5/07-tower-screens/mockup.html",
});

/** The Tower's buttons ride the one action id, and so does Enter the Tower: the prompt id says which. */
export const TOWER_ACTION_ID = "tower";

/** The Tower on the iPad, when this iPad is playing and a group is in it. */
export const towerSceneFor = (view: DeviceView): TowerScene | null =>
  view.screen === "play" ? (view.table?.tower ?? null) : null;

const variantOf = (tower: TowerScene): "rooms" | "stairs" | "trap" | "warden" =>
  tower.view === "stairs" || tower.view === "trap" || tower.view === "warden"
    ? tower.view
    : "rooms";

const titleOf = (variant: ReturnType<typeof variantOf>): string => {
  if (variant === "stairs") return TOWER_COPY.stairsTitle;
  // EV-14: the room panel names The Warden's room.
  return variant === "warden" ? TOWER_COPY.kind.warden : TOWER_COPY.ipadTitle;
};

/**
 * UI-067 on the group's iPad: Open the next door, Rest at a found shrine and Retreat; on the stairs,
 * Climb and Retreat; Continue on a sprung trap; Fight and Retreat in The Warden's room. A battle
 * brings its own buttons (C4/10). The buttons are the host's offered actions, so a press the host
 * did not offer cannot be sent.
 */
export function TowerPicker({
  view,
  tower,
  live,
  onAct,
}: {
  view: DeviceView;
  tower: TowerScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = view.heroes.some((hero) => tower.heroIds.includes(hero.id));
  const meta = { view: tower.view, level: tower.level, holdsOne: mine };
  const press = (promptId: string | null, label: string, kind: string, primary = false) => {
    const action = view.actions.find((row) => row.promptId === promptId);
    if (!action) return null;
    return (
      <button
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-tower-press={kind}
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

  // The battle's picker draws itself.
  if (tower.view === "battle") return null;
  if (!mine) {
    return (
      <section
        {...screenMark(TOWER_PICKER_SCREEN, "see-board", meta)}
        className="bt-tomb-picker"
        data-tower-picker="board"
      >
        <FightHeading label={TOWER_COPY.ipadLevel(tower.level)}>
          <h2 className="bt-title" data-fight-title="" data-see-board="">
            {TOWER_COPY.seeBoard}
          </h2>
        </FightHeading>
      </section>
    );
  }
  const variant = variantOf(tower);
  return (
    <section
      {...screenMark(TOWER_PICKER_SCREEN, variant, meta)}
      className="bt-tomb-picker bt-tower-picker"
      data-tower-picker={variant}
    >
      <FightHeading label={TOWER_COPY.ipadLevel(tower.level)}>
        <h2 className="bt-title" data-fight-title="">
          {titleOf(variant)}
        </h2>
      </FightHeading>
      {press(tower.proceed, TOWER_COPY.proceed, "continue", true)}
      {press(tower.fight, TOWER_COPY.fight, "fight", true)}
      {press(tower.open, TOWER_COPY.open, "open", true)}
      {press(tower.climb, TOWER_COPY.climb, "climb", true)}
      {press(tower.rest, TOWER_COPY.rest, "rest")}
      {press(tower.retreat, TOWER_COPY.retreat, "retreat")}
      {press(tower.end, TOWER_COPY.end, "end")}
    </section>
  );
}
