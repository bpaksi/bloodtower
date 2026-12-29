"use client";

import {
  type ColdOpenMomentId,
  coldOpenScene,
  isColdOpenMomentId,
  OPENING_PLACEHOLDER,
} from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import { cameraStillImageStyle } from "../../lib/cameraStillStyle.ts";
import type { CameraTrack } from "../../lib/cameraTrack.ts";
import { STILL_ASPECT_DEFAULT } from "../../lib/cameraTrack.ts";
import { DEFAULT_PACK_ID } from "../../lib/packAsset.ts";
import { fetchCameraTrack, packTrackStillUrl } from "../../lib/packCamera.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { portraitUrl } from "../../lib/portrait.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";
import { GlowPainting } from "./GlowPainting.tsx";
import { KeeperScene } from "./KeeperScene.tsx";
import { isUnpainted } from "./ScenePainting.tsx";
import { logStageError } from "./StageLayer.tsx";

/**
 * grey-stair.04 painting and glow for the engine opening (OPENING_MOMENTS).
 * These pack files are not in the repo; MotionStill shows unavailable until
 * they land. Do not point this moment at the landing window mask.
 */
const MOTION_PAINTING = "/packs/test/assets/grey-stair-04.png";
const MOTION_MASK = "/packs/test/assets/grey-stair-04-glow.png";

const fileUrl = (path: string) => `${pageServerOrigin()}${path}`;

const imageLoads = (src: string): Promise<boolean> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth > 0);
    image.onerror = () => resolve(false);
    image.src = src;
  });

const headOk = async (src: string): Promise<boolean> => {
  try {
    const response = await fetch(src, { method: "HEAD" });
    return response.ok;
  } catch {
    return false;
  }
};

function UnavailableStill() {
  return (
    <div data-still-state="unavailable">
      <p className="bt-caption" data-board-caption="">
        {OPENING_PLACEHOLDER}
      </p>
    </div>
  );
}

function PanningStill({ momentId }: { momentId: string }) {
  const [track, setTrack] = useState<CameraTrack | null>(null);
  const [missing, setMissing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [reduced, setReduced] = useState(false);
  const [containerAspect, setContainerAspect] = useState(STILL_ASPECT_DEFAULT);
  const [stillAspect, setStillAspect] = useState(STILL_ASPECT_DEFAULT);
  const mountAt = useRef(performance.now());
  const well = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchCameraTrack(momentId, DEFAULT_PACK_ID).then(async (next) => {
      if (cancelled) return;
      if (!next) {
        setMissing(true);
        return;
      }
      const src = packTrackStillUrl(next.still, DEFAULT_PACK_ID);
      const ok = await imageLoads(src);
      if (cancelled) return;
      if (!ok) {
        setMissing(true);
        return;
      }
      setTrack(next);
    });
    return () => {
      cancelled = true;
    };
  }, [momentId]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const element = well.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const sync = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setContainerAspect(width / height);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || !track) return;
    let frame = 0;
    const tick = (now: number) => {
      setSeconds((now - mountAt.current) / 1000);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduced, track]);

  if (missing || !track) {
    return missing ? <UnavailableStill /> : null;
  }

  const src = packTrackStillUrl(track.still, DEFAULT_PACK_ID);
  const imageStyle = cameraStillImageStyle(track, seconds, reduced, containerAspect, stillAspect);

  return (
    <div className="bt-still" data-camera-still="" ref={well}>
      {/* biome-ignore lint/performance/noImgElement: the still is a pack file on the session host. */}
      <img
        alt=""
        data-camera-track={momentId}
        data-camera-reduced={reduced ? "true" : "false"}
        src={src}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth > 0 && naturalHeight > 0) setStillAspect(naturalWidth / naturalHeight);
        }}
        style={imageStyle}
      />
    </div>
  );
}

function MotionStill() {
  const [ready, setReady] = useState<"pending" | "ready" | "missing">("pending");
  const painting = fileUrl(MOTION_PAINTING);
  const mask = fileUrl(MOTION_MASK);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([headOk(painting), imageLoads(painting), headOk(mask), imageLoads(mask)]).then(
      ([paintingHead, paintingImage, maskHead, maskImage]) => {
        if (cancelled) return;
        setReady(paintingHead && paintingImage && maskHead && maskImage ? "ready" : "missing");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [painting, mask]);

  if (ready !== "ready") {
    return ready === "missing" ? <UnavailableStill /> : null;
  }

  return (
    <div className="bt-motion-still" data-motion-still="">
      {/* biome-ignore lint/performance/noImgElement: the painting is a pack file on the session host. */}
      <img alt="" src={painting} />
      <div className="bt-motion-glow" data-motion-glow="">
        <GlowPainting painting={painting} mask={mask} onError={logStageError} />
      </div>
    </div>
  );
}

/** The pictures of the cold open (DEC-1038), the pack's own. The cover's windows are lit. */
const COLD_OPEN_PICTURES = [
  { scene: "cold-open.01", asset: "painting.cover", glow: "glow.cover" },
  { scene: "cold-open.02", asset: "bd.egans-end", glow: null },
  { scene: "cold-open.03", asset: "painting.quest-herald", glow: null },
] as const;

/** Tomas speaks the last beat himself; a muted table still has to know who says "me". */
const TOMAS_SCENE = "cold-open.03";

/**
 * The picture a beat shows: its own, or the last one before it that somebody has painted. When none
 * has been, its own.
 */
export const coldOpenPictureAt = (scene: string, unpainted: readonly string[]) => {
  const at = COLD_OPEN_PICTURES.findIndex((picture) => picture.scene === scene);
  return (
    COLD_OPEN_PICTURES.slice(0, at + 1).findLast((picture) => !unpainted.includes(picture.asset)) ??
    COLD_OPEN_PICTURES[at]
  );
};

const reportArt = (asset: string) =>
  void reportPageLog({
    level: "error",
    code: "opening-art",
    source: "board",
    message: `Could not load ${asset} for the opening.`,
  });

function ColdOpenPicture({
  asset,
  glow,
  active,
  onUnpainted,
}: {
  asset: string;
  glow: string | null;
  active: boolean;
  onUnpainted: (asset: string) => void;
}) {
  const painting = portraitUrl(DEFAULT_PACK_ID, asset);
  return (
    <figure className="bt-cold-open-picture" data-art={asset} data-active={active}>
      <div className="bt-cold-open-frame">
        {/* biome-ignore lint/performance/noImgElement: compiled pack painting */}
        <img
          src={painting}
          alt=""
          onLoad={(event) => {
            if (!isUnpainted(event.currentTarget.naturalWidth)) return;
            void reportPageLog({
              level: "debug",
              code: "opening-art-unpainted",
              source: "board",
              message: `${asset} is a placeholder file. The opening keeps the picture before it.`,
            });
            onUnpainted(asset);
          }}
          onError={(event) => {
            event.currentTarget.hidden = true;
            reportArt(asset);
          }}
        />
        {glow && active ? (
          <div className="bt-motion-glow" data-motion-glow="">
            <GlowPainting
              painting={painting}
              mask={portraitUrl(DEFAULT_PACK_ID, glow)}
              onError={logStageError}
            />
          </div>
        ) : null}
      </div>
    </figure>
  );
}

/** The TV's Party Ledger in the cold open: what the party holds before its first move. */
function PartyLedger({ purse }: { purse: number | null }) {
  return (
    <div className="bt-cold-open-ledger" data-party-ledger="">
      <span data-ledger-purse={purse ?? "unavailable"}>
        Purse: {purse === null ? "unavailable" : `${purse} gold`}
      </span>
      <span data-ledger-items="">Story items: none</span>
    </div>
  );
}

/**
 * The cold open over its three pictures. It stays mounted from beat to beat, so one picture
 * crossfades into the next.
 */
function ColdOpen({
  momentId,
  ledger,
}: {
  momentId: ColdOpenMomentId;
  ledger: { purse: number | null } | null;
}) {
  const scene = coldOpenScene(momentId);
  /** Art nobody has painted yet (a flat placeholder file) leaves the picture before it up. */
  const [unpainted, setUnpainted] = useState<readonly string[]>([]);
  const onUnpainted = (asset: string) =>
    setUnpainted((now) => (now.includes(asset) ? now : [...now, asset]));
  const shown = coldOpenPictureAt(scene, unpainted);
  return (
    <div className="bt-cold-open" data-cold-open={scene}>
      {COLD_OPEN_PICTURES.map((picture) => (
        <ColdOpenPicture
          key={picture.scene}
          asset={picture.asset}
          glow={picture.glow}
          active={picture === shown}
          onUnpainted={onUnpainted}
        />
      ))}
      {ledger ? <PartyLedger purse={ledger.purse} /> : null}
      {scene === TOMAS_SCENE ? <p className="bt-cold-open-speaker">Tomas</p> : null}
    </div>
  );
}

export function OpeningMoment({
  momentId,
  ledger = null,
  voiceVolume = 1,
}: {
  momentId: string;
  /** The cold open's Party Ledger, from the party's arrival on. */
  ledger?: { purse: number | null } | null | undefined;
  /** The board's voice level, 0 with the sound off. */
  voiceVolume?: number;
}) {
  if (isColdOpenMomentId(momentId)) return <ColdOpen momentId={momentId} ledger={ledger} />;
  if (momentId === "grey-stair.03") {
    return <KeeperScene keeperLine={0} volume={voiceVolume} />;
  }
  if (momentId === "grey-stair.04") return <MotionStill />;
  return <PanningStill momentId={momentId} />;
}
