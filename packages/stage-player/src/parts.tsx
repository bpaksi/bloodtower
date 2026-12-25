"use client";
// The pieces <StagePlayer /> and <TimelinePlayer /> both draw.
import { type Ref, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { HeldLiving, HeldMedia } from "./controller.ts";
import type { StageErrorCode } from "./errors.ts";
import { mouthPointMask } from "./lipsync.ts";
import { poseTransform } from "./motion.ts";
import type { StageLibrary } from "./plan.ts";
import { MOUTH_FRAMES, type ResolvedSpeaker } from "./portrait.ts";

const cssUrl = (url: string): string => `url(${JSON.stringify(url)})`;

const REDUCED = "(prefers-reduced-motion: reduce)";
const motionQuery = (): MediaQueryList | undefined =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(REDUCED)
    : undefined;

export const reducedMotion = (): boolean => motionQuery()?.matches === true;

const onMotionChange = (changed: () => void): (() => void) => {
  const query = motionQuery();
  query?.addEventListener?.("change", changed);
  return () => query?.removeEventListener?.("change", changed);
};

/** Whether the browser asks for reduced motion, kept up to date. */
export const useReducedMotion = (): boolean =>
  useSyncExternalStore(onMotionChange, reducedMotion, () => false);

/** The part of the mouth sprite that shows one frame. */
export const mouthPosition = (frame: number): string => `${(frame / (MOUTH_FRAMES - 1)) * 100}% 0`;

type SpeakerFigureProps = {
  readonly speaker: ResolvedSpeaker;
  readonly library: StageLibrary;
  readonly mouthRef?: Ref<HTMLDivElement> | undefined;
  /** The mouth to show. Left out when the caller moves the mouth itself, through `mouthRef`. */
  readonly mouth?:
    | { readonly frame: number; readonly shape?: string | undefined; readonly timed: boolean }
    | undefined;
};

/** A speaker's portrait, with the mouth set laid on its anchor. */
export function SpeakerFigure({ speaker, library, mouthRef, mouth }: SpeakerFigureProps) {
  const url = (file: string | undefined): string | undefined =>
    file === undefined ? undefined : (library.resolveUrl?.(file) ?? file);
  const portraitUrl = url(speaker.portrait?.file);
  const mouthsUrl = url(speaker.mouths?.file);
  const anchorUrl = url(speaker.anchor?.file);
  // The anchor mask wins; without one, the portrait's calibrated point anchors the mouth.
  const portraitId = speaker.portrait?.id;
  const point =
    anchorUrl !== undefined || portraitId === undefined
      ? undefined
      : library.mouthAnchor?.(portraitId);
  const mask =
    anchorUrl !== undefined
      ? cssUrl(anchorUrl)
      : point === undefined
        ? undefined
        : mouthPointMask(point);
  return (
    <figure
      className="stage-speaker"
      data-character={speaker.character}
      data-mood={speaker.mood ?? ""}
      data-mood-fallback={String(speaker.moodFellBack)}
    >
      {portraitUrl !== undefined && (
        <img
          className="stage-portrait"
          src={portraitUrl}
          alt={speaker.character}
          data-portrait=""
          data-asset-id={speaker.portrait?.id}
        />
      )}
      {mouthsUrl !== undefined && (
        <div
          ref={mouthRef}
          className="stage-mouth"
          style={{
            backgroundImage: cssUrl(mouthsUrl),
            backgroundSize: `${MOUTH_FRAMES * 100}% 100%`,
            ...(mouth === undefined ? {} : { backgroundPosition: mouthPosition(mouth.frame) }),
            ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
          }}
          {...(mouth === undefined
            ? {}
            : {
                "data-mouth-frame": mouth.frame,
                "data-mouth-shape": mouth.shape,
                "data-lipsync": mouth.timed ? "timed" : "cycle",
              })}
          data-anchor={speaker.anchor?.id}
          data-anchor-point={point && `${point.x},${point.y}`}
        />
      )}
    </figure>
  );
}

type HeldPictureProps = {
  readonly media: HeldMedia;
  readonly library: StageLibrary;
  readonly transition: string | undefined;
  readonly leaving?: boolean;
  readonly onError: (message: string, code: StageErrorCode) => void;
};

/** A picture a timeline left on show, every image where it was. */
export function HeldPicture({
  media,
  library,
  transition,
  leaving = false,
  onError,
}: HeldPictureProps) {
  const files = media.stack?.map((layer) => layer.file) ?? [media.file ?? ""];
  return (
    <div
      className="stage-layer stage-picture"
      data-asset-id={media.id}
      data-transition={transition}
      data-held=""
      {...(leaving ? { "data-leaving": "" } : { "data-current": "" })}
    >
      {files.map((file, index) => {
        const pose = media.poses?.[index];
        return (
          <img
            // biome-ignore lint/suspicious/noArrayIndexKey: the images of a stack have an order, and two may share a file.
            key={index}
            src={library.resolveUrl?.(file) ?? file}
            alt=""
            decoding="sync"
            crossOrigin={media.living === undefined ? undefined : "anonymous"}
            style={pose && { transform: poseTransform(pose) }}
            onError={(event) => {
              event.currentTarget.hidden = true;
              onError(
                `stage-player: picture \`${file}\` of \`${media.id}\` could not be loaded.`,
                "STAGE_PICTURE",
              );
            }}
          />
        );
      })}
      {media.living !== undefined && <HeldCanvas living={media.living} onError={onError} />}
    </div>
  );
}

/** The canvas a beat left, still drawn. It goes when the picture does. */
function HeldCanvas({
  living,
  onError,
}: {
  readonly living: HeldLiving;
  readonly onError: HeldPictureProps["onError"];
}) {
  const host = useRef<HTMLDivElement>(null);
  const report = useRef(onError);
  report.current = onError;
  // Before the browser draws, so the canvas is never missing for a frame.
  useLayoutEffect(() => {
    const { picture, now, quality } = living;
    const el = host.current;
    if (el === null || !picture.alive) return;
    picture.take({ report: (message, code) => report.current(message, code) });
    picture.attach(el);
    let raf = 0;
    const step = () => {
      const moves = picture.draw(now(), { quality, measure: !document.hidden });
      raf = moves ? requestAnimationFrame(step) : 0;
    };
    step();
    return () => {
      cancelAnimationFrame(raf);
      picture.detach();
    };
  }, [living]);
  return <div className="stage-living" ref={host} />;
}
