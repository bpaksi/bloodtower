"use client";

// The Tower's state in this window (#1339). One stream for the whole window, however many parts show it,
// and only while the window can be seen or plays: a browser allows six connections to ArtDesign over
// all of its windows, and a stream takes one for as long as it is open.
import { useSyncExternalStore } from "react";
import { PAGE } from "../../lib/recovery.ts";
import type { TowerView } from "../../lib/tower-view.ts";
import { call } from "../api.ts";

/** `lost` is true while the server does not answer, so what it last said may be old. */
export type TowerHere = { view: TowerView | null; lost: boolean };

const NOTHING: TowerHere = { view: null, lost: false };
let here = NOTHING;
let stream: EventSource | undefined;
const listeners = new Set<() => void>();
/** The runs that need the stream, also while the window is hidden. */
const holds = new Set<symbol>();
const show = (next: TowerHere) => {
  here = next;
  for (const listener of listeners) listener();
};

/** Opens or closes the stream, as this window needs it now. What was heard last stays until then. */
function tune() {
  const wanted = listeners.size > 0 && (holds.size > 0 || document.visibilityState === "visible");
  if (!wanted) {
    stream?.close();
    stream = undefined;
  } else if (!stream) {
    stream = new EventSource(`/api/tower?window=${PAGE}`);
    stream.onmessage = ({ data }: MessageEvent<string>) =>
      show({ view: JSON.parse(data) as TowerView, lost: false });
    stream.onerror = () => {
      if (here.lost) return;
      console.error("[GF_NETWORK] The Tower's state cannot be read.");
      show({ ...here, lost: true });
    };
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) document.addEventListener("visibilitychange", tune);
  listeners.add(listener);
  tune();
  return () => {
    listeners.delete(listener);
    tune();
    if (listeners.size > 0) return;
    document.removeEventListener("visibilitychange", tune);
    here = NOTHING;
  };
}

/** Keeps listening while something plays, whether the window shows or not. Returns how to let go. */
export function holdTower(): () => void {
  const hold = Symbol();
  holds.add(hold);
  tune();
  return () => {
    if (holds.delete(hold)) tune();
  };
}

export const useTower = (): TowerHere =>
  useSyncExternalStore(
    subscribe,
    () => here,
    () => NOTHING,
  );

export const askTower = (body: { action: string } & Record<string, unknown>) =>
  call<TowerView>("/api/tower", "POST", body);
