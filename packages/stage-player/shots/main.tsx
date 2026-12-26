// The page `pnpm beat shots` takes its pictures of (#1315). One beat, standing still at the moment
// it is asked for. It is served by `scripts/beat-shots.mjs` and is no part of any app.
import type { Timeline } from "@dark-tower/pack-core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { type LineTiming, type StageLibrary, TimelinePlayer } from "../src/index.ts";

/** What the page is given, at `/beat.json`. */
type Beat = {
  readonly timeline: Timeline;
  readonly assets: StageLibrary["assets"];
  readonly characters: StageLibrary["characters"];
  /** Lip-sync timing, by the voice's file. */
  readonly timings: Readonly<Record<string, LineTiming>>;
};

type Problem = { readonly code: string; readonly message: string; readonly clip?: string };

declare global {
  interface Window {
    /** Stand at one moment. Resolves with what is on show, once it is drawn. */
    standAt?: (ms: number) => Promise<unknown>;
    /** Every problem the player told since the page opened. */
    problems?: Problem[];
  }
}

const problems: Problem[] = [];
window.problems = problems;

const answer = await fetch("/beat.json");
if (!answer.ok) throw new Error(`/beat.json answered ${answer.status}`);
const beat = (await answer.json()) as Beat;
const own = <T,>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** What the player asked for and has not got yet, such as a mouth map. */
let asked = 0;
const ask = window.fetch.bind(window);
window.fetch = async (...request) => {
  asked += 1;
  try {
    const got = await ask(...request);
    const body = await got.arrayBuffer();
    return new Response(body, { status: got.status, headers: got.headers });
  } finally {
    asked -= 1;
  }
};

const resolveShotUrl = (file: string) => `/${file.split("/").map(encodeURIComponent).join("/")}`;
const batsAsset = beat.assets["data.bats"];
const library: StageLibrary = {
  assets: beat.assets,
  characters: beat.characters,
  batsUrl:
    batsAsset?.type === "atomic" && batsAsset.file !== undefined
      ? resolveShotUrl(batsAsset.file)
      : "/bats/bats.json",
  resolveUrl: resolveShotUrl,
  loadLineTiming: async (file) => own(beat.timings, file),
};

const holder = document.getElementById("beat");
if (holder === null) throw new Error("the page has no #beat");
const root = createRoot(holder);

const drawn = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** Every image on show has arrived, or has failed and was told. */
async function loaded(): Promise<void> {
  await Promise.all(
    [...document.images].map((image) =>
      image.complete
        ? undefined
        : new Promise<void>((done) => {
            image.addEventListener("load", () => done(), { once: true });
            image.addEventListener("error", () => done(), { once: true });
          }),
    ),
  );
  // A canvas has its own files: its masks, its fire and its bats.
  while (document.querySelector(".stage-living[data-loading]") !== null || asked > 0) await drawn();
  // The mouth is a background, which has no load event of its own.
  const mouth = document.querySelector<HTMLElement>(".stage-mouth");
  const styles = mouth === null ? undefined : getComputedStyle(mouth);
  const urls = [styles?.backgroundImage, styles?.maskImage].flatMap((value) =>
    [...(value ?? "").matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1] as string),
  );
  await Promise.all(
    urls.map((url) => {
      const image = new Image();
      image.src = url;
      return image.decode().catch((error: unknown) => {
        problems.push({ code: "STAGE_PICTURE", message: `mouth picture ${url}: ${String(error)}` });
      });
    }),
  );
}

function onShow() {
  const pictures = [...document.querySelectorAll<HTMLElement>(".stage-pictures > .stage-picture")]
    // One laid out for later is there, unseen.
    .filter((picture) => Number(picture.style.opacity) > 0)
    .map((picture) => ({
      clip: picture.dataset.clip,
      asset: picture.dataset.assetId,
      opacity: Number(picture.style.opacity),
      ...(picture.style.clipPath === "" ? {} : { wipe: picture.style.clipPath }),
      images: [...picture.querySelectorAll("img")].map((image) => image.style.transform),
      // Whether the graphics card draws it, with its effects. The images above are then under it.
      ...(picture.dataset.living === undefined
        ? {}
        : { living: picture.querySelector("[data-drawn]") !== null }),
    }));
  const veil = Number(document.querySelector<HTMLElement>(".stage-veil")?.style.opacity ?? 0);
  const speaker = document.querySelector<HTMLElement>(".stage-speaker");
  const mouth = document.querySelector<HTMLElement>(".stage-mouth");
  return {
    pictures,
    ...(veil > 0 ? { veil } : {}),
    caption: document.querySelector(".stage-caption")?.textContent ?? undefined,
    ...(speaker === null
      ? {}
      : {
          speaker: {
            character: speaker.dataset.character,
            mood: speaker.dataset.mood || undefined,
            mouthFrame: mouth === null ? undefined : Number(mouth.dataset.mouthFrame),
            lipsync: mouth?.dataset.lipsync,
          },
        }),
  };
}

const place = (ms: number, atKey: number) =>
  flushSync(() =>
    root.render(
      <TimelinePlayer
        // A new player for each moment, so no shot depends on the one before it.
        key={ms}
        timeline={beat.timeline}
        library={library}
        // It never plays, so it passes no Tower clip and starts no sound.
        playing={false}
        atMs={ms}
        atKey={atKey}
        muted
        reducedMotion={false}
        quality={{ width: 1920, effects: true }}
        onError={(message, code, clip) => {
          const known = problems.some((one) => one.message === message && one.clip === clip);
          if (!known) problems.push({ code, message, ...(clip === undefined ? {} : { clip }) });
        }}
      />,
    ),
  );

window.standAt = async (ms) => {
  place(ms, 0);
  await drawn();
  await loaded();
  // Lip-sync timing arrives after the first drawing, and a player that stands still does not draw
  // again by itself. A jump to the same moment makes it.
  place(ms, 1);
  await drawn();
  return onShow();
};
