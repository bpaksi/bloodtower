"use client";

import { FLAG_TEXT_MAX } from "bloodtower-protocols";
import { type ReactNode, useEffect, useState } from "react";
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

/** What a page with a player on it gives the badge, so one press marks a beat (#1344). */
export type BadgePlaytest = {
  /** The beat on the TV, or the last one it had. Null for none. */
  beat: { beat: string; ref: string | null } | null;
  /** Keeps the flag. Gives the error code when it was not kept. */
  flag: (flag: { id: string; screen: string; text?: string }) => Promise<string | null>;
};

type FlagState = {
  id: string;
  status: "saving" | "saved" | "noted" | "failed";
  code?: string | undefined;
};

export const badgeBeat = (beat: BadgePlaytest["beat"]): string =>
  beat === null ? "no beat" : beat.ref === null ? beat.beat : `${beat.beat} · ${beat.ref}`;

/**
 * The opt-in corner badge (#867). Off, it renders nothing: no element, no pixel. On, it names the
 * innermost `[data-bt-screen]` on the page and follows it as the page changes. Mounted once per
 * page by the page's top component (LiveBoard, LiveDevice, LiveJoin, TitleScreen).
 */
export function ScreenMarkBadge({
  flag = process.env.NEXT_PUBLIC_BT_SCREEN_STAMP,
  playtest,
}: {
  /** Only the iPad's page has it: the others name the screen and nothing more. */
  playtest?: BadgePlaytest | undefined;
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

  return (
    <ScreenMarkBadgeView
      mark={mark}
      copy={copy}
      onCopy={onCopy}
      flags={playtest ? <BadgeFlag screen={badgeLabel(mark)} playtest={playtest} /> : null}
    />
  );
}

/** The beat's name, Flag, and after a press the place for a few words. */
export function BadgeFlag({ screen, playtest }: { screen: string; playtest: BadgePlaytest }) {
  const [state, setState] = useState<FlagState | null>(null);
  const [text, setText] = useState("");

  const keep = (id: string, words: string) => {
    setState({ id, status: "saving" });
    playtest
      .flag({ id, screen, ...(words ? { text: words } : {}) })
      .catch((error: unknown) => {
        void reportPageLog({
          level: "error",
          code: "flag-send",
          message: `The flag was not sent: ${error instanceof Error ? error.message : String(error)}`,
        });
        return "flag-send";
      })
      .then((code) =>
        // Another press since then has a flag of its own, and its own answer.
        setState((now) =>
          now?.id !== id
            ? now
            : {
                id,
                status: code ? "failed" : words ? "noted" : "saved",
                ...(code ? { code } : {}),
              },
        ),
      );
  };

  return (
    <>
      <span className="bt-screen-badge__id" data-screen-badge-beat="">
        {badgeBeat(playtest.beat)}
      </span>
      <button
        type="button"
        className="bt-screen-badge__copy"
        data-screen-badge-flag={state?.status ?? "idle"}
        onClick={() => {
          setText("");
          keep(flagId(), "");
        }}
      >
        {state?.status === "failed"
          ? `Flag failed (${state.code})`
          : state?.status === "saving"
            ? "Flag…"
            : state
              ? "Flagged"
              : "Flag"}
      </button>
      {state && (state.status !== "failed" || text !== "") ? (
        <form
          className="bt-screen-badge__note"
          onSubmit={(event) => {
            event.preventDefault();
            const words = text.trim();
            if (words !== "") keep(state.id, words);
          }}
        >
          <input
            aria-label="A few words about it"
            maxLength={FLAG_TEXT_MAX}
            placeholder="A few words, if you like"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <button
            type="submit"
            className="bt-screen-badge__copy"
            disabled={text.trim() === "" || state.status === "saving"}
          >
            {state.status === "noted" ? "Saved" : "Save"}
          </button>
        </form>
      ) : null}
    </>
  );
}

/** `crypto.randomUUID` is missing on an iPad over plain http. */
const flagId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(12))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** What the badge draws, for a mark and a copy state. */
export function ScreenMarkBadgeView({
  mark,
  copy,
  onCopy,
  flags,
}: {
  mark: StampedMark | null;
  copy: CopyState;
  onCopy: () => void;
  flags?: ReactNode;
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
      {flags}
      {copy === "failed" ? (
        // No clipboard (an iPad over LAN http has none): the text to select and copy by hand.
        <output className="bt-screen-badge__manual" data-screen-badge-manual="">
          {badgeCopyText(mark)}
        </output>
      ) : null}
    </div>
  );
}
