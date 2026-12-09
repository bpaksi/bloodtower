"use client";

// A row's inline thumbnail or audio player. A file that fails to load is shown, logged and
// reported with its error code (decision 0003), never left as a broken image or a silent player.
import { useState } from "react";
import type { Media } from "../lib/rows.ts";

export type MediaError = { code: "GF_MEDIA_LOAD"; message: string };

export const mediaUrl = (media: Media): string =>
  `/api/media?pack=${encodeURIComponent(media.pack)}&file=${encodeURIComponent(media.file)}`;

export function MediaPreview({
  media,
  onError,
}: {
  media: Media | undefined;
  onError?: ((error: MediaError) => void) | undefined;
}) {
  const [failed, setFailed] = useState(false);
  if (!media) return <span className="muted">–</span>;

  const fail = () => {
    const error: MediaError = {
      code: "GF_MEDIA_LOAD",
      message: `cannot load ${media.type} ${media.pack}/${media.file} (${mediaUrl(media)}); the server log has the GF_MEDIA_READ or GF_MEDIA_PATH reason.`,
    };
    console.error(`[${error.code}] ${error.message}`);
    setFailed(true);
    onError?.(error);
  };

  if (failed) {
    return (
      <span className="media-error" role="alert" title={`${media.pack}/${media.file}`}>
        <span className="code">GF_MEDIA_LOAD</span> {media.type} failed
      </span>
    );
  }
  if (media.type === "image") {
    // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
    return <img className="thumb" src={mediaUrl(media)} alt="" loading="lazy" onError={fail} />;
  }
  return (
    // biome-ignore lint/a11y/useMediaCaption: a preview of a raw voice or sound file.
    <audio className="audio" controls preload="none" src={mediaUrl(media)} onError={fail} />
  );
}
