"use client";
// The pieces <StagePlayer /> and <TimelinePlayer /> both draw.
import {
  type CSSProperties,
  Fragment,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HeldLiving, HeldMedia } from "./controller.ts";
import type { StageErrorCode } from "./errors.ts";
import { type FoeCompositeState, type ResolvedFoe, resolveFoeComposite } from "./frame.ts";
import { mouthPointMask } from "./lipsync.ts";
import { poseTransform } from "./motion.ts";
import type { StageLibrary } from "./plan.ts";
import type { PlacedMouth, ResolvedSpeaker } from "./portrait.ts";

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

/** The part of the mouth sprite that shows one frame, in a set of this many. */
export const mouthPosition = (frame: number, frames: number): string =>
  `${(frame / (frames - 1)) * 100}% 0`;

/** Moves a strip of mouths so that one of them is in its window. */
export const stripTransform = (frame: number, frames: number): string =>
  `translateX(${(-frame / frames) * 100}%)`;

/** A picture's shape until it has loaded. */
const WIDE = 16 / 9;

type PlacedMouthProps = {
  readonly placed: PlacedMouth;
  readonly library: StageLibrary;
  /** The picture's width over its height. */
  readonly ratio?: number | undefined;
  /** The picture fills its frame, as in a scene, or is shown whole, as a portrait is. */
  readonly fit: "cover" | "contain";
  readonly frame?: number | undefined;
  readonly mouthRef?: Ref<HTMLDivElement> | undefined;
  readonly onError?: ((url: string) => void) | undefined;
};

/**
 * A mouth on its place on a picture (#1279). The box has the picture's own shape, so a share of the
 * painting is a share of the box wherever the frame crops it. Closed, it draws nothing: the painting
 * has a closed mouth.
 */
export function MouthOnPicture(props: PlacedMouthProps) {
  const { talk, mouths } = props.placed;
  if (mouths === undefined) return null;
  const { file } = mouths.media;
  const url = file === undefined ? "" : (props.library.resolveUrl?.(file) ?? file);
  const percent = (share: number) => `${Math.round(share * 1_000_000) / 10_000}%`;
  return (
    <div
      className="stage-face"
      data-fit={props.fit}
      style={
        {
          "--ratio": props.ratio ?? WIDE,
          ...(talk.chin === undefined
            ? {}
            : { clipPath: `inset(0 0 ${percent(1 - talk.chin)} 0)` }),
        } as CSSProperties
      }
    >
      <div
        ref={props.mouthRef}
        className="stage-talk"
        data-mouths={mouths.media.id}
        data-frames={mouths.frames}
        {...(props.frame === undefined ? {} : { "data-mouth-frame": props.frame })}
        style={{
          left: percent(talk.x),
          top: percent(talk.y),
          width: percent(talk.width),
          transform: `translate(-50%, -50%) rotate(${talk.tilt ?? 0}deg)`,
          opacity: props.frame === undefined ? 0 : 1,
        }}
      >
        <img
          src={url}
          alt=""
          decoding="sync"
          style={{
            width: `${mouths.frames * 100}%`,
            transform: stripTransform(props.frame ?? 0, mouths.frames),
          }}
          onError={() => props.onError?.(url)}
        />
      </div>
    </div>
  );
}

type SpeakerFigureProps = {
  readonly speaker: ResolvedSpeaker;
  readonly library: StageLibrary;
  readonly mouthRef?: Ref<HTMLDivElement> | undefined;
  /** The mouth to show. Left out when the caller moves the mouth itself, through `mouthRef`. */
  readonly mouth?:
    | {
        readonly frame: number;
        readonly shape?: string | undefined;
        readonly timed: boolean;
        /** Closed: nobody speaks, or somebody else does. */
        readonly closed?: boolean | undefined;
      }
    | undefined;
  readonly onError?: ((url: string) => void) | undefined;
};

/** A speaker's portrait, with the mouth set laid on its anchor. */
export function SpeakerFigure(props: SpeakerFigureProps) {
  const { speaker, library, mouthRef, mouth } = props;
  const [ratio, setRatio] = useState<number>();
  const url = (file: string | undefined): string | undefined =>
    file === undefined ? undefined : (library.resolveUrl?.(file) ?? file);
  const portraitUrl = url(speaker.portrait?.file);
  // A place on the portrait itself wins over the older set and anchor.
  const { placed } = speaker;
  const mouthsUrl = placed === undefined ? url(speaker.mouths?.file) : undefined;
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
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            if (naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
          }}
        />
      )}
      {placed !== undefined && (
        <MouthOnPicture
          placed={placed}
          library={library}
          ratio={ratio ?? 3 / 4}
          fit="contain"
          frame={mouth?.closed ? undefined : mouth?.frame}
          mouthRef={mouthRef}
          onError={props.onError}
        />
      )}
      {mouthsUrl !== undefined && (
        <div
          ref={mouthRef}
          className="stage-mouth"
          style={{
            backgroundImage: cssUrl(mouthsUrl),
            backgroundSize: `${speaker.frames * 100}% 100%`,
            ...(mouth === undefined
              ? {}
              : { backgroundPosition: mouthPosition(mouth.frame, speaker.frames) }),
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
  /** A picture hides it now, so its canvas is given back. The flat images stay. */
  readonly covered: boolean;
  readonly onError: (message: string, code: StageErrorCode) => void;
};

const percent = (share: number): string => `${Math.round(share * 1_000_000) / 10_000}%`;

type FoeOnPictureProps = {
  readonly foe: ResolvedFoe;
  readonly composite: FoeCompositeState;
  /** The painting's width over its height (defaults to 16/9 until loaded). */
  readonly ratio?: number | undefined;
  readonly onError?: ((url: string) => void) | undefined;
};

const FOE_EFFECT_BASE_OPACITY: Readonly<Record<string, number>> = {
  glow: 0.85,
  aura: 0.45,
  smoke: 0.5,
  sparks: 0.9,
};

/**
 * Dynamic transparent foe layered in painting-normalized coordinates (#1410):
 * Layer 3 (`foe-shadow`), Layer 4 (`foe` with alpha-masked environment tint),
 * and Layer 5 (`foe-effects`). Mounted inside `.stage-carrier` so camera poses and
 * `object-fit: cover` stay locked to the painting in non-16:9 viewports.
 */
export function FoeOnPicture({ foe, composite, ratio, onError }: FoeOnPictureProps) {
  const { anchor, scale, shadow, tint, filterCss, effects, reducedMotion } = composite;
  const shadowBlurPx = Math.round(shadow.blur * 24 * 100) / 100;
  return (
    <div
      className="stage-face stage-foe-face"
      data-fit="cover"
      style={{ "--ratio": ratio ?? WIDE } as CSSProperties}
    >
      {shadow.opacity > 0 && (
        <div
          className="stage-foe-shadow"
          data-composite-layer="foe-shadow"
          data-foe-id={foe.id}
          style={{
            left: percent(anchor.x),
            top: percent(anchor.y + shadow.offsetY),
            width: percent(shadow.width),
            height: percent(shadow.height),
            opacity: shadow.opacity,
            filter: shadowBlurPx > 0 ? `blur(${shadowBlurPx}px)` : undefined,
          }}
        />
      )}
      <div
        className="stage-foe-box"
        data-composite-layer="foe"
        data-foe-id={foe.id}
        data-foe-asset={foe.assetId}
        style={{
          left: percent(anchor.x),
          top: percent(anchor.y),
          height: percent(scale),
        }}
      >
        <img
          className="stage-foe-image"
          src={foe.url}
          alt=""
          decoding="sync"
          style={filterCss === undefined ? undefined : { filter: filterCss }}
          onError={() => onError?.(foe.url)}
        />
        {tint !== undefined && tint.strength > 0 && (
          <div
            className="stage-foe-tint"
            data-foe-tint={tint.color}
            style={{
              backgroundColor: tint.color,
              opacity: tint.strength,
              maskImage: cssUrl(foe.url),
              WebkitMaskImage: cssUrl(foe.url),
            }}
          />
        )}
        {effects.length > 0 && (
          <div
            className="stage-foe-effects"
            data-composite-layer="foe-effects"
            data-reduced-motion={reducedMotion ? "true" : undefined}
          >
            {effects.map((effect, index) => {
              const place = effect.place ?? { x: 0, y: 0, width: 1, height: 1 };
              const baseOpacity = FOE_EFFECT_BASE_OPACITY[effect.kind] ?? 0.5;
              const opacity =
                Math.round(Math.min(1, Math.max(0, baseOpacity * effect.strength)) * 10_000) /
                10_000;
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: foe effects have a fixed authored order.
                  key={`${effect.kind}-${index}`}
                  className={`stage-foe-effect stage-foe-effect--${effect.kind}`}
                  data-foe-effect={effect.kind}
                  data-reduced-motion={reducedMotion ? "true" : undefined}
                  style={
                    {
                      left: percent(place.x),
                      top: percent(place.y),
                      width: percent(place.width),
                      height: percent(place.height),
                      opacity,
                      "--foe-effect-color": effect.color,
                      "--foe-effect-opacity": String(opacity),
                      "--foe-effect-duration": `${Math.round((3000 / effect.speed) * 10) / 10}ms`,
                    } as CSSProperties
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** A picture a timeline left on show, every image where it was. */
export function HeldPicture({
  media,
  library,
  transition,
  leaving = false,
  covered,
  onError,
}: HeldPictureProps) {
  const files = media.stack?.map((layer) => layer.file) ?? [media.file ?? ""];
  const heldComposite =
    media.foe === undefined
      ? undefined
      : resolveFoeComposite(media.foe.slot, media.foe.foe, {
          imageCount: files.length,
          reducedMotion: media.foe.reducedMotion,
        });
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
        const showFoe =
          media.foe !== undefined &&
          heldComposite !== undefined &&
          index === heldComposite.slotOver;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the images of a stack have an order, and two may share a file.
          <Fragment key={index}>
            <img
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
            {showFoe && media.foe !== undefined && heldComposite !== undefined && (
              <div
                className="stage-carrier stage-foe-carrier"
                data-composite-layer="foe-stack"
                style={{ transform: poseTransform(media.foe.pose) }}
              >
                <FoeOnPicture
                  foe={media.foe.foe}
                  composite={heldComposite}
                  ratio={media.foe.ratio}
                  onError={(brokenUrl) =>
                    onError(
                      `stage-player: foe picture \`${brokenUrl}\` could not be loaded.`,
                      "STAGE_PICTURE",
                    )
                  }
                />
              </div>
            )}
          </Fragment>
        );
      })}
      {media.living !== undefined && !covered ? (
        <HeldCanvas living={media.living} onError={onError} />
      ) : null}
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
    const draw = (measure: boolean) => {
      const moves = picture.draw(now(), { quality, measure });
      raf = moves ? requestAnimationFrame(step) : 0;
    };
    const step = () => draw(!document.hidden);
    draw(false);
    return () => {
      cancelAnimationFrame(raf);
      picture.detach();
    };
  }, [living]);
  return <div className="stage-living" ref={host} />;
}
