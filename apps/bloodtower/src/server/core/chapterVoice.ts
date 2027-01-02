import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";

/*
 * The chapter card's voice (#1516). The card has no narration line in the engine, so its wait is
 * the short auto-advance, and the TV's take of the chapter goal runs longer than that. The take is
 * part of the `chapter.start` beat on stage, and the TV says when that beat began and ended. While
 * it plays, the host holds the card open. It is the host's clock and no part of the game: with no
 * TV, no voice, or after a Continue, the card ends as it always did.
 */

/** The longest the card waits for a take the TV began and never finished. */
export const CHAPTER_VOICE_MAX_MS = 20_000;

/** The asset speaks: a voice, or a chain, pool, composite or timeline that plays one. */
export const playsVoice = (
  assets: RuntimePack["assets"],
  ref: string | null,
  seen: ReadonlySet<string> = new Set(),
): boolean => {
  if (ref === null || seen.has(ref) || !Object.hasOwn(assets, ref)) return false;
  const asset = assets[ref] as RuntimeAsset;
  const inside = new Set([...seen, ref]);
  const any = (refs: readonly string[]) => refs.some((id) => playsVoice(assets, id, inside));
  switch (asset.type) {
    case "atomic":
      return asset.kind === "voice";
    case "composite":
      return (asset.layers.voice ?? asset.layers.speaker) !== undefined;
    case "chain":
      return any(asset.steps.map((step) => step.ref));
    case "pool":
      return any(asset.refs);
    case "timeline":
      return asset.clips.some((clip) => clip.track === "dialogue");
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
