import { beatsFrom, clipsOn, type RuntimeAsset, type RuntimePack } from "@dark-tower/pack-core";

/*
 * The chapter card's voice (#1516). The card has no narration line in the engine, so its wait is
 * the short auto-advance, and the TV's take of the chapter goal runs longer than that. The take is
 * part of the `chapter.start` beat on stage, and the TV says when that beat began and ended. While
 * it plays, the host holds the card open. It is the host's clock and no part of the game: with no
 * TV, no voice, or after a Continue, the card ends as it always did.
 */

/** The longest the card waits for a take the TV began and never finished. */
export const CHAPTER_VOICE_MAX_MS = 20_000;

/**
 * The asset speaks: a voice with a file, or a chain, composite, pool or timeline that plays one.
 * `picks` is what the host drew for the beat, by pool id. With it, a pool speaks only by its pick,
 * and one that drew nothing is silent; without it, any of a pool's refs may speak. A caption or a
 * speaker alone makes no sound.
 */
export const playsVoice = (
  assets: RuntimePack["assets"],
  ref: string | null,
  picks?: Readonly<Record<string, string>>,
  seen: ReadonlySet<string> = new Set(),
): boolean => {
  if (ref === null || seen.has(ref) || !Object.hasOwn(assets, ref)) return false;
  const asset = assets[ref] as RuntimeAsset;
  const inside = new Set([...seen, ref]);
  const speaks = (id: string | undefined) => playsVoice(assets, id ?? null, picks, inside);
  switch (asset.type) {
    case "atomic":
      return asset.kind === "voice" && asset.file !== undefined;
    case "composite":
      return speaks(asset.layers.voice);
    case "chain":
      return asset.steps.some((step) => speaks(step.ref));
    case "pool":
      return picks ? speaks(picks[ref]) : asset.refs.some(speaks);
    case "timeline":
      return beatsFrom((id) => (Object.hasOwn(assets, id) ? assets[id] : undefined), ref).some(
        (id) => {
          const beat = assets[id];
          return (
            beat?.type === "timeline" &&
            clipsOn(beat, "dialogue").some((clip) => speaks(clip.voice))
          );
        },
      );
    default:
      return false;
  }
};

/** The card is held while the TV plays the chapter's voiced beat. */
export const holdsChapterCard = (
  waitId: string,
  voiced: boolean,
  stage: { beat: string; onTv: boolean; ended: boolean } | null,
): boolean =>
  voiced &&
  waitId.startsWith("chapter-card-") &&
  stage !== null &&
  stage.beat === "chapter.start" &&
  stage.onTv &&
  !stage.ended;
