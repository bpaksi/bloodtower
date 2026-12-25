"use client";

// The Tower's sounds, read once for the page and again after a note. One list, however many parts show it.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { TowerSound } from "../../../lib/tower-sound.ts";
import { asNotice, call, type Notice } from "../../api.ts";

type Here = { sounds: readonly TowerSound[] | undefined; problem: Notice | null };
const NOTHING: Here = { sounds: undefined, problem: null };
let here = NOTHING;
let asked = false;
const listeners = new Set<() => void>();
const show = (next: Here) => {
  here = next;
  for (const listener of listeners) listener();
};

type Answer = { sounds: TowerSound[] };
async function read(): Promise<void> {
  try {
    show({ sounds: (await call<Answer>("/api/tower-sounds", "GET")).sounds, problem: null });
  } catch (error) {
    const problem = asNotice(error);
    console.error(`[${problem.code}] Tower sounds: ${problem.message}`);
    show({ ...here, problem });
    // The next part that needs them asks again.
    asked = false;
  }
}

/** `needed` asks for the list. */
export function useTowerSounds(needed: boolean) {
  const { sounds, problem } = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => here,
    () => NOTHING,
  );
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!needed || asked) return;
    asked = true;
    void read();
  }, [needed]);
  return {
    sounds,
    problem,
    saving,
    again: () => {
      asked = true;
      void read();
    },
    /** Keep a note and a length. Resolves to false, with the reason in `problem`, when it did not. */
    note: async (number: number, note: string, lengthMs: number | null): Promise<boolean> => {
      setSaving(true);
      try {
        const body = { number, note, lengthMs };
        show({
          sounds: (await call<Answer>("/api/tower-sounds", "POST", body)).sounds,
          problem: null,
        });
        return true;
      } catch (error) {
        const found = asNotice(error);
        console.error(`[${found.code}] Tower sounds: ${found.message}`);
        show({ ...here, problem: found });
        return false;
      } finally {
        setSaving(false);
      }
    },
  };
}
export type TowerSoundsHere = ReturnType<typeof useTowerSounds>;
