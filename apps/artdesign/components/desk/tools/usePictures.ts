"use client";

// The folders of pictures made by hand (#1301): what the author saved there becomes takes when a beat
// opens and on Refresh.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Look } from "../../../lib/server/pictures.ts";
import { asNotice, call } from "../../api.ts";

export type Pictures = {
  /** The last look, or null before there was one. */
  look: Look | null;
  failed: string;
  looking: boolean;
  /** Goes up when takes came in, so the lists of takes are read again. */
  came: number;
  refresh: () => Promise<void>;
};

export function usePictures(pack: string, rows: readonly string[]): Pictures {
  const [look, setLook] = useState<Look | null>(null);
  const [failed, setFailed] = useState("");
  const [looking, setLooking] = useState(false);
  const [came, setCame] = useState(0);
  const key = JSON.stringify([...new Set(rows)].sort());
  const live = useRef("");
  const refresh = useCallback(async () => {
    const asked = `${pack} ${key}`;
    live.current = asked;
    const pieces = JSON.parse(key) as string[];
    if (pieces.length === 0) return;
    setLooking(true);
    setFailed("");
    try {
      const next = await call<Look>("/api/pictures", "POST", {
        action: "look",
        pack,
        rows: pieces,
      });
      if (live.current !== asked) return;
      setLook(next);
      if (next.found.length > 0) setCame((count) => count + 1);
    } catch (error) {
      if (live.current !== asked) return;
      const notice = asNotice(error);
      console.error(`[${notice.code}] the picture folders: ${notice.message}`);
      setFailed(`${notice.message} (${notice.code})`);
    } finally {
      if (live.current === asked) setLooking(false);
    }
  }, [pack, key]);
  useEffect(() => {
    void refresh();
    return () => {
      live.current = "";
    };
  }, [refresh]);
  return { look, failed, looking, came, refresh };
}
