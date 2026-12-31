import type { z } from "zod";
import {
  captionShownText,
  type RuntimeAsset,
  refsOf,
  type SourceAsset,
  speakersOf,
} from "./assets.ts";
import { ladderLineFault, ladderLines, type PackObjectives, type PackPieces } from "./campaign.ts";
import type { PresentationSlots } from "./character.ts";
import { type DungeonConfig, tombSkinRefs } from "./dungeon.ts";
import { MISS_TOWER, type PackRoute } from "./route.ts";

interface Closed {
  assets: Record<string, SourceAsset | RuntimeAsset>;
  characters: Record<
    string,
    {
      presentation: {
        default: PresentationSlots;
        moods: Record<string, Partial<PresentationSlots>>;
      };
    }
  >;
  quests: Record<
    string,
    {
      boss?: string | undefined;
      scene?: string | undefined;
      dungeon?: DungeonConfig | undefined;
    }
  >;
  heroes?: Array<{ id: string; portrait: string; voice?: string | undefined }> | undefined;
  board?: { spaces: Record<string, { name?: string | undefined }> } | undefined;
  chapters?:
    | Array<{
        id: string;
        quests: Array<{
          id: string;
          boss?: string | undefined;
          dungeon?: DungeonConfig | undefined;
        }>;
      }>
    | undefined;
  start?: { space?: string; assignments: Array<{ hero: string }> } | undefined;
  route?: PackRoute | undefined;
  setup?:
    | readonly unknown[]
    | { markers: { placed: Array<{ space: string }> }; skulls: { in_play: number } }
    | undefined;
  tuning?: { skulls: { supply: number } } | undefined;
  seals?: Array<{ id: string; voice?: string | undefined }> | undefined;
  objectives?: PackObjectives | undefined;
  pieces?: PackPieces | undefined;
  /** A base pack has one layer; a runtime pack keeps story and base apart. */
  beats?: ClosedBinding[] | { story: ClosedBinding[]; base: ClosedBinding[] } | undefined;
}

interface ClosedBinding {
  id: string;
  scope: Partial<Record<"space" | "quest" | "character" | "boss", string | undefined>>;
  guard?: { chapter?: string | undefined } | undefined;
  pool: { refs: string[] };
}

/** Dangling references in a pack that has to resolve on its own (a base pack or a runtime pack). */
export function checkClosedRefs(pack: Closed, ctx: z.RefinementCtx): void {
  const missing = (path: (string | number)[], what: string, id: string): void => {
    ctx.addIssue({ code: "custom", path, message: `${what} "${id}" does not exist in the pack.` });
  };
  // Own keys only: an id like "constructor" must not match an inherited Object.prototype member.
  const hasAsset = (id: string): boolean => Object.hasOwn(pack.assets, id);
  const hasCharacter = (id: string): boolean => Object.hasOwn(pack.characters, id);
  for (const [id, node] of Object.entries(pack.assets)) {
    for (const ref of refsOf(node)) {
      if (!hasAsset(ref)) missing(["assets", id], "asset", ref);
    }
    for (const { character, mood } of speakersOf(node)) {
      const known = hasCharacter(character) ? pack.characters[character] : undefined;
      if (!known) {
        missing(["assets", id], "character", character);
      } else {
        if (mood !== undefined && !Object.hasOwn(known.presentation.moods, mood)) {
          ctx.addIssue({
            code: "custom",
            path: ["assets", id],
            message: `mood "${mood}" does not exist on character "${character}".`,
          });
        }
      }
    }
  }
  for (const [index, hero] of (pack.heroes ?? []).entries()) {
    for (const ref of [hero.portrait, hero.voice]) {
      if (ref !== undefined && !hasAsset(ref)) missing(["heroes", index], "asset", ref);
    }
  }
  for (const [id, character] of Object.entries(pack.characters)) {
    const slotSets = [
      character.presentation.default,
      ...Object.values(character.presentation.moods),
    ];
    for (const slots of slotSets) {
      for (const pool of Object.values(slots)) {
        for (const ref of pool.refs) {
          if (!hasAsset(ref)) missing(["characters", id], "asset", ref);
        }
      }
    }
  }
  /** A Tomb's words are captions of this pack (DEC-1043). */
  const checkSkin = (path: (string | number)[], dungeon: DungeonConfig | undefined): void => {
    for (const [field, ref] of dungeon ? tombSkinRefs(dungeon) : []) {
      const at = [...path, "dungeon", "skin", field];
      const asset = hasAsset(ref) ? pack.assets[ref] : undefined;
      if (asset === undefined) missing(at, "asset", ref);
      else if (asset.type !== "atomic" || asset.kind !== "caption" || asset.text === undefined) {
        ctx.addIssue({
          code: "custom",
          path: at,
          message: `P2-2: the Tomb's ${field} names "${ref}", which is not a caption with words.`,
        });
      }
    }
  };
  for (const [id, quest] of Object.entries(pack.quests)) checkSkin(["quests", id], quest.dungeon);
  // The objectives' and pieces' words are captions too, and the game fills their blanks (DEC-1039).
  const spaceNames = Object.values(pack.board?.spaces ?? {}).flatMap((row) => row.name ?? []);
  for (const row of ladderLines(pack)) {
    const { path, line } = row;
    const asset = hasAsset(line) ? pack.assets[line] : undefined;
    if (asset === undefined) {
      missing(path, "asset", line);
      continue;
    }
    const shown =
      asset.type === "atomic" && asset.kind === "caption" && asset.text !== undefined
        ? captionShownText(asset.text)
        : null;
    const fault =
      shown?.ok && shown.text !== ""
        ? ladderLineFault(shown.text, row, spaceNames)
        : "is not a caption with words";
    if (fault) {
      ctx.addIssue({ code: "custom", path, message: `P2-2: "${line}" ${fault}.` });
    }
  }
  const chapterQuestIds = new Set<string>();
  for (const [ci, chapter] of (pack.chapters ?? []).entries()) {
    for (const [qi, quest] of chapter.quests.entries()) {
      chapterQuestIds.add(quest.id);
      checkSkin(["chapters", ci, "quests", qi], quest.dungeon);
      if (quest.boss !== undefined && !hasCharacter(quest.boss)) {
        missing(["chapters", ci, "quests", qi, "boss"], "character", quest.boss);
      }
    }
  }
  if (pack.start !== undefined && pack.heroes !== undefined) {
    const heroIds = new Set(pack.heroes.map((hero) => hero.id));
    for (const [index, assignment] of pack.start.assignments.entries()) {
      if (!heroIds.has(assignment.hero)) {
        missing(["start", "assignments", index, "hero"], "hero", assignment.hero);
      }
    }
  }
  const { board, setup, tuning } = pack;
  if (board !== undefined && pack.start?.space !== undefined) {
    const { space } = pack.start;
    if (!Object.hasOwn(board.spaces, space)) missing(["start", "space"], "space", space);
  }
  for (const [at, { miss }] of (pack.route?.detours ?? []).entries()) {
    if (board === undefined || !miss || miss.skull === MISS_TOWER) continue;
    if (!Object.hasOwn(board.spaces, miss.skull)) {
      missing(["route", "detours", at, "miss", "skull"], "space", miss.skull);
    }
  }
  if (setup !== undefined && "markers" in setup) {
    for (const [index, row] of setup.markers.placed.entries()) {
      if (board !== undefined && !Object.hasOwn(board.spaces, row.space)) {
        missing(["setup", "markers", "placed", index, "space"], "space", row.space);
      }
    }
    if (tuning !== undefined && setup.skulls.in_play !== tuning.skulls.supply) {
      ctx.addIssue({
        code: "custom",
        path: ["setup", "skulls", "in_play"],
        message: `P2-1: setup has ${setup.skulls.in_play} skulls in play and the tuning supply is ${tuning.skulls.supply} (DEC-1008).`,
      });
    }
  }
  for (const [index, seal] of (pack.seals ?? []).entries()) {
    if (seal.voice === undefined) continue;
    const voice = hasAsset(seal.voice) ? pack.assets[seal.voice] : undefined;
    if (voice === undefined) {
      missing(["seals", index, "voice"], "asset", seal.voice);
    } else if (voice.type === "atomic" && voice.kind !== "voice") {
      ctx.addIssue({
        code: "custom",
        path: ["seals", index, "voice"],
        message: `P2-2: seal ${seal.id} voice "${seal.voice}" is a ${voice.kind}, not a voice line.`,
      });
    }
  }
  const layers: Array<[(string | number)[], ClosedBinding[]]> =
    pack.beats === undefined
      ? []
      : Array.isArray(pack.beats)
        ? [[["beats"], pack.beats]]
        : [
            [["beats", "story"], pack.beats.story],
            [["beats", "base"], pack.beats.base],
          ];
  const chapterIds =
    pack.chapters === undefined ? undefined : new Set(pack.chapters.map((c) => c.id));
  for (const [prefix, bindings] of layers) {
    for (const [index, binding] of bindings.entries()) {
      const at = (...rest: (string | number)[]) => [...prefix, index, ...rest];
      for (const [ri, ref] of binding.pool.refs.entries()) {
        if (!hasAsset(ref)) missing(at("pool", "refs", ri), "asset", ref);
      }
      const { space, quest, character, boss } = binding.scope;
      for (const [key, ref] of [
        ["character", character],
        ["boss", boss],
      ] as const) {
        if (ref !== undefined && !hasCharacter(ref)) missing(at("scope", key), "character", ref);
      }
      if (
        quest !== undefined &&
        !Object.hasOwn(pack.quests, quest) &&
        !chapterQuestIds.has(quest)
      ) {
        missing(at("scope", "quest"), "quest", quest);
      }
      if (
        space !== undefined &&
        pack.board !== undefined &&
        !Object.hasOwn(pack.board.spaces, space)
      ) {
        missing(at("scope", "space"), "space", space);
      }
      // A base binding may name a chapter of any story, so only the story layer's are checked.
      const chapter = prefix[1] === "base" ? undefined : binding.guard?.chapter;
      if (chapter !== undefined && chapterIds !== undefined && !chapterIds.has(chapter)) {
        missing(at("guard", "chapter"), "chapter", chapter);
      }
    }
  }
  for (const [id, quest] of Object.entries(pack.quests)) {
    if (quest.boss !== undefined && !hasCharacter(quest.boss)) {
      missing(["quests", id, "boss"], "character", quest.boss);
    }
    if (quest.scene !== undefined && !hasAsset(quest.scene)) {
      missing(["quests", id, "scene"], "asset", quest.scene);
    }
  }
}
