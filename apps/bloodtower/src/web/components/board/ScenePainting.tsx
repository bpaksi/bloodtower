"use client";

import { useEffect, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";

const urlOf = (file: string): string =>
  /^(\/|https?:|blob:)/.test(file) ? file : packStillImageUrl(file);

/** The image to show for a painting, or null when it failed (a warning replacement shows instead). */
export const paintingSrc = (failed: readonly string[], file: string): string | null =>
  failed.includes(file) ? null : urlOf(file);

/**
 * A picture this narrow is a pack's placeholder file for art nobody has painted yet. It loads, so
 * no error says so, and it would fill the frame with one flat colour. 0 is a drawing with no size.
 */
export const isUnpainted = (naturalWidth: number): boolean =>
  naturalWidth > 0 && naturalWidth <= 64;

/** What this page has already logged: a scene that comes back does not say it again. */
const reported = new Set<string>();

/**
 * Records the image that just failed for `file`, and logs it once with the scene's own code
 * (decision 0003). No playable stand-in art shows; a warning replacement takes its place.
 */
export const failPainting = (
  code: string,
  failed: readonly string[],
  file: string,
  /** What shows in its place, when another pack picture takes over. */
  instead?: string,
): readonly string[] => {
  if (failed.includes(file)) return failed;
  if (!reported.has(`${code} ${file}`)) {
    reported.add(`${code} ${file}`);
    const then = instead ?? "No picture shows.";
    void reportPageLog({
      level: "error",
      code,
      message: `The painting ${file} could not be loaded from ${urlOf(file)}. ${then}`,
      source: "board",
    });
  }
  return [...failed, file];
};

/** Warning replacement rendered when a pack scene painting fails to load (#1361). */
export function MissingPainting({ code }: { code: string }) {
  return (
    <div className="bt-scene-painting-missing" data-painting-missing={code} role="status">
      <span>Missing artwork ({code})</span>
    </div>
  );
}

/**
 * A painting that fills the art frame behind a scene. A new one fades in over the last, so the
 * frame never goes empty between two places. One that cannot be loaded is logged with the scene's
 * own code (decision 0003), and a warning replacement takes its place.
 */
export function ScenePainting({
  file,
  code,
  grade,
  still = false,
  onLost,
}: {
  /** A file in the pack's `assets/`, or a path in the web build's `public/`. */
  file: string;
  /** The error code a missing picture is logged with. */
  code: string;
  /** A colour treatment, by name (`scenes.css`). */
  grade?: string | undefined;
  /** No slow drift. */
  still?: boolean;
  /** The scene has a better picture than the stand-in: it is told, and gives another `file`. */
  onLost?: ((file: string) => void) | undefined;
}) {
  const [stack, setStack] = useState<readonly string[]>([file]);
  const [failed, setFailed] = useState<readonly string[]>([]);
  /** The scene has a better picture than this one: the painting before it stays under the next. */
  const giveUp = (shown: string) => {
    setStack((now) => now.filter((item) => item !== shown));
    onLost?.(shown);
  };
  useEffect(() => {
    setStack((now) => (now.at(-1) === file ? now : [...now.slice(-1), file]));
  }, [file]);
  return (
    <div
      className="bt-scene-painting"
      data-scene-painting={file}
      data-grade={grade}
      data-still={still ? "" : undefined}
      aria-hidden="true"
    >
      {stack.map((shown) => {
        const src = paintingSrc(failed, shown);
        return src === null ? (
          <MissingPainting key={shown} code={code} />
        ) : (
          // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
          <img
            key={shown}
            src={src}
            alt=""
            onLoad={(event) => {
              if (!onLost || shown !== file || !isUnpainted(event.currentTarget.naturalWidth)) {
                return;
              }
              void reportPageLog({
                level: "debug",
                code: `${code}-unpainted`,
                message: `The painting ${shown} is a placeholder file. The place's own picture shows.`,
                source: "board",
              });
              giveUp(shown);
            }}
            onError={() => {
              if (onLost && shown === file) {
                failPainting(code, [], shown, "The place's own picture shows.");
                giveUp(shown);
                return;
              }
              const lost = failPainting(code, failed, shown);
              setFailed((now) => [...new Set([...now, ...lost])]);
            }}
          />
        );
      })}
    </div>
  );
}
