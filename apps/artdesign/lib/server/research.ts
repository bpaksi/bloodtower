// Research for one piece (#1305): the prompt to copy, the picks that come back, and open sounds to hear
// and place. A paste gives ids and reasons, and everything else is asked of GameFoundry. Nothing is
// kept until the author pins or places it, and nothing here writes to a pack.
import { ASSET_ID } from "../authoring.ts";
import { TRACK_NAMES, type Track } from "../beat-timeline.ts";
import { errorText, GfError } from "../errors.ts";
import { researchPrompt } from "../make-prompt.ts";
import { type PastedPick, readPicks } from "../pasted.ts";
import { openBeat, type PlacedClip } from "./beat-facts.ts";
import {
  board,
  type Found,
  KINDS,
  type Kind,
  museumFound,
  openFound,
  type Results,
  search,
} from "./board.ts";
import { addRecording, type Candidate, SOUND_MAX_BYTES } from "./candidates.ts";
import type { Config } from "./config.ts";
import * as gamefoundry from "./gamefoundry/contract.ts";
import { NotThere, originOf, type Source } from "./gamefoundry/request.ts";
import { openWorkspace } from "./packs.ts";

type Where = { pack: string; beat: string; clip: string };
export type Picked = {
  /** What each pick is, or why it cannot be shown. */
  picks: { reason: string; found?: Found | undefined; why?: string | undefined }[];
  searches: string[];
  off?: string | undefined;
};
/** A block for another piece: what it is for, so the author can go there. */
export type Elsewhere = Where & { title: string; name?: string | undefined };

export const kindOf = (track: Track): Kind | undefined => KINDS.find((kind) => kind === track);

const clipIn = (clips: readonly PlacedClip[], id: string) =>
  clips.find((item) => item.clip.id === id);

export async function promptFor(
  root: string,
  config: Config,
  ask: Where,
  source: Source = {},
): Promise<string> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = clipIn(open.clips, ask.clip);
  const kind = item && kindOf(item.clip.track);
  if (!item || !kind)
    throw new GfError(
      "GF_ROW_UNKNOWN",
      "This piece is not in the saved beat. Save the beat first.",
    );
  const pins = item.row ? await board(root, { pack: ask.pack, row: item.row }) : [];
  return researchPrompt({
    facts: open.facts,
    clip: item.clip.id,
    kind,
    name: open.namer.clip(item.clip, item.timeline),
    // The library must never reach an AI provider, and its titles are part of it (#1237).
    pinned: pins.filter(({ ref }) => ref.from !== "library").map(({ title }) => title),
    at: originOf(source),
  });
}

const OFF = "GameFoundry isn’t answering.";
const isOff = (error: unknown) => error instanceof GfError && error.code === "GF_AI_OFFLINE";

async function lookUp(pick: PastedPick, kind: Kind, source: Source): Promise<Found> {
  if (pick.source === "artic") {
    if (kind !== "picture") throw new GfError("GF_PASTE", "It is a picture, not a sound.");
    return museumFound(await gamefoundry.museumWork("artic", pick.id, source));
  }
  const item = await gamefoundry.artItem(Number(pick.id), source);
  const sound = kind !== "picture";
  if ((item.kind !== "image") !== sound)
    throw new GfError(
      "GF_PASTE",
      `“${item.title}” is ${sound ? "not a sound" : "a sound, not a picture"}.`,
    );
  return openFound(item, sound);
}

export async function pastePicks(
  config: Config,
  ask: Where & { text: string },
  source: Source = {},
): Promise<Picked | { elsewhere: Elsewhere }> {
  const block = readPicks(ask.text);
  const { pack, beat, clip } = block;
  if (pack !== ask.pack || beat !== ask.beat || clip !== ask.clip) {
    const there = await openBeat(config, pack, beat);
    const item = clipIn(there.clips, clip);
    return {
      elsewhere: {
        pack,
        beat,
        clip,
        title: there.card.title,
        name:
          item &&
          `${there.namer.clip(item.clip, item.timeline)} (${TRACK_NAMES[item.clip.track].toLowerCase()})`,
      },
    };
  }
  const open = await openBeat(config, pack, beat);
  const kind = kindOf(clipIn(open.clips, clip)?.clip.track ?? "camera");
  if (!kind)
    throw new GfError("GF_PASTE", "The piece this block is for is no longer in the saved beat.");
  let off: string | undefined;
  const picks = await Promise.all(
    block.picks.map(async (judged) => {
      if (!judged.ok) return { reason: "", why: judged.why };
      const { pick } = judged;
      try {
        return { reason: pick.reason, found: await lookUp(pick, kind, source) };
      } catch (error) {
        if (isOff(error)) off = OFF;
        const why =
          error instanceof NotThere
            ? `GameFoundry has nothing with the id ${pick.id}.`
            : isOff(error)
              ? OFF
              : errorText(error);
        console.debug(`[research] pick ${pick.source} ${pick.id}: ${errorText(error)}`);
        return { reason: pick.reason, why };
      }
    }),
  );
  return { picks, searches: block.searches, off };
}

export const searchFor = (
  config: Config,
  query: { place: "open" | "packs" | "library"; q: string; offset: number; kind: Kind },
  source: Source = {},
): Promise<Results> => search(config, { ...query, sound: query.kind !== "picture" }, source);

/** The sounds of a piece. Its first closed zip is opened when there is nothing else to hear. */
export async function soundsOf(
  id: number,
  zip: string | undefined,
  source: Source = {},
): Promise<gamefoundry.Sounds> {
  const found = await gamefoundry.sounds(id, zip, source);
  const closed = found.archives.find(({ state }) => state === "closed");
  return zip === undefined && found.sounds.length === 0 && closed
    ? gamefoundry.sounds(id, closed.name, source)
    : found;
}

/**
 * Keep one open sound as a take of a piece that is new or still empty. The desk puts it in its own
 * draft, and the sound enters the pack when the author saves the beat.
 */
export async function placeSound(
  root: string,
  config: Config,
  ask: {
    pack: string;
    id: string;
    art: number;
    file: string;
    member?: string | undefined;
    /** The piece is in the pack, and the sound is one more take of it. */
    take?: boolean | undefined;
  },
  source: Source = {},
): Promise<Candidate> {
  if (!ASSET_ID.test(ask.id)) throw new GfError("GF_BAD_REQUEST", '"id" is not a piece’s name.');
  const ws = await openWorkspace(config, ask.pack);
  const row = `assets:${ask.id}`;
  const there = ws.rows.find((entry) => entry.key === row);
  if (ask.take && !there) throw new GfError("GF_ROW_UNKNOWN", `${ask.id} is not in the pack.`);
  if (!ask.take && there && (there.media || there.readOnly))
    throw new GfError("GF_ASSET_EXISTS", `${ask.id} is not an empty piece of the open pack.`);
  const item = await gamefoundry.artItem(ask.art, source);
  const { bytes } = await gamefoundry.soundFile(ask.art, ask.file, ask.member, source);
  if (bytes.length > SOUND_MAX_BYTES)
    throw new GfError(
      "GF_DROP_INVALID",
      `This sound is ${Math.round(bytes.length / 1024 / 1024)} MB. A pack takes up to 50 MB.`,
    );
  const name = `${item.title}${ask.member ? `, ${ask.member}` : ""}`
    .replace(/[\\/\0]/g, " ")
    .trim();
  const credit = item.credit;
  return addRecording(root, { pack: ask.pack, row }, name, null, Buffer.from(bytes), null, {
    credit,
  });
}
