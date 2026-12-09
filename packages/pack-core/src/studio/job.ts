import type { AtomicKind } from "../assets.ts";
import type { SourceCharacter } from "../character.ts";
import { writeAtomic } from "../compiler/media.ts";
import type { Need } from "./needs.ts";
import { atomicOf, ownsAsset, type StudioPack } from "./pack.ts";

export const JOB_FORMAT = "pack-v3-studio-job" as const;

/** The folder each media kind's new files go in, inside the pack folder. */
export const KIND_DIR: Partial<Record<AtomicKind, string>> = {
  image: "images",
  portrait: "portraits",
  mouth_set: "mouths",
  voice: "voice",
  sfx: "sfx",
  ambient: "ambient",
  music: "music",
};

/** `--only voice` and `--only picture`: which kinds each makes. */
export const ONLY_KINDS: Record<"voice" | "picture", readonly AtomicKind[]> = {
  voice: ["voice", "sfx", "ambient", "music"],
  picture: ["image", "portrait", "mouth_set"],
};
export type Only = keyof typeof ONLY_KINDS;

/** Who says a voiced asset, and how, for one mood. */
export interface JobSpeaker {
  character: string;
  name: string;
  /** The authoring profile: race, accent, cadence… */
  profile: SourceCharacter["profile"];
  /** The base voice with the mood's delivery over it. */
  voice: { engine?: string; voice: string; style?: string; pace?: number; pitch?: number };
  mood?: string;
}

/** A character slot a picture fills. */
export interface JobSlot {
  character: string;
  mood?: string;
  slot: "portrait" | "mouths" | "anchor";
}

export interface JobItem {
  id: string;
  kind: AtomicKind;
  /** Where the new file goes, relative to the pack folder, without its extension. */
  target: string;
  status?: "draft" | "final";
  prompt?: string;
  lore?: string;
  text?: string;
  /** The person's note on the last take. */
  redo?: string;
  /** Pools this asset is a variant of. */
  pools: string[];
  slots: JobSlot[];
  speakers: JobSpeaker[];
}

export interface StudioJob {
  format: typeof JOB_FORMAT;
  pack: { id: string; kind: "base" | "story"; version: string };
  /** Assets to make. */
  items: JobItem[];
  /** Every need, including those no render can fill (empty pools, moods). */
  gaps: Need[];
}

/** The gaps a render or an import can fill: an asset of this pack with no usable file. */
export const isMakeable = (need: Need): need is Need & { id: string } =>
  need.id !== undefined && (need.gap === "media-missing" || need.gap === "file-missing");

/** The take a new file is: the first, or one more than the rejected takes. */
export const targetFor = (id: string, kind: AtomicKind, rejects: number): string =>
  `${KIND_DIR[kind] ?? "media"}/${id}${rejects > 0 ? `.${rejects + 1}` : ""}`;

const byKey = <T>(items: T[], key: (item: T) => string): T[] =>
  [...new Map(items.map((item) => [key(item), item])).values()].sort((a, b) =>
    key(a).localeCompare(key(b)),
  );

/** Every atomic id a node reaches through pools, guarding against cycles. */
function reach(pack: StudioPack, id: string, seen = new Set<string>()): string[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const node = Object.hasOwn(pack.merged.assets, id) ? pack.merged.assets[id] : undefined;
  if (node?.type === "atomic") return [id];
  if (node?.type === "pool") return node.refs.flatMap((ref) => reach(pack, ref, seen));
  return [];
}

function speakerFor(characterId: string, character: SourceCharacter, mood?: string): JobSpeaker {
  const { moods: _moods, ...voice } = character.voice;
  const delivery = mood === undefined ? undefined : character.voice.moods[mood];
  return {
    character: characterId,
    name: character.name,
    profile: character.profile,
    voice: { ...voice, ...delivery },
    ...(mood === undefined ? {} : { mood }),
  };
}

/** The pack's context for each asset: pools, character slots and speakers. */
function contexts(pack: StudioPack) {
  const pools = new Map<string, string[]>();
  const slots = new Map<string, JobSlot[]>();
  const speakers = new Map<string, JobSpeaker[]>();
  const add = <T>(map: Map<string, T[]>, id: string, value: T) =>
    map.set(id, [...(map.get(id) ?? []), value]);

  for (const [id, asset] of Object.entries(pack.merged.assets)) {
    if (asset.type === "pool") for (const ref of asset.refs) add(pools, ref, id);
    if (asset.type !== "composite") continue;
    const { speaker, voice } = asset.layers;
    if (speaker === undefined || voice === undefined) continue;
    const character = Object.hasOwn(pack.merged.characters, speaker.character)
      ? pack.merged.characters[speaker.character]
      : undefined;
    if (character === undefined) continue;
    for (const atomic of reach(pack, voice)) {
      add(speakers, atomic, speakerFor(speaker.character, character, speaker.mood));
    }
  }
  for (const [characterId, character] of Object.entries(pack.merged.characters)) {
    const sets: [string | undefined, Record<string, { refs: string[] } | undefined>][] = [
      [undefined, character.presentation.default],
      ...Object.entries(character.presentation.moods).map(
        ([mood, set]) => [mood, set] as [string, Record<string, { refs: string[] } | undefined>],
      ),
    ];
    for (const [mood, set] of sets) {
      for (const slot of ["portrait", "mouths", "anchor"] as const) {
        for (const ref of set[slot]?.refs ?? []) {
          add(slots, ref, {
            character: characterId,
            ...(mood === undefined ? {} : { mood }),
            slot,
          });
        }
      }
    }
  }
  return { pools, slots, speakers };
}

/** The job: one item per asset of this pack to make, with what a renderer needs to make it. */
export function buildJob(pack: StudioPack, needs: Need[]): StudioJob {
  const context = contexts(pack);
  const items: JobItem[] = [];
  for (const need of needs.filter(isMakeable)) {
    const asset = atomicOf(pack, need.id);
    if (asset === undefined || !ownsAsset(pack, need.id)) continue;
    const optional = {
      ...(asset.status === undefined ? {} : { status: asset.status }),
      ...(asset.prompt === undefined ? {} : { prompt: asset.prompt }),
      ...(asset.lore === undefined ? {} : { lore: asset.lore }),
      ...(asset.text === undefined ? {} : { text: asset.text }),
      ...(asset.redo === undefined ? {} : { redo: asset.redo }),
    };
    items.push({
      id: need.id,
      kind: asset.kind,
      target: targetFor(need.id, asset.kind, asset.rejects?.length ?? 0),
      ...optional,
      pools: [...new Set(context.pools.get(need.id) ?? [])].sort(),
      slots: byKey(
        context.slots.get(need.id) ?? [],
        (slot) => `${slot.character}\u0000${slot.mood ?? ""}\u0000${slot.slot}`,
      ),
      speakers: byKey(
        context.speakers.get(need.id) ?? [],
        (speaker) => `${speaker.character}\u0000${speaker.mood ?? ""}`,
      ),
    });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return {
    format: JOB_FORMAT,
    pack: { id: pack.source.id, kind: pack.source.kind, version: pack.source.version },
    items,
    gaps: needs,
  };
}

/** Write the job as JSON, whole: a reader never sees half of it. */
export const writeJob = (file: string, job: StudioJob): Promise<void> =>
  writeAtomic(file, `${JSON.stringify(job, null, 2)}\n`);
