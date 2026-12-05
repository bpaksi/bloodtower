"use client";

import type { DeviceView } from "bloodtower-protocols";
import { useState } from "react";
import { TowerMark } from "./TowerMark.tsx";

export type FreedSkull = NonNullable<NonNullable<DeviceView["table"]>["freedSkull"]>;

/**
 * One freed skull on the iPad (C4/13 EV-03, EV-12; mockup tabs 3 and 4): a kingdom, then one of its
 * buildings, then Place skull. The kingdom and the building are picked on this iPad only; nothing
 * is sent until Place skull. A building with no standing space to take the skull is greyed.
 */
export function SkullPlacer({
  pick,
  live,
  onAct,
}: {
  pick: FreedSkull;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const [kingdomId, setKingdomId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const kingdom = pick.kingdoms.find((row) => row.id === kingdomId) ?? null;
  // A building that fell since it was tapped is no longer a choice.
  const target = kingdom?.buildings.some((row) => row.promptId === chosen) ? chosen : null;
  return (
    <section
      className="mt-4 flex flex-col items-center gap-3 text-center"
      data-skull-pick={kingdom ? "building" : "kingdom"}
    >
      <p className="bt-label">Skulls</p>
      <TowerMark />
      <h2 className="text-xl font-semibold" data-skull-title="">
        {kingdom ? "Choose a building" : "Choose a kingdom"}
      </h2>
      <div className="mt-3 flex w-full flex-col gap-3">
        {kingdom
          ? kingdom.buildings.map((building) => (
              <button
                key={building.name}
                type="button"
                className="bt-secondary"
                data-skull-building={building.name}
                aria-pressed={building.promptId !== null && building.promptId === target}
                disabled={!live || building.promptId === null}
                onClick={() => setChosen(building.promptId)}
              >
                {building.name}
              </button>
            ))
          : pick.kingdoms.map((row) => (
              <button
                key={row.id}
                type="button"
                className="bt-secondary"
                data-skull-kingdom={row.id}
                disabled={!live || row.buildings.every((building) => building.promptId === null)}
                onClick={() => setKingdomId(row.id)}
              >
                {row.label}
              </button>
            ))}
      </div>
      {kingdom ? (
        <button
          type="button"
          className="bt-primary mt-3 w-full"
          data-prompt-id={target ?? undefined}
          data-action-id="record"
          data-skull-place=""
          disabled={!live || target === null}
          onClick={() => {
            if (!target) return;
            // The next freed skull starts again at the kingdom.
            setKingdomId(null);
            setChosen(null);
            onAct(target, "record");
          }}
        >
          Place skull
        </button>
      ) : null}
    </section>
  );
}
