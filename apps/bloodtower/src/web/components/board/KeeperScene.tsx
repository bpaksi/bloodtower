"use client";

import {
  type AvatarManifest,
  avatarManifestSchema,
  avatarUrl,
  TalkingFace,
} from "@dark-tower/stage-player";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  readBoardCaptionsEnabled,
  shouldToggleBoardCaptionsFromKeyboard,
  writeBoardCaptionsEnabled,
} from "../../lib/boardCaptions.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { AssetIdLabel } from "./AssetIdLabel.tsx";
import { KeeperBoardCaption } from "./KeeperBoardCaption.tsx";
import {
  KEEPER_BASE_URL,
  KEEPER_LINE_IDS,
  KEEPER_LINE_TEXT,
  type KeeperLineId,
  keeperBaseUrl,
  keeperCaption,
} from "./keeperLines.ts";

const KEEPER_SPEAKER = "The Keeper";

/** A set that does not load is told by the face itself, which shows it. */
const preloadMouths = (manifest: AvatarManifest, baseUrl: string) => {
  if (typeof Image === "undefined") return;
  new Image().src = avatarUrl(baseUrl, manifest.mouthSet.file);
};

const report = (code: "keeper-manifest" | "keeper-face" | "keeper-mouth", message: string) =>
  void reportPageLog({ level: "error", code, message, source: "board", screen: "board" });

const FallbackCaption = ({ lineId, enabled }: { lineId: KeeperLineId; enabled: boolean }) => {
  if (!enabled) return null;
  return (
    <p className="bt-caption" data-board-caption="" data-keeper-line={lineId} aria-live="polite">
      {`${KEEPER_SPEAKER}: ${keeperCaption(lineId)}`}
    </p>
  );
};

/**
 * Story-board Keeper at grey-stair.03. It plays the line the server holds (`keeperLine`).
 * A changed line is a new player, so the old audio stops. When a line ends, the board tells
 * the server (D7 exception); the server acts only if that line is still the current one.
 */
export function KeeperScene({
  keeperLine,
  volume = 1,
  onLineEnded,
}: {
  keeperLine: number;
  /** The board's voice level, 0 with the sound off. */
  volume?: number;
  onLineEnded?: (line: number) => void;
}) {
  const [manifest, setManifest] = useState<AvatarManifest | null>(null);
  const [failed, setFailed] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(() => readBoardCaptionsEnabled());
  const plateRef = useRef<HTMLDivElement>(null);

  const [baseUrl, setBaseUrl] = useState(KEEPER_BASE_URL);

  useEffect(() => {
    const resolved = keeperBaseUrl();
    setBaseUrl(resolved);
    let cancelled = false;
    void fetch(`${resolved}manifest.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((json: unknown) => {
        const parsed = avatarManifestSchema.parse(json);
        if (cancelled) return;
        preloadMouths(parsed, resolved);
        setManifest(parsed);
      })
      .catch((error: unknown) => {
        report(
          "keeper-manifest",
          `The Keeper manifest could not be read. ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The talking face makes its own audio element and has no level of its own.
  useLayoutEffect(() => {
    const element = plateRef.current?.querySelector("audio");
    if (element) element.volume = Math.min(1, Math.max(0, volume));
  });

  const toggleCaptions = useCallback(() => {
    setCaptionsEnabled((previous) => {
      const next = !previous;
      writeBoardCaptionsEnabled(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldToggleBoardCaptionsFromKeyboard(event)) return;
      event.preventDefault();
      toggleCaptions();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleCaptions]);

  const lineId = KEEPER_LINE_IDS[keeperLine] ?? KEEPER_LINE_IDS[0];
  // One bad recording is refused by the element and by play(). It is one error.
  const told = useRef(false);
  const fail = useCallback((error: Error) => {
    setFailed(true);
    if (told.current) return;
    told.current = true;
    report("keeper-face", `The Keeper cannot speak his line. ${error.message}`);
  }, []);
  const toldMouth = useRef(false);
  const loseMouth = useCallback((error: Error) => {
    if (toldMouth.current) return;
    toldMouth.current = true;
    report("keeper-mouth", `The Keeper's mouth cannot be drawn. ${error.message}`);
  }, []);
  const manifestLine = manifest?.lines.find((entry) => entry.line_id === lineId) ?? undefined;
  const scriptText = manifestLine?.text ?? (lineId ? KEEPER_LINE_TEXT[lineId as KeeperLineId] : "");

  if (lineId === undefined) {
    return (
      <div className="bt-keeper" data-keeper-plate="" ref={plateRef}>
        <p className="bt-caption" data-board-caption="">
          Caption unavailable.
        </p>
      </div>
    );
  }

  const captionSlot = (
    <div className="bt-keeper-captions" data-keeper-captions="">
      {failed || !manifest ? (
        <FallbackCaption lineId={lineId} enabled={captionsEnabled} />
      ) : (
        <KeeperBoardCaption
          key={lineId}
          speakerName={manifest.name}
          lineId={lineId}
          scriptText={scriptText}
          audioPath={manifestLine?.audio}
          baseUrl={baseUrl}
          enabled={captionsEnabled}
          plateRef={plateRef}
        />
      )}
    </div>
  );

  if (failed || !manifest) {
    return (
      <div className="bt-keeper" data-keeper-plate="" ref={plateRef}>
        <AssetIdLabel assetId={lineId} />
        {captionSlot}
        <button
          type="button"
          className="bt-caption-toggle"
          data-caption-toggle=""
          aria-pressed={captionsEnabled}
          onClick={toggleCaptions}
        >
          {captionsEnabled ? "Captions on" : "Captions off"}
        </button>
      </div>
    );
  }

  return (
    <div className="bt-keeper" data-keeper-plate="" ref={plateRef}>
      <TalkingFace
        key={keeperLine}
        className="bt-keeper-avatar"
        manifest={manifest}
        lineId={lineId}
        baseUrl={baseUrl}
        onError={fail}
        onMouthError={loseMouth}
        onEnd={() => onLineEnded?.(keeperLine)}
      />
      {captionSlot}
      <AssetIdLabel assetId={lineId} />
      <button
        type="button"
        className="bt-caption-toggle"
        data-caption-toggle=""
        aria-pressed={captionsEnabled}
        onClick={toggleCaptions}
      >
        {captionsEnabled ? "Captions on" : "Captions off"}
      </button>
    </div>
  );
}
