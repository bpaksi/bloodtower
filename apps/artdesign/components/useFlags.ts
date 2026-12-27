"use client";

// The game's flags for the open pack (#1345). Read when the pack is, and again when the author comes
// back to this window, since they may have been playing.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Flags } from "../lib/flags.ts";
import { asNotice, call, type Notice } from "./api.ts";

export type FlagsHere = {
  /** Undefined until they are read. */
  all: Flags | undefined;
  problem: Notice | null;
  busy: boolean;
  again: () => void;
  /** Close a flag, or open it again. */
  mark: (id: string, done: boolean) => void;
  /** The words to take to T3 for one flag. */
  prompt: (beat: string, id: string) => Promise<string>;
};

/** `version` changes when the pack does. */
export function useFlags(pack: string, version: unknown): FlagsHere {
  const [all, setAll] = useState<{ pack: string; flags: Flags } | null>(null);
  const [problem, setProblem] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  /** Only the last answer counts. */
  const turn = useRef(0);
  const ask = useCallback(
    async (job: () => Promise<Flags>) => {
      const mine = ++turn.current;
      try {
        const flags = await job();
        if (mine !== turn.current) return;
        setAll({ pack, flags });
        setProblem(null);
      } catch (error) {
        const notice = asNotice(error);
        console.error(`[${notice.code}] flags: ${notice.message}`);
        if (mine === turn.current) setProblem(notice);
      }
    },
    [pack],
  );
  const read = useCallback(
    () => void ask(() => call<Flags>(`/api/flags?pack=${encodeURIComponent(pack)}`, "GET")),
    [ask, pack],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is why it is read again.
  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [read, version]);
  return {
    all: all?.pack === pack ? all.flags : undefined,
    problem,
    busy,
    again: read,
    mark: (id, done) => {
      setBusy(true);
      void ask(() => call<Flags>("/api/flags", "POST", { action: "done", pack, id, done })).finally(
        () => setBusy(false),
      );
    },
    prompt: async (beat, id) =>
      (await call<{ prompt: string }>("/api/flags", "POST", { action: "prompt", pack, beat, id }))
        .prompt,
  };
}
