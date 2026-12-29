"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";

export type CampScene = NonNullable<NonNullable<DeviceView["table"]>["camp"]>;
type Choice = CampScene["choices"][number];
type Face = NonNullable<CampScene["die"]>["faces"][number]["face"];

const signed = (temper: number): string => (temper < 0 ? `−${-temper}` : `+${temper}`);

/** Draft words (MEC-028), for Bob to approve. */
export const CAMP_COPY = {
  title: "The camp.",
  label: "The Encampment",
  temper: (temper: number, steps: number) => `Temper ${temper} of ${steps}.`,
  mood: {
    talking: "They talk low by the fire.",
    watching: "They are watching you now.",
    standing: "They are on their feet.",
    blades: "Blades are out.",
  },
  note: {
    calmed: () => "The camp sits back down.",
    "no-sale": () => "The hooded figure. No sale, and the camp bristles.",
    taken: (name: string) => `The party takes: ${name}.`,
    changed: () => "The camp takes note.",
  },
  hostile: "The camp draws steel.",
  fled: "The camp packs up and goes into the dark.",
  die: "The traders roll the die for your price.",
  pick: (name: string) => `Who takes the ${name.replace(/^The /, "")}?`,
  gone: "gone",
  seeBoard: "See the Story board.",
  auto: "Moves on by itself.",
  choose: "Deal at the fire",
  calm: "Calm them",
  calmNote: `Calm them: temper ${signed(-2)}, once at this camp.`,
  leave: "Leave",
  leaveNote: "Back to the road. The camp remembers its temper.",
  price: (price: Choice["price"]) =>
    price.kind === "gold" ? `${price.gold} gold` : price.kind === "item" ? price.name : "Free",
  choiceNote: (choice: Choice) =>
    `${CAMP_COPY.price(choice.price)} · Temper ${signed(choice.temper)}${
      choice.haggle ? " · Roll the die" : ""
    }`,
  blocked: {
    closed: "Not sold to you this visit.",
    gold: "Not enough gold.",
    "gold-unknown": "Gold unavailable.",
    item: "No one here holds it.",
  },
  dieTitle: "Roll the die, then tap the face.",
  face: (face: Face, discounts: boolean): string => {
    if (face === "hooded") return "Hooded figure: no sale";
    const name = { plain: "Plain", warriors: "Warriors", potion: "Potion", gear: "Gear" }[face];
    const off = { plain: 0, warriors: 1, potion: 2, gear: 3 }[face];
    if (!discounts) return name;
    return off === 0 ? `${name}: full price` : `${name}: ${off} gold off`;
  },
} as const;

/** Visual testing (#867): the camp's states. */
export const CAMP_VISUAL_STATES = ["camp", "die", "pick", "hostile", "fled", "battle"] as const;
export const CAMP_SCREEN = defineScreen({
  screen: "mec028-camp",
  role: "storyboard",
  variants: CAMP_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/EncampmentBoard.tsx",
});

const line = (camp: CampScene): string => {
  if (camp.view === "hostile") return CAMP_COPY.hostile;
  if (camp.view === "fled") return CAMP_COPY.fled;
  if (camp.view === "die") return CAMP_COPY.die;
  if (camp.view === "pick" && camp.pick) return CAMP_COPY.pick(camp.pick.name);
  if (camp.note) return CAMP_COPY.note[camp.note.kind](camp.note.name ?? "");
  return CAMP_COPY.mood[camp.mood];
};

const TRADERS = ["left", "middle", "right"] as const;
/** The fire's steps, the highest first. */
const FLAMES = [6, 5, 4, 3, 2, 1] as const;

/**
 * The Encampment on the TV (MEC-028): a night camp round one fire, the traders beyond it and their
 * goods on a blanket. The fire climbs with temper and the traders rise with it. PLACEHOLDER shapes
 * stand in for the paintings. Display only: every choice is on the iPads.
 */
export function EncampmentBoard({ camp }: { camp: CampScene }) {
  return (
    <section
      {...screenMark(CAMP_SCREEN, camp.view, { questId: camp.questId, temper: camp.temper })}
      className="bt-camp"
      data-camp={camp.questId}
      data-camp-state={camp.view}
      data-camp-mood={camp.mood}
      data-camp-placeholder=""
      data-camp-line-id={camp.wait?.lineId ?? undefined}
    >
      {camp.view === "fled" ? null : (
        <div className="bt-camp-traders" aria-hidden="true">
          {TRADERS.map((trader) => (
            <div key={trader} className="bt-camp-trader" data-trader={trader} />
          ))}
        </div>
      )}
      <div className="bt-camp-fire" aria-hidden="true" data-temper={camp.temper}>
        {FLAMES.map((flame) => (
          <span key={flame} data-lit={flame <= camp.temper} />
        ))}
      </div>
      {camp.view === "fled" ? null : (
        <ul className="bt-camp-goods">
          {camp.goods.map((goods) => (
            <li key={goods.id} data-goods={goods.id} data-gone={goods.gone ? "" : undefined}>
              {goods.name}
              {goods.gone ? <span className="bt-visually-hidden"> {CAMP_COPY.gone}</span> : null}
            </li>
          ))}
        </ul>
      )}
      <div className="bt-camp-words">
        <p className="bt-camp-temper" data-camp-temper={camp.temper}>
          {CAMP_COPY.title} {CAMP_COPY.temper(camp.temper, camp.steps)}
        </p>
        <p className="bt-camp-line" data-camp-line="" role="status">
          {line(camp)}
        </p>
      </div>
    </section>
  );
}
