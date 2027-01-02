"use client";

import type { GearView } from "bloodtower-protocols";
import { JoinQr } from "../../lib/qr.ts";
import { ITEMS_TITLE, PartyItemsPanel } from "./PartyItemsPanel.tsx";

const TITLE: Record<string, string> = {
  "current-party": "Current party",
  "game-board-setup": "Game board setup",
  volume: "Volume",
  "tv-delay": "TV delay",
  "look-up": "Look up",
  "change-who-holds-whom": "Change who holds whom",
  "join-another-ipad": "Join another iPad",
  tower: "Tower",
  split: "Split party",
  items: ITEMS_TITLE,
  "check-the-board": "Check the Board",
};

/** What the iPad's panel is for, in the TV's words (#1525). Panels with their own say none here. */
const ABOUT: Record<string, string> = {
  "current-party": "Who is at the table, with each hero’s hit points, gold and items.",
  "game-board-setup": "How the Board is laid out for this game.",
  "look-up": "Rules and cards. Choose one on the iPad and read it here.",
  "change-who-holds-whom": "Which iPad speaks for each hero. Choose on the iPad.",
  "join-another-ipad": "Scan this code with the other iPad’s camera.",
  tower: "The Tower’s connection. The iPad asks before anything happens.",
  split: "Who travels apart from tomorrow. Nothing moves now.",
  items: "Choose a hero, then what to use, on the iPad.",
};

export const gearTitle = (gear: GearView): string => {
  const panel = gear.panel ?? "";
  return panel === "split" && gear.partySplit ? "Rejoin party" : (TITLE[panel] ?? panel);
};

const count = (value: number | "unavailable"): string => String(value);

/**
 * DEC-978: the table as the game holds it now, in words. Display only; the iPad's Close ends it.
 * A count the game does not hold reads "unavailable", never 0.
 */
function BoardCheckPanel({ check }: { check: NonNullable<GearView["boardCheck"]> }) {
  return (
    <div data-board-check="">
      {check.objectives ? (
        <>
          <h3>Objectives</h3>
          <ul data-board-objectives="">
            <li data-objective="current">Current: {check.objectives.current}</li>
            {check.objectives.side.map((job) => (
              <li key={job.id} data-objective="side" data-side-job={job.id}>
                Side: {job.line}
                {job.countdown ? ` ${job.countdown}` : ""}
              </li>
            ))}
            <li data-objective="goal">Ultimate goal: {check.objectives.goal}</li>
          </ul>
          {check.objectives.clues.length > 0 ? (
            <>
              <h3>What you know</h3>
              <ul data-board-clues="">
                {check.objectives.clues.map((clue) => (
                  <li key={clue}>{clue}</li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}
      <h3>Groups</h3>
      <ul data-board-groups="">
        {check.groups.map((group) => (
          <li key={group.id} data-group={group.id} data-in-tower={group.inTower}>
            {group.heroes.map((hero) => hero.name).join(" and ")} · {group.place}
          </li>
        ))}
      </ul>
      {check.warden ? (
        <p data-board-warden={check.warden.onBoard ? "on" : "off"}>{check.warden.line}</p>
      ) : null}
      <h3>Quests</h3>
      <ul data-board-quests="">
        {check.quests.map((quest) => (
          <li key={`${quest.id}-${quest.status}`} data-quest={quest.id} data-status={quest.status}>
            {quest.name} · {quest.piece ? `${quest.piece} on ` : ""}
            {quest.place}
            {quest.kind === "detour" ? " (optional)" : ""}
            {quest.status === "removed" ? " · removed from the Board" : ""}
          </li>
        ))}
      </ul>
      <h3>Skulls</h3>
      <ul data-board-buildings="">
        {check.buildings.map((building) => (
          <li key={building.id} data-building={building.id} data-fallen={building.fallen}>
            {building.name} · {count(building.skulls)}
            {building.fallen ? " · fallen" : ""}
          </li>
        ))}
      </ul>
      <p data-board-reserve={check.reserve}>Skulls in the reserve: {count(check.reserve)}</p>
      <p data-board-inside={check.inside}>Skulls inside the Tower: {count(check.inside)}</p>
    </div>
  );
}

/** Display only. The iPad presses; this panel never has a button. */
export function GearBoardPanel({ gear }: { gear: GearView }) {
  if (!gear.panel) return null;
  const title = gearTitle(gear);
  const about = ABOUT[gear.panel];
  return (
    <section data-panel={gear.panel} data-piece-checks={gear.pieceChecks} data-volume={gear.volume}>
      <p>Game paused.</p>
      <h2>{title}</h2>
      {about ? <p data-panel-about="">{about}</p> : null}
      {gear.panel === "game-board-setup" && gear.setupSteps.length === 0 ? (
        <p data-panel-empty="">The setup steps come with the story. Choose a story first.</p>
      ) : null}
      {(gear.panel === "current-party" || gear.panel === "change-who-holds-whom") &&
      gear.party.length === 0 ? (
        <p data-panel-empty="">No heroes are picked yet.</p>
      ) : null}
      {gear.panel === "tower" ? (
        <p data-tower-state={gear.towerConnected ? "in-play" : "without"}>
          {gear.towerConnected ? "tower: in play" : "without the tower"}
        </p>
      ) : null}
      {gear.picked ? <p data-picked={gear.picked}>{gear.picked}</p> : null}
      {gear.panel === "current-party" ? (
        <ul data-party>
          {gear.party.map((hero) => (
            <li key={hero.id} data-hero={hero.id} data-holder={hero.holder ?? ""}>
              <span data-name>{hero.name}</span>
              <span data-hp>HP {hero.hp}</span>
              <span data-gold>Gold {hero.gold}</span>
              <span data-items>Items {hero.items}</span>
              {(hero.storyItems ?? []).length > 0 ? (
                <span data-story-items>
                  {(hero.storyItems ?? []).map((item) => item.name).join(", ")}
                </span>
              ) : null}
              <span data-corruptions>Corruptions {hero.corruptions}</span>
              <span data-holder-name>Holder {hero.holder ?? "nobody"}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {gear.panel === "items" ? <PartyItemsPanel party={gear.party} /> : null}
      {gear.panel === "check-the-board" && gear.boardCheck ? (
        <BoardCheckPanel check={gear.boardCheck} />
      ) : null}
      {gear.panel === "game-board-setup" ? (
        <ol data-setup-steps>
          {gear.setupSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {gear.panel === "game-board-setup" && gear.fixPosition ? (
        <p data-copy="fix-position-help">
          Use this if a piece was moved by mistake. Pick whose group it is and where it really
          stands. It costs no moves and nothing starts.
        </p>
      ) : null}
      {gear.panel === "volume" ? (
        <>
          <p data-volume-scope="tower">
            Sets the physical Tower’s speaker (not TV levels). Current Tower volume:{" "}
            {gear.volume === undefined ? "unavailable" : `Volume ${gear.volume}`}.
          </p>
          <p>How loud should the tower be? Press one to hear it.</p>
        </>
      ) : null}
      {gear.panel === "tv-delay" ? (
        <>
          <p>Does the Tower come before the picture? Hold it back until they fit.</p>
          <p data-tv-delay={gear.tvDelayMs ?? "unavailable"}>
            {gear.tvDelayMs === undefined ? "Unavailable" : `${gear.tvDelayMs} ms`}
          </p>
        </>
      ) : null}
      {gear.panel === "look-up" ? (
        gear.card && gear.cardPage ? (
          // A Rules page (CU/09): the title and its words. Display only, no button (DEC-278).
          <div data-card={gear.card}>
            <h3>{gear.cardTitle}</h3>
            <p data-card-page>{gear.cardPage}</p>
          </div>
        ) : (
          <ul data-cards>
            {gear.cards.map((card) => (
              <li key={card.id}>{card.title}</li>
            ))}
          </ul>
        )
      ) : null}
      {gear.panel === "change-who-holds-whom" ? (
        <ul>
          {gear.party.map((hero) => (
            <li key={hero.id} data-hero={hero.id} data-holder={hero.holder ?? ""}>
              {hero.name} · {hero.holder ?? "nobody"}
            </li>
          ))}
        </ul>
      ) : null}
      {gear.panel === "split" ? (
        // The queue in pick order (Q4.2); it applies at the next day start, before the moves are set.
        <ol data-regroup-queue="">
          {(gear.regroup?.queue ?? []).map((row) => (
            <li key={`${row.kind}-${row.heroId}`} data-queued={row.kind} data-hero={row.heroId}>
              {row.kind === "split" ? `Split ${row.name} off` : `Rejoin ${row.name}`}
            </li>
          ))}
        </ol>
      ) : null}
      {gear.panel === "join-another-ipad" && gear.joinUrl ? (
        <div data-qr>
          <JoinQr url={gear.joinUrl} />
          <p data-join-url>{gear.joinUrl}</p>
        </div>
      ) : null}
    </section>
  );
}
