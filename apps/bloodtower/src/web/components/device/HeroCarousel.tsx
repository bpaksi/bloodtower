"use client";

import type { DeviceView } from "bloodtower-protocols";
import { type ReactNode, useRef } from "react";

type Hero = DeviceView["heroes"][number];
export type HoldAction = "take" | "release" | "swap";

/** A drag shorter than this is a tap or a scroll, not a swipe to the next hero. */
const SWIPE_PX = 60;

/** One hero's pick button. A button that can do nothing says why instead of only greying out. */
export function HeroPick({
  hero,
  live,
  partyFull,
  canSwap,
  onHold,
}: {
  hero: Hero;
  live: boolean;
  partyFull: boolean;
  canSwap: boolean;
  onHold: (heroId: string, action: HoldAction) => void;
}) {
  const yours = hero.claim === "yours";
  const taken = hero.claim === "taken";
  const swap = !yours && !taken && partyFull && canSwap;
  const action = yours ? "release" : swap ? "swap" : "take";
  const label = yours
    ? `Deselect ${hero.name}`
    : taken
      ? `${hero.name} is taken`
      : swap
        ? `Switch to ${hero.name}`
        : `Pick ${hero.name}`;
  return (
    <button
      type="button"
      className={taken ? "bt-ghost bt-claim-taken mt-2" : "bt-secondary mt-2"}
      data-hunter={hero.id}
      data-action="take"
      data-hold={action}
      data-claim={hero.claim ?? "open"}
      data-selected={yours ? "true" : "false"}
      aria-pressed={yours}
      disabled={!live || taken || (partyFull && !yours && !swap)}
      onClick={() => onHold(hero.id, action)}
    >
      {label}
    </button>
  );
}

/**
 * Party Join on an iPad (#1097, #1526): one hero at a time, browsed by swipe or by Previous and
 * Next, with its one Pick (or Deselect) under it. Browsing takes and releases nothing; it tells the
 * TV which hero to show (#1514). The chosen party is listed as names that only browse, so there is
 * one deselect control per hero, and Continue sits with them.
 */
export function HeroCarousel({
  heroes,
  index,
  live,
  partyFull,
  onBrowse,
  onHold,
  next,
}: {
  heroes: readonly Hero[];
  index: number;
  live: boolean;
  partyFull: boolean;
  onBrowse: (index: number) => void;
  onHold: ((heroId: string, action: HoldAction) => void) | undefined;
  /** The Continue button, when the host offers it. */
  next: ReactNode;
}) {
  const dragFrom = useRef<number | null>(null);
  const safeIndex = heroes.length > 0 ? index % heroes.length : 0;
  const focused = heroes[safeIndex];
  if (!focused) return null;
  const mine = heroes.filter((hero) => hero.claim === "yours");
  const step = (delta: number) => onBrowse((safeIndex + delta + heroes.length) % heroes.length);
  return (
    <div className="mt-4 flex flex-col gap-3" data-hero-carousel="">
      <section
        key={focused.id}
        className="bt-card bt-hero-browse"
        data-hero-panel={focused.id}
        data-claim={focused.claim ?? "open"}
        onPointerDown={(event) => {
          dragFrom.current = event.clientX;
        }}
        onPointerCancel={() => {
          dragFrom.current = null;
        }}
        onPointerUp={(event) => {
          const from = dragFrom.current;
          dragFrom.current = null;
          if (from === null || !live || heroes.length < 2) return;
          const moved = event.clientX - from;
          if (Math.abs(moved) >= SWIPE_PX) step(moved < 0 ? 1 : -1);
        }}
      >
        <p className="bt-kicker">
          Hero {safeIndex + 1} of {heroes.length}
        </p>
        <h2 className="text-2xl font-semibold">{focused.name}</h2>
        <p className="mt-1 text-[var(--bt-muted)]" data-claim-state={focused.claim ?? "open"}>
          {focused.claim === "yours"
            ? "Selected on this iPad"
            : focused.claim === "taken"
              ? "Taken by another iPad"
              : "Available"}
        </p>
        {focused.lines.map((line) => (
          <p key={line.id} className="mt-2 text-[var(--bt-muted)]" data-private-line={line.id}>
            {line.text}
          </p>
        ))}
        {onHold ? (
          <HeroPick
            hero={focused}
            live={live}
            partyFull={partyFull}
            canSwap={mine.length === 1}
            onHold={(heroId, action) => {
              // The TV follows a pick as it follows a browse, even before this iPad has browsed.
              onBrowse(safeIndex);
              onHold(heroId, action);
            }}
          />
        ) : null}
      </section>
      {heroes.length > 1 ? (
        <div className="bt-story-nav">
          <button
            type="button"
            className="bt-secondary"
            data-action="hero-prev"
            disabled={!live}
            onClick={() => step(-1)}
          >
            Previous
          </button>
          <button
            type="button"
            className="bt-secondary"
            data-action="hero-next"
            disabled={!live}
            onClick={() => step(1)}
          >
            Next
          </button>
        </div>
      ) : null}
      {mine.length > 0 ? (
        <div className="bt-picked" data-selected-heroes="">
          <p className="bt-kicker">Your picks</p>
          {mine.map((held) => (
            <button
              key={held.id}
              type="button"
              className="bt-ghost"
              data-picked-hero={held.id}
              aria-current={held.id === focused.id ? "true" : undefined}
              disabled={!live}
              onClick={() => onBrowse(heroes.findIndex((hero) => hero.id === held.id))}
            >
              ✓ {held.name}
            </button>
          ))}
        </div>
      ) : null}
      {next ? (
        <div className="bt-claim-next" data-ready={partyFull ? "true" : "false"}>
          {next}
        </div>
      ) : null}
    </div>
  );
}
