"use client";

import { useState } from "react";

/** A picture that says so when it does not load, instead of a broken frame. */
export function Shown({ url, title }: { url: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="thumb gone">This picture did not load.</span>;
  return (
    // biome-ignore lint/performance/noImgElement: a local copy, or a catalog preview shown as it is
    <img
      className="thumb"
      src={url}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        console.error(`[GF_MEDIA_LOAD] cannot load board picture ${url}`);
        setFailed(true);
      }}
    />
  );
}
