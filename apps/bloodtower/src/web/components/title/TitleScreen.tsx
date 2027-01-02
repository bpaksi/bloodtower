"use client";

import { StagePlayer } from "@dark-tower/stage-player";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Channel } from "../../lib/audio/levels.ts";
import { macPointer } from "../../lib/audio/macPointer.ts";
import {
  type PreviewCode,
  type PreviewStatus,
  previewLog,
  previewPlaying,
  previewRefused,
} from "../../lib/audio/preview.ts";
import { useOpenBoard, useStoryAudio } from "../../lib/audio/storyAudio.tsx";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { ScreenMarkBadge } from "../../lib/ScreenMarkBadge.tsx";
import { keeperBaseUrl } from "../board/keeperLines.ts";
import {
  type Shell,
  ShellBackdrop,
  useBasePack,
  useShellBackdropFromPack,
} from "../board/ShellBackdrop.tsx";
import { SoundDialog } from "../board/SoundDialog.tsx";
import { logStageError } from "../board/StageLayer.tsx";
import "../../styles/title-screen.css";
import { BLOOD_TOWER_BANNER_SRC } from "./banner.ts";
import {
  type ActiveIntro,
  createIntroBeatHandlers,
  INTRO_BEAT,
  INTRO_CAPTIONS_URL,
  INTRO_MOVIE_URL,
  pickIntroSource,
} from "./introMovie.ts";

const pageSize = () => ({ width: window.innerWidth, height: window.innerHeight });

type IntroState = "idle" | "playing" | "paused" | "error";

/** Visual testing (#867): the landing, with the intro movie open, or with the Sound dialog. */
export const TITLE_VISUAL_STATES = ["landing", "intro", "sound"] as const;
export type TitleVariant = (typeof TITLE_VISUAL_STATES)[number];
export const TITLE_SCREEN = defineScreen({
  screen: "shell.title",
  role: "storyboard",
  variants: TITLE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/title/TitleScreen.tsx",
});

/** The intro draws over the Sound dialog when both are open. */
export const titleVariant = (introOpen: boolean, soundOpen: boolean): TitleVariant =>
  introOpen ? "intro" : soundOpen ? "sound" : "landing";

const isLinkTarget = (event: Event) => {
  const active = document.activeElement;
  if (active instanceof Element && active.closest("a")) return true;
  return event.target instanceof Element && Boolean(event.target.closest("a"));
};

const isIntroControlTarget = (event: Event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest('[data-action="intro-play"], [data-action="intro-close"], [data-intro-popover]')
  ) {
    return true;
  }
  return Boolean(document.querySelector("[data-intro-popover]"));
};

/**
 * A click anywhere on the screen ID badge (#883). Its ID and padding take no pointer events, so a
 * click there targets what is behind the badge and only the spot tells. A key on its Copy button
 * clicks at (0, 0), so the target tells that one.
 */
const isScreenBadgeClick = (event: MouseEvent) => {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("[data-screen-badge]")) return true;
  const box = document.querySelector("[data-screen-badge]")?.getBoundingClientRect();
  if (!box) return false;
  return (
    event.clientX >= box.left &&
    event.clientX <= box.right &&
    event.clientY >= box.top &&
    event.clientY <= box.bottom
  );
};

/**
 * A click on the landing screen opens the Story board on a Mac (a fine pointer).
 * That open stays in this document, so the audio context keeps playing.
 * Links, Sound, the intro movie controls, and the screen ID badge keep their own job.
 * A key unlocks audio and stays on `/`.
 */
const opensBoard = (event: Event) => {
  if (!event.isTrusted || !macPointer()) return false;
  if (!(event instanceof MouseEvent)) return false;
  if (isLinkTarget(event)) return false;
  if (isIntroControlTarget(event)) return false;
  if (isScreenBadgeClick(event)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest(
      '[data-action="sound"], [data-action="sound-toggle"], [data-action="fullscreen"], [data-fullscreen-status], [data-sound-dialog], .bt-sound-backdrop',
    )
  ) {
    return false;
  }
  return true;
};

const unlocksAudio = (event: Event) => {
  if (!macPointer()) return false;
  if (isIntroControlTarget(event)) return false;
  if (event instanceof KeyboardEvent) {
    if (event.key === "Tab" || event.metaKey || event.ctrlKey) return false;
    if (isLinkTarget(event)) return false;
    return true;
  }
  if (event instanceof MouseEvent) {
    if (isLinkTarget(event)) return false;
    return true;
  }
  return false;
};

/**
 * On an upright page the crown and the lettering are a second piece of the painting (`::after` in
 * `title-screen.css`). It is the beat's own, and `none` while loading or when the pack is missing.
 */
const titleStrip = (shell: Shell): CSSProperties =>
  ({
    "--bt-shell-painting": shell.kind === "beat" ? `url("${shell.painting}")` : "none",
  }) as CSSProperties;

/** Logs a missing base-pack Keeper portrait on the title screen (decision 0003, #1362). */
export const reportKeeperPortraitError = (): void => {
  void reportPageLog({
    level: "error",
    code: "keeper-portrait",
    message: "The Keeper portrait could not be loaded from the base pack.",
    source: "board",
    screen: "title",
  });
};

/** Base-pack Keeper portrait in the title seal, set after mount so SSR/dev origins match (#1362). */
export function KeeperSeal({
  src,
  broken,
  onError,
}: {
  src: string | null;
  broken: boolean;
  onError: () => void;
}) {
  if (broken) {
    return (
      <span className="bt-title-keeper-missing" role="status" data-keeper-portrait-missing="">
        Keeper missing (BT-KEEPER-LOAD)
      </span>
    );
  }
  if (src === null) return null;
  return (
    // biome-ignore lint/performance/noImgElement: base-pack Keeper portrait on the session host
    <img src={src} alt="The Keeper" width={64} height={64} onError={onError} />
  );
}

/** Opening title. The banner box stays open until Illusionist records a lockup path. */
export function TitleScreen() {
  const basePack = useBasePack();
  const shell = useShellBackdropFromPack(basePack, "shell.landing");
  const audio = useStoryAudio();
  const openBoard = useOpenBoard();
  const [soundOpen, setSoundOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewStatus | null>(null);
  const previewPress = useRef(0);
  /** Drops the Test line, and whatever a press still on its way would say. */
  const clearPreview = () => {
    previewPress.current += 1;
    setPreview(null);
  };
  const [activeIntro, setActiveIntro] = useState<ActiveIntro | null>(null);
  const [introKey, setIntroKey] = useState(0);
  const introOpen = activeIntro !== null;
  const [introState, setIntroState] = useState<IntroState>("idle");
  const [returning, setReturning] = useState(false);
  const [introError, setIntroError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenNote, setFullscreenNote] = useState<string | null>(null);
  const [keeperPortraitSrc, setKeeperPortraitSrc] = useState<string | null>(null);
  const [keeperPortraitBroken, setKeeperPortraitBroken] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const introButtonRef = useRef<HTMLButtonElement | null>(null);
  // Only the Mac at the TV plays sound, so only it draws the switch.
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(macPointer());
    setKeeperPortraitSrc(`${keeperBaseUrl()}portrait.png`);
    const syncFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  const unlockMac = () => {
    if (!macPointer()) return;
    audio.unlock();
  };
  const unlockRef = useRef(unlockMac);
  unlockRef.current = unlockMac;
  const openRef = useRef(openBoard);
  openRef.current = openBoard;

  const playMovie = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setIntroError(null);
    video.play().catch((error: unknown) => {
      // Skip leaves the page while the movie is still starting.
      if (error instanceof DOMException && error.name === "AbortError") return;
      void reportPageLog({
        level: "error",
        code: "intro-play",
        message: `Intro movie playback failed. ${error instanceof Error ? error.message : String(error)}`,
        source: "board",
        screen: "title",
      });
      setIntroState("error");
      setIntroError("Could not start the intro movie (BT-INTRO-PLAY).");
    });
  }, []);

  /** The intro has the room to itself: the landing's sound steps out, and comes back with it. */
  const openIntro = () => {
    audio.duck(0);
    if (!audio.muted) unlockMac();
    setIntroError(null);
    setIntroState("idle");
    setIntroKey((n) => n + 1);
    setActiveIntro(pickIntroSource(basePack));
  };

  const duckRef = useRef(audio.duck);
  duckRef.current = audio.duck;
  // Leaving the page with the intro open still gives the sound back to the board.
  useEffect(() => () => duckRef.current(1), []);
  const closeIntro = useCallback(() => {
    videoRef.current?.pause();
    duckRef.current(1);
    setReturning(false);
    setActiveIntro(null);
    setIntroState("idle");
    setIntroError(null);
    introButtonRef.current?.focus({ preventScroll: true });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: introKey resets the synchronous fatal guard for each open.
  const introHandlers = useMemo(
    () =>
      createIntroBeatHandlers({
        landingRef: activeIntro?.kind === "beat" ? activeIntro.landingRef : undefined,
        onStart: () => setIntroState("playing"),
        onClose: closeIntro,
        onFatal: (reason) => {
          void reportPageLog({
            level: "error",
            code: reason === "picture-load" ? "intro-load" : "intro-play",
            message:
              reason === "picture-load"
                ? "Intro beat first picture could not be loaded."
                : "Intro beat resolved to no timeline.",
            source: "board",
            screen: "title",
          });
          setIntroState("error");
          setIntroError("Intro could not be played (BT-INTRO-PLAY).");
        },
      }),
    [activeIntro, introKey, closeIntro],
  );

  useEffect(() => {
    if (activeIntro?.kind === "movie") playMovie();
  }, [activeIntro, playMovie]);

  useEffect(() => {
    const onClick = (event: Event) => {
      if (unlocksAudio(event)) unlockRef.current();
      if (opensBoard(event)) openRef.current();
    };
    const onKey = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === "Escape" && introOpen) {
        event.preventDefault();
        closeIntro();
        return;
      }
      if (unlocksAudio(event)) unlockRef.current();
    };
    window.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [introOpen, closeIntro]);

  const openSound = () => {
    audio.reload();
    clearPreview();
    setSoundOpen(true);
    unlockMac();
  };

  const soundLabel = audio.muted ? "Sound off" : audio.running ? "Sound on" : "Start sound";
  const toggleSound = () => {
    if (audio.muted) {
      audio.setMuted(false);
      unlockMac();
    } else if (audio.running) audio.setMuted(true);
    else unlockMac();
  };

  const toggleFullscreen = () => {
    setFullscreenNote(null);
    const root = document.documentElement;
    if (document.fullscreenElement) {
      if (typeof document.exitFullscreen !== "function") {
        setFullscreenNote("Full screen cannot be exited by this browser.");
        return;
      }
      document.exitFullscreen().catch((error: unknown) => {
        void reportPageLog({
          level: "warn",
          code: "fullscreen-exit",
          message: `Exit full screen failed. ${error instanceof Error ? error.message : String(error)}`,
          source: "board",
          screen: "title",
        });
        setFullscreenNote("Could not leave full screen in this browser.");
      });
      return;
    }
    if (document.fullscreenEnabled === false || typeof root.requestFullscreen !== "function") {
      void reportPageLog({
        level: "warn",
        code: "fullscreen-unavailable",
        message: "Full screen API is unavailable or disabled in this browser.",
        source: "board",
        screen: "title",
      });
      setFullscreenNote("Full screen is not available in this browser.");
      return;
    }
    root.requestFullscreen().catch((error: unknown) => {
      void reportPageLog({
        level: "warn",
        code: "fullscreen-blocked",
        message: `Full screen request was blocked. ${error instanceof Error ? error.message : String(error)}`,
        source: "board",
        screen: "title",
      });
      setFullscreenNote("Full screen was blocked by this browser.");
    });
  };

  const onLevelChange = (channel: Channel, level: number) => {
    clearPreview();
    audio.setLevel(channel, level);
  };

  const testLevel = (channel: Channel) => {
    previewPress.current += 1;
    const press = previewPress.current;
    // Only the newest press speaks.
    const say = (next: PreviewStatus | null) => {
      if (press === previewPress.current) setPreview(next);
    };
    const refuse = (code: PreviewCode) => {
      void reportPageLog({ ...previewLog(channel, code), source: "board", screen: "title" });
      say(previewRefused(channel, code));
    };
    if (!macPointer()) {
      refuse("BT-PREVIEW-HOST");
      return;
    }
    unlockMac();
    audio
      .test(channel)
      .then(async (result) => {
        if (!result.ok) {
          refuse(result.code);
          return;
        }
        say(previewPlaying(channel, audio.levels[channel]));
        await result.ended;
        say(null);
      })
      .catch((error: unknown) => {
        void reportPageLog({
          level: "error",
          code: "audio-preview",
          message: `The ${channel} sample could not be played: ${
            error instanceof Error ? error.message : String(error)
          }`,
          source: "board",
          screen: "title",
        });
        refuse("BT-PREVIEW-FAILED");
      });
  };

  return (
    <div
      {...screenMark(TITLE_SCREEN, titleVariant(introOpen, soundOpen), { intro: introState })}
      className="bt-title-page"
      data-screen="title"
      style={titleStrip(shell)}
    >
      <div className="bt-title-backdrop" aria-hidden="true">
        <ShellBackdrop shell={shell} beat="shell.landing" paused={introOpen && !returning} />
      </div>
      {/* @bt-visual-ignore: an error over the same landing, in its own text; a broken pack, not screen state */}
      {shell.kind === "missing" ? (
        <p className="bt-title-fault" role={shell.failed ? "alert" : "status"}>
          {shell.failed
            ? "The landing picture could not be read (BT-LANDING-LOAD)."
            : "Base pack has no landing beat (BT-LANDING-NONE)."}
        </p>
      ) : null}
      <div className="bt-title-shell bt-ink-in">
        <div className="bt-title-seal">
          <BloodTowerBanner />
          <KeeperSeal
            src={keeperPortraitSrc}
            broken={keeperPortraitBroken}
            onError={() => {
              setKeeperPortraitBroken(true);
              reportKeeperPortraitError();
            }}
          />
        </div>
        <p className="bt-title-omen">
          “We left a light in the window.
          <br />
          Something on the hill lit one too.”
        </p>
        <nav className="bt-title-actions" aria-label="Choose where to play">
          <a
            className="bt-title-action"
            href="/board"
            onClick={(event) => {
              if (!macPointer()) return;
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              unlockMac();
              openBoard();
            }}
          >
            <span className="bt-title-action-label">Story board</span>
            <p className="bt-title-action-hint">Open the tale on the TV</p>
          </a>
          <a className="bt-title-action" href="/join">
            <span className="bt-title-action-label">Hunter</span>
            <p className="bt-title-action-hint">Join on an iPad</p>
          </a>
        </nav>
        <div className="bt-title-controls">
          {/* @bt-visual-ignore: device capability (only the Mac at the TV plays sound), not screen state */}
          {mac ? (
            <button
              type="button"
              className="bt-title-sound bt-title-toggle"
              data-action="sound-toggle"
              data-sound={audio.muted ? "off" : audio.running ? "on" : "waiting"}
              onClick={toggleSound}
            >
              {soundLabel}
            </button>
          ) : null}
          <button
            type="button"
            ref={introButtonRef}
            className="bt-title-sound"
            data-action="intro-play"
            onClick={openIntro}
          >
            Play intro
          </button>
          <button type="button" className="bt-title-sound" data-action="sound" onClick={openSound}>
            Levels
          </button>
          <button
            type="button"
            className="bt-title-sound"
            data-action="fullscreen"
            aria-pressed={isFullscreen}
            onClick={toggleFullscreen}
          >
            {/* @bt-visual-ignore: browser fullscreen state, not screen variant */}
            {isFullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
        {/* @bt-visual-ignore: browser capability notice shown only when Full screen is blocked */}
        {fullscreenNote ? (
          <p className="bt-title-fullscreen-note" role="status" data-fullscreen-status="">
            {fullscreenNote}
          </p>
        ) : null}
      </div>
      {introOpen && activeIntro ? (
        <div
          className="bt-intro-popover"
          data-intro-popover=""
          data-intro-mode={activeIntro.kind}
          data-returning={returning && introState === "playing" ? "true" : undefined}
          data-intro-state={introState}
          role="dialog"
          aria-modal="true"
          aria-label="Blood Tower intro movie"
        >
          {/* @bt-visual-ignore: pack readiness (finished shell.intro beat vs legacy movie fallback), not a separate screen variant */}
          {activeIntro.kind === "beat" ? (
            introState !== "error" ? (
              <div className="bt-intro-stage">
                {/* biome-ignore lint/performance/noImgElement: base-pack intro painting on the session host. */}
                <img
                  className="bt-intro-painting"
                  src={activeIntro.painting}
                  alt=""
                  crossOrigin="anonymous"
                  onError={introHandlers.onPaintingError}
                />
                <StagePlayer
                  library={activeIntro.library}
                  beat={{ id: INTRO_BEAT, ref: activeIntro.ref, key: introKey }}
                  variant={0}
                  muted={audio.muted}
                  cameraMoves
                  page={pageSize}
                  onBeatStart={introHandlers.onBeatStart}
                  onBeatEnd={introHandlers.onBeatEnd}
                  onTimeline={introHandlers.onTimeline}
                  onTowerCue={(cue) => {
                    void reportPageLog({
                      level: "debug",
                      code: "intro-tower-cue",
                      message: `Intro beat asked for tower cue ${cue}; the landing page does not drive the tower.`,
                      source: "board",
                      screen: "title",
                    });
                  }}
                  onError={logStageError}
                />
              </div>
            ) : null
          ) : (
            <video
              ref={videoRef}
              className="bt-intro-video"
              src={INTRO_MOVIE_URL}
              muted={audio.muted}
              playsInline
              preload="auto"
              onPlay={() => setIntroState("playing")}
              onPause={(event) => {
                if (!event.currentTarget.ended) setIntroState("paused");
              }}
              onTimeUpdate={({ currentTarget: movie }) => {
                // The last shot is the landing painting. Reveal the live menu under the
                // music tail, but keep the movie in charge of sound and input until ended.
                setReturning(movie.duration - movie.currentTime <= 3.6);
              }}
              onEnded={closeIntro}
              onError={(event) => {
                void reportPageLog({
                  level: "error",
                  code: "intro-load",
                  message: `Intro movie failed to load. ${
                    event.currentTarget.error?.message ?? "The media element reported no message."
                  }`,
                  source: "board",
                  screen: "title",
                });
                setIntroState("error");
                setIntroError("Intro movie could not be loaded (BT-INTRO-LOAD).");
              }}
            >
              <track
                default
                kind="captions"
                src={INTRO_CAPTIONS_URL}
                srcLang="en"
                label="English"
              />
            </video>
          )}
          {/* A click anywhere on the movie skips it. Skip is the one the keyboard reaches. */}
          <button
            type="button"
            className="bt-intro-scrim"
            aria-hidden="true"
            tabIndex={-1}
            onClick={closeIntro}
          />
          {introError ? (
            <p className="bt-intro-error" role="alert">
              {introError}
            </p>
          ) : null}
          <div className="bt-intro-controls">
            {activeIntro.kind === "movie" && introState === "paused" ? (
              <button
                type="button"
                className="bt-intro-control"
                data-action="intro-play"
                onClick={playMovie}
              >
                Play
              </button>
            ) : null}
            <button
              type="button"
              className="bt-intro-control"
              data-action="intro-close"
              onClick={closeIntro}
            >
              {introError ? "Back" : "Skip"}
            </button>
          </div>
        </div>
      ) : null}
      {soundOpen ? (
        <SoundDialog
          levels={audio.levels}
          muted={audio.muted}
          onLevelChange={onLevelChange}
          preview={preview}
          onTest={testLevel}
          onRestoreDefaults={() => {
            clearPreview();
            audio.restoreLevels();
          }}
          onContinue={() => setSoundOpen(false)}
        />
      ) : null}
      <ScreenMarkBadge />
    </div>
  );
}

function BloodTowerBanner() {
  if (BLOOD_TOWER_BANNER_SRC) {
    return (
      <img
        className="bt-title-banner"
        data-banner=""
        data-banner-src={BLOOD_TOWER_BANNER_SRC}
        src={BLOOD_TOWER_BANNER_SRC}
        alt="Blood Tower"
      />
    );
  }
  return (
    <svg
      className="bt-title-banner"
      data-banner=""
      data-banner-src=""
      role="img"
      aria-label="Blood Tower"
      viewBox="0 0 320 16"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M0 8 138 7 147 8 138 9ZM150 8 160 1 170 8 160 15ZM173 8 182 7 320 8 182 9Z"
      />
    </svg>
  );
}
