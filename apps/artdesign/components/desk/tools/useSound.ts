"use client";

// One open sound at a time (#1305). The first play of a big file can take half a minute while
// GameFoundry downloads it, so the wait is shown and can be stopped. The file is held by this page
// only: hearing a sound keeps nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { asNotice } from "../../api.ts";

export type Playing = { url: string; waiting: boolean; seconds?: number | undefined };

export function useSound(onError: (where: string, error: unknown) => void) {
  const [now, setNow] = useState<Playing | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const asked = useRef<AbortController | null>(null);
  /** What was heard already, so it plays again at once. */
  const held = useRef(new Map<string, string>());
  const stop = useCallback(() => {
    asked.current?.abort();
    asked.current = null;
    audio.current?.pause();
    audio.current = null;
    setNow(null);
  }, []);
  useEffect(() => {
    const files = held.current;
    return () => {
      asked.current?.abort();
      audio.current?.pause();
      for (const file of files.values()) URL.revokeObjectURL(file);
      files.clear();
    };
  }, []);
  const fail = useRef(onError);
  fail.current = onError;
  const play = useCallback(
    async (url: string) => {
      stop();
      const mine = new AbortController();
      asked.current = mine;
      setNow({ url, waiting: true });
      try {
        let file = held.current.get(url);
        if (file === undefined) {
          const response = await fetch(url, { signal: mine.signal });
          if (!response.ok) throw ((await response.json()) as { error: unknown }).error;
          const blob = await response.blob();
          if (mine.signal.aborted) return;
          file = URL.createObjectURL(blob);
          held.current.set(url, file);
        }
        const sound = new Audio(file);
        audio.current = sound;
        sound.onended = () => audio.current === sound && stop();
        await sound.play();
        if (audio.current !== sound) return sound.pause();
        const seconds = Number.isFinite(sound.duration) ? sound.duration : undefined;
        setNow({ url, waiting: false, seconds });
      } catch (error) {
        // Stopped by the author, or by the next sound.
        if (mine.signal.aborted) return;
        stop();
        fail.current("play the sound", asNotice(error));
      }
    },
    [stop],
  );
  /** From its start again, to hear it with the beat. */
  const again = useCallback(() => {
    if (audio.current) audio.current.currentTime = 0;
  }, []);
  return { now, play, stop, again };
}
