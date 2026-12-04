"use client";

import { useEffect, useState } from "react";
import "../styles/screen-badge.css";
import { reportPageLog } from "./pageLog.ts";
import { pickScreenMark, readScreenMarks, type StampedMark, screenStampOn } from "./ScreenMark.ts";

/** The copy control could not write to the clipboard. Logged and shown on the badge (0003). */
export const SCREEN_BADGE_COPY = "screen-badge-copy";

const ATTRIBUTES = ["data-bt-screen", "data-bt-variant", "data-bt-meta", "data-bt-source"];

/** What the badge shows: `{screen}#{variant}`, or "unavailable" with no mark on the page. */
export const badgeLabel = (mark: StampedMark | null): string =>
  mark ? `${mark.screen}#${mark.variant}` : "unavailable";

/** What the copy control copies: the screen ID and the component path. */
export const badgeCopyText = (mark: StampedMark | null): string =>
  `${badgeLabel(mark)} ${mark?.source ?? "unavailable"}`;

type CopyState = "idle" | "copied" | "failed";

/**
 * The opt-in corner badge (#867). Off, it renders nothing: no element, no pixel. On, it names the
 * innermost `[data-bt-screen]` on the page and follows it as the page changes. Mounted once per
 * page by the page's top component (LiveBoard, LiveDevice, LiveJoin, TitleScreen).
 */
export function ScreenMarkBadge({
  flag = process.env.NEXT_PUBLIC_BT_SCREEN_STAMP,
}: {
  /** For tests; the build passes the real flag. */
  flag?: string | undefined;
}) {
  const [on, setOn] = useState(flag === "1");
  const [mark, setMark] = useState<StampedMark | null>(null);
  const [copy, setCopy] = useState<CopyState>("idle");

  useEffect(() => {
    setOn(screenStampOn(window.location.search, flag));
  }, [flag]);

  useEffect(() => {
    if (!on) return;
    const update = () => {
      const next = pickScreenMark(readScreenMarks());
      setMark((prev) => (badgeCopyText(prev) === badgeCopyText(next) ? prev : next));
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ATTRIBUTES,
    });
    return () => observer.disconnect();
  }, [on]);

  if (!on) return null;

  const onCopy = () => {
    const text = badgeCopyText(mark);
    const write = navigator.clipboard?.writeText(text);
    if (!write) {
      setCopy("failed");
      void reportPageLog({
        level: "error",
        code: SCREEN_BADGE_COPY,
        message: "The screen ID could not be copied: this page has no clipboard.",
      });
      return;
    }
    write.then(
      () => setCopy("copied"),
      (error: unknown) => {
        setCopy("failed");
        void reportPageLog({
          level: "error",
          code: SCREEN_BADGE_COPY,
          message: `The screen ID could not be copied: ${error instanceof Error ? error.message : String(error)}`,
        });
      },
    );
  };

  return <ScreenMarkBadgeView mark={mark} copy={copy} onCopy={onCopy} />;
}

/** What the badge draws, for a mark and a copy state. */
export function ScreenMarkBadgeView({
  mark,
  copy,
  onCopy,
}: {
  mark: StampedMark | null;
  copy: CopyState;
  onCopy: () => void;
}) {
  return (
    <div className="bt-screen-badge" data-screen-badge="" aria-live="polite">
      <span className="bt-screen-badge__id" data-screen-badge-id="">
        {badgeLabel(mark)}
      </span>
      <button
        type="button"
        className="bt-screen-badge__copy"
        data-screen-badge-copy={copy}
        onClick={onCopy}
      >
        {copy === "failed"
          ? `Copy failed (${SCREEN_BADGE_COPY})`
          : copy === "copied"
            ? "Copied"
            : "Copy"}
      </button>
      {copy === "failed" ? (
        // No clipboard (an iPad over LAN http has none): the text to select and copy by hand.
        <output className="bt-screen-badge__manual" data-screen-badge-manual="">
          {badgeCopyText(mark)}
        </output>
      ) : null}
    </div>
  );
}
