"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";

export type ShrineScene = NonNullable<NonNullable<DeviceView["table"]>["shrine"]>;
type Altar = ShrineScene["altars"][number];

/** Draft words (MEC-031), for Bob to approve. */
export const SHRINE_COPY = {
  title: "The shrine.",
  label: "The Shrine",
  flames: (lit: number, limit: number) => `Flames ${lit} of ${limit}.`,
  asks: "Asks",
  gives: "Gives",
  magic: "Magic shows",
  state: { unlit: "cold", lit: "lit", closed: "closed" },
  wait: "The bowls are cold.",
  waitLit: "A flame burns.",
  confirm: "A flame cannot be put out.",
  corrupt: "Who takes the corruption?",
  holder: "Who carries the gift?",
  flame: "The flame catches.",
  pick: (name: string) => `Who takes the ${name.replace(/^The /, "")}?`,
  blocked: {
    gold: "Not enough gold.",
    "gold-unknown": "Gold unavailable.",
    "hp-unknown": "Hit points unavailable.",
    corruption: "No one here can bear another.",
    item: "No one here holds it.",
  },
  seeBoard: "See the Story board.",
  auto: "Moves on by itself.",
  choose: "Choose an altar",
  confirmTitle: "Make the offering?",
  offer: "Offer",
  back: "Back",
  leave: "Leave",
  leaveNote: "Back to the road. Lit flames stay lit.",
} as const;

/** Visual testing (#867): the shrine's states. */
export const SHRINE_VISUAL_STATES = [
  "altars",
  "confirm",
  "corrupt",
  "holder",
  "flame",
  "pick",
] as const;
export const SHRINE_SCREEN = defineScreen({
  screen: "mec031-shrine",
  role: "storyboard",
  variants: SHRINE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/ShrineBoard.tsx",
});

const line = (shrine: ShrineScene): string => {
  switch (shrine.view) {
    case "confirm":
      return SHRINE_COPY.confirm;
    case "corrupt":
      return SHRINE_COPY.corrupt;
    case "holder":
      return SHRINE_COPY.holder;
    case "flame":
      return SHRINE_COPY.flame;
    case "pick":
      return SHRINE_COPY.pick(shrine.item ?? "unavailable");
    default:
      return shrine.lit > 0 ? SHRINE_COPY.waitLit : SHRINE_COPY.wait;
  }
};

const AltarFigure = ({ altar, chosen }: { altar: Altar; chosen: boolean }) => (
  <li
    className="bt-shrine-altar"
    data-shrine-altar={altar.id}
    data-state={altar.state}
    data-chosen={chosen ? "" : undefined}
  >
    <div className="bt-shrine-figure" aria-hidden="true" />
    <div className="bt-shrine-bowl" aria-hidden="true" />
    <p className="bt-shrine-name">
      {altar.name}
      <span className={altar.state === "closed" ? undefined : "bt-visually-hidden"}>
        {altar.state === "closed" ? " · " : " "}
        {SHRINE_COPY.state[altar.state]}
      </span>
    </p>
    <p>
      {SHRINE_COPY.asks}: {altar.asks}
    </p>
    <p>
      {SHRINE_COPY.gives}: {altar.gives}
    </p>
    {altar.hidden ? (
      <p className="bt-shrine-hidden" data-shrine-hidden="">
        {SHRINE_COPY.magic}: {altar.hidden}
      </p>
    ) : null}
  </li>
);

/**
 * The Shrine on the TV (MEC-031): a still chamber with three altars side by side, each under its
 * own figure, its bowl cold until lit. PLACEHOLDER shapes stand in for the paintings. Display only.
 */
export function ShrineBoard({ shrine }: { shrine: ShrineScene }) {
  return (
    <section
      {...screenMark(SHRINE_SCREEN, shrine.view, { questId: shrine.questId, lit: shrine.lit })}
      className="bt-shrine"
      data-shrine={shrine.questId}
      data-shrine-state={shrine.view}
      data-shrine-placeholder=""
      data-shrine-line-id={shrine.wait?.lineId ?? undefined}
    >
      <div className="bt-shrine-words">
        <p data-shrine-flames={shrine.lit}>
          {SHRINE_COPY.title} {SHRINE_COPY.flames(shrine.lit, shrine.flames)}
        </p>
        <p className="bt-shrine-line" data-shrine-line="" role="status">
          {line(shrine)}
        </p>
      </div>
      <ul className="bt-shrine-altars">
        {shrine.altars.map((altar) => (
          <AltarFigure key={altar.id} altar={altar} chosen={altar.id === shrine.altarId} />
        ))}
      </ul>
    </section>
  );
}
