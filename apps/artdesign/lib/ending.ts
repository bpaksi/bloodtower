// What happens when a beat is over (#1327), in words and as something to look at. Pure.
import { type Ending, endingRingIssues, timelineIssues } from "@dark-tower/pack-core";
import type { Assets, BeatClip, BeatTimeline } from "./beat-timeline.ts";
import type { BeatGroup } from "./beats.ts";

/** How much of what follows a preview of the ending shows. */
export const AFTER_MS = 3000;
/** And how much of the end before it. */
export const BEFORE_MS = 2000;

/** One beat a Go to can name, or why it cannot. */
export type NextBeat = { ref: string; title: string; why?: string | undefined };

/** Every beat of the pack by its title. One that is not a timeline yet has nothing to go to. */
export function nextBeats(groups: readonly BeatGroup[], assets: Assets, own?: string): NextBeat[] {
  const seen = new Set<string>();
  return groups.flatMap(({ beats }) =>
    beats.flatMap((card) =>
      card.variants.flatMap(({ ref }, at): NextBeat[] => {
        if (seen.has(ref)) return [];
        seen.add(ref);
        const which = card.variants.length > 1 ? `, ${at + 1} of ${card.variants.length}` : "";
        const asset = Object.hasOwn(assets, ref) ? assets[ref] : undefined;
        return [
          {
            ref,
            title: `${card.title}${which}${ref === own ? " (this beat)" : ""}`,
            ...(asset?.type === "timeline"
              ? {}
              : { why: "It has no timeline yet. Open it, change something and save it." }),
          },
        ];
      }),
    ),
  );
}

/** What the pack's rules refuse about an ending. They name no clip, so they stand with the ending. */
export function endingProblems(
  timeline: BeatTimeline,
  assets: Assets,
  own: string | undefined,
): string[] {
  const all = own === undefined ? assets : { ...assets, [own]: timeline };
  const lookup = (id: string) => (Object.hasOwn(all, id) ? all[id] : undefined);
  const { ending } = timeline;
  const here = timelineIssues(timeline, lookup).filter(({ path }) => path === "ending");
  if (here.length > 0)
    return here.map(({ rule }) =>
      rule === "EN-1"
        ? "The beat it goes to is gone, or has no timeline. Choose another one."
        : "The beat is under a second long, so it cannot start again and again.",
    );
  if (ending?.kind !== "go-to" || own === undefined) return [];
  // The ring this beat is in, however many beats go round in it. One it only leads to is not its own.
  const round = new Set<string>();
  let id: string | undefined = own;
  while (id !== undefined && !round.has(id)) {
    round.add(id);
    const asset = lookup(id);
    const next: Ending | undefined = asset?.type === "timeline" ? asset.ending : undefined;
    id = next?.kind === "go-to" ? next.beat : undefined;
  }
  return id === own && endingRingIssues(all).some((issue) => round.has(issue.id))
    ? ["These beats only go to each other, and all of them together are under a second long."]
    : [];
}

/**
 * This beat, and then the start of the one it goes to, as one timeline to look at. The picture stays
 * under the next one until that has come in. Without a picture there, it just stays.
 */
export function goOn(
  timeline: BeatTimeline,
  next: BeatTimeline,
  how: Extract<Ending, { kind: "go-to" }>["in"],
): BeatTimeline {
  const at = timeline.durationMs;
  const name = (id: string) => `next ${id}`;
  const pictures = next.clips.filter((clip) => clip.track === "picture");
  const first = pictures.reduce<(typeof pictures)[number] | undefined>(
    (a, b) => (a === undefined || b.startMs < a.startMs ? b : a),
    undefined,
  );
  const comes = how === undefined || how.kind === "cut" ? undefined : how;
  const stays = first ? first.startMs + (comes?.durationMs ?? 0) : AFTER_MS;
  const last = timeline.clips.reduce<string | undefined>((found, clip) => {
    if (clip.track !== "picture") return found;
    const before = timeline.clips.find(({ id }) => id === found);
    return before?.track === "picture" && before.startMs > clip.startMs ? found : clip.id;
  }, undefined);
  const lasts = timeline.clips.map((clip): BeatClip => {
    if (clip.id === last && clip.track === "picture" && stays > 0)
      return { ...clip, durationMs: at + stays - clip.startMs };
    // The movement was over at the end, and does not slow down for the picture that stays.
    if (clip.track === "camera" && clip.picture === last && clip.startMs === undefined) {
      const picture = timeline.clips.find(({ id }) => id === last);
      if (picture?.track !== "picture") return clip;
      const { fit: _, ...rest } = clip;
      return { ...rest, startMs: picture.startMs, durationMs: picture.durationMs };
    }
    return clip;
  });
  const later = next.clips.map((clip): BeatClip => {
    const moved = {
      ...clip,
      id: name(clip.id),
      ...("startMs" in clip && clip.startMs !== undefined ? { startMs: clip.startMs + at } : {}),
      ...("atMs" in clip && clip.atMs !== undefined ? { atMs: clip.atMs + at } : {}),
      ...("picture" in clip ? { picture: name(clip.picture) } : {}),
      ...("follows" in clip ? { follows: name(clip.follows) } : {}),
    } as BeatClip;
    if (clip.id !== first?.id || moved.track !== "picture") return moved;
    const { in: _, ...cut } = moved;
    return comes === undefined ? cut : { ...cut, in: comes };
  });
  return { type: "timeline", durationMs: at + AFTER_MS, clips: [...lasts, ...later] };
}
