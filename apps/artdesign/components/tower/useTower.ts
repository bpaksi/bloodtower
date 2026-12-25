"use client";

// The Tower's state in this window (#1339). One stream for the whole window, however many parts show it.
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
const show = (next: TowerHere) => {
  here = next;
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stream) {
    stream = new EventSource(`/api/tower?window=${PAGE}`);
    stream.onmessage = ({ data }: MessageEvent<string>) =>
      show({ view: JSON.parse(data) as TowerView, lost: false });
    stream.onerror = () => {
      if (here.lost) return;
      console.error("[GF_NETWORK] The Tower's state cannot be read.");
      show({ ...here, lost: true });
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stream?.close();
    stream = undefined;
    here = NOTHING;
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
