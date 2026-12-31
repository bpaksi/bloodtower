import { basename } from "node:path";
import {
  captionShownText,
  type DungeonConfig,
  ladderLineFault,
  ladderLines,
  MISS_TOWER,
  type RuntimePack,
  routeFromPack,
  type StoryRoute,
  storyRouteOf,
  tombSkinRefs,
  untimedRoute,
} from "@dark-tower/pack-core";
import type { ChapterPlan } from "../../engine/loops/chapter/chapters.ts";
import type { PlayContent, StoryStart } from "../../engine/loops/chapter/playState.ts";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { OUTCOME_LINE_IDS } from "../../engine/loops/game/outcomeLine.ts";
import { GAME_LIST_STEP } from "../../engine/loops/game/setupFlow.ts";
import { mergeSetupSteps, type ShellStory } from "../../engine/loops/session/pack.ts";
import {
  PROVING_GROUNDS_BOARD,
  PROVING_GROUNDS_PLAY,
} from "../../engine/loops/session/playContent.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import {
  COLD_OPEN_MOMENTS,
  type ColdOpenWords,
  type StoryOpening,
} from "../../protocols/opening.ts";
import { type CompiledPack, type PackLoadIssue, scanPacks } from "../pack/runtime.ts";
import { attachPackMedia } from "./demoLine.ts";

export type StoryCatalog = {
  stories: ShellStory[];
  defaultPlay: PlayContent | null;
  issues: PackLoadIssue[];
  /** Every compiled pack found, base packs too: `/packs/<id>/…` serves their media. */
  packs: CompiledPack[];
};

const coverUrl = (packId: string, file: string) =>
  `/packs/${encodeURIComponent(packId)}/assets/${encodeURIComponent(file)}`;

/** A line's caption is `<line id>.caption`; its speaker is on a `<line id>.say` composite. */
export const CAPTION_SUFFIX = ".caption";
export const SAY_SUFFIX = ".say";

/**
 * The pack's spoken lines by id: a voice asset with its caption text and speaker, or a caption
 * alone (a line with no clip yet, which the board shows on the host's timer).
 */
export const packLines = (
  manifest: RuntimePack,
): Map<string, { speaker: string; text: string; voiced: boolean }> => {
  const lines = new Map<string, { speaker: string; text: string; voiced: boolean }>();
  const assets = manifest.assets;
  const own = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
  for (const [id, asset] of Object.entries(assets)) {
    if (asset.type !== "atomic") continue;
    if (id.endsWith(CAPTION_SUFFIX)) continue;
    const voiced = asset.kind === "voice";
    if (!voiced && asset.kind !== "caption") continue;
    const caption = voiced ? own(`${id}${CAPTION_SUFFIX}`) : asset;
    if (caption?.type !== "atomic" || caption.kind !== "caption" || caption.text === undefined) {
      continue;
    }
    const say = own(`${id}${SAY_SUFFIX}`);
    const speaker =
      say?.type === "composite" && say.layers.speaker ? say.layers.speaker.character : "narrator";
    lines.set(id, { speaker, text: caption.text, voiced });
  }
  return lines;
};

/** pack-v2 kinds the board's media code still names (`line`, `still`, `portrait`, ...). */
const LEGACY_KIND: Record<string, string> = {
  voice: "line",
  image: "still",
  portrait: "portrait",
  mouth_set: "portrait",
  sfx: "sfx",
  ambient: "ambient",
  music: "music",
};

/** The voiced lines the board can name, and those with a clip on disk (#463). */
const narrationFrom = (pack: CompiledPack) => {
  const manifest = pack.manifest;
  const seals = new Set((manifest.seals ?? []).flatMap((seal) => (seal.voice ? [seal.voice] : [])));
  const spoken = (id: string) =>
    OUTCOME_LINE_IDS.includes(id) || BOARD_LINE_IDS.includes(id) || seals.has(id);
  const lines = [...packLines(manifest).keys()].filter(spoken);
  return { lines, clips: lines.filter((id) => pack.files.has(id)) };
};

/**
 * The story's seals, each with the base pack's boon at the same place (DEC-303, Q-C3-17). A seal
 * with no boon row is reported as a pack issue and left out.
 */
const sealDefs = (pack: CompiledPack, issues: PackLoadIssue[]) => {
  const manifest = pack.manifest;
  const lines = packLines(manifest);
  return (manifest.seals ?? []).flatMap((seal, index) => {
    const boon = manifest.seal_boons?.[index];
    if (!boon) {
      issues.push({
        rule: "P2-1",
        file: `${pack.id}/manifest.json`,
        path: `seals.${index}`,
        message: `P2-1: seal ${seal.id} has no boon: the base pack lists too few seal_boons.`,
      });
      return [];
    }
    const caption = seal.voice ? lines.get(seal.voice)?.text : undefined;
    return [
      {
        id: seal.id,
        name: seal.name,
        glyph: boon.glyph,
        boon: boon.text,
        moves: boon.move,
        ...(seal.voice ? { line: seal.voice } : {}),
        ...(caption ? { caption } : {}),
      },
    ];
  });
};

/**
 * Random placements (pack-v3): each top-level quest the story places with `space: random`. The
 * engine draws its space from the game seed when play begins (ADR 0005), so it is not fixed here.
 */
const placementsFrom = (manifest: RuntimePack) =>
  Object.entries(manifest.quests).flatMap(([id, quest]) =>
    quest.place.space === "random"
      ? [
          {
            quest: id,
            kingdom: quest.place.kingdom,
            ...(quest.place.terrain ? { terrain: quest.place.terrain } : {}),
          },
        ]
      : [],
  );

/** Named character bosses (pack-v3): chapter quests and top-level quests that name one. */
const bossesFrom = (manifest: RuntimePack): Record<string, string> => {
  const bosses: Record<string, string> = {};
  for (const [id, quest] of Object.entries(manifest.quests)) {
    if (quest.boss) bosses[id] = quest.boss;
  }
  for (const chapter of manifest.chapters ?? []) {
    for (const quest of chapter.quests) if (quest.boss) bosses[quest.id] = quest.boss;
  }
  return bosses;
};

/** The pack's start, without anything the engine does not read. */
const startFrom = (manifest: RuntimePack): StoryStart | null => {
  if (!manifest.start) return null;
  const { start } = manifest;
  const assignments = start.assignments.map(({ hero, kingdom }) => ({ hero, kingdom }));
  return start.mode === "all-same"
    ? { mode: start.mode, space: start.space, assignments }
    : { mode: start.mode, assignments };
};

/**
 * A Tomb's skin with each caption's words in place of its id (DEC-1043), so the game's save holds the
 * words and a changed pack never alters a game in play. The pack schema refuses an id with no caption;
 * one that gets here anyway is reported, and the Tomb shows the game's own words there.
 */
const withSkinWords = (
  pack: CompiledPack,
  questId: string,
  dungeon: DungeonConfig,
  issues: PackLoadIssue[],
): DungeonConfig => {
  if (dungeon.type !== "tomb" || !dungeon.skin) return dungeon;
  const { assets } = pack.manifest;
  const skin = Object.fromEntries(
    tombSkinRefs(dungeon).flatMap(([field, id]) => {
      const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
      const text =
        asset?.type === "atomic" && asset.kind === "caption" && asset.text !== undefined
          ? captionShownText(asset.text)
          : null;
      if (text?.ok && text.text !== "") return [[field, text.text]];
      issues.push({
        rule: "P2-2",
        file: `${pack.id}/manifest.json`,
        path: `chapters.quests.${questId}.dungeon.skin.${field}`,
        message: `P2-2: the ${field} of Tomb ${questId} names "${id}", which is not a caption with words.`,
      });
      return [];
    }),
  );
  return { ...dungeon, skin };
};

/** The space an all-same start names, when the Board has no such space. */
const unknownStart = (manifest: RuntimePack): string | null =>
  manifest.start?.mode === "all-same" && !PROVING_GROUNDS_BOARD.spaceById.has(manifest.start.space)
    ? manifest.start.space
    : null;

/** The story whose own cold open replaced the stair (DEC-1038): it never plays the stair again. */
const COLD_OPEN_STORY = "ruined-keep";

/**
 * The cold open's words, from the pack's `<line id>.caption` assets. All of them: the cold open.
 * None, and not the Ruined Keep: no cold open, so the stair. Otherwise the words are broken, so
 * the story plays no opening and the pack is reported.
 */
const openingFrom = (pack: CompiledPack, issues: PackLoadIssue[]): StoryOpening => {
  const { assets } = pack.manifest;
  const words = COLD_OPEN_MOMENTS.flatMap((id) => {
    const key = `${id}${CAPTION_SUFFIX}`;
    const asset = Object.hasOwn(assets, key) ? assets[key] : undefined;
    return asset?.type === "atomic" && asset.kind === "caption" && asset.text
      ? [[id, asset.text] as const]
      : [];
  });
  if (words.length === COLD_OPEN_MOMENTS.length) return Object.fromEntries(words) as ColdOpenWords;
  if (words.length === 0 && pack.id !== COLD_OPEN_STORY) return "stair";
  const found = new Set<string>(words.map(([id]) => id));
  const missing = COLD_OPEN_MOMENTS.filter((id) => !found.has(id));
  issues.push({
    rule: "cold-open",
    file: `${pack.id}/manifest.json`,
    path: "assets",
    message: `The cold open has no caption for ${missing.join(", ")}, so no opening plays.`,
  });
  return "none";
};

/**
 * The words of one caption, or null when it has none or lacks the blank the game fills. The pack
 * schema refuses both, so one that gets here comes from a manifest made some other way.
 */
const ladderWords = (pack: CompiledPack, issues: PackLoadIssue[]): Map<string, string> | null => {
  const { assets, board } = pack.manifest;
  const names = Object.values(board?.spaces ?? {}).flatMap((space) => space.name ?? []);
  const words = new Map<string, string>();
  let whole = true;
  for (const row of ladderLines(pack.manifest)) {
    const { path, line } = row;
    const asset = Object.hasOwn(assets, line) ? assets[line] : undefined;
    const shown =
      asset?.type === "atomic" && asset.kind === "caption" && asset.text !== undefined
        ? captionShownText(asset.text)
        : null;
    const fault =
      shown?.ok && shown.text !== ""
        ? ladderLineFault(shown.text, row, names)
        : "is not a caption with words";
    if (shown?.ok && fault === null) {
      words.set(line, shown.text);
      continue;
    }
    whole = false;
    issues.push({
      rule: "P2-2",
      file: `${pack.id}/manifest.json`,
      path: path.join("."),
      message: `P2-2: "${line}" ${fault}, so story ${pack.id} plays without objectives and Board prompts.`,
    });
  }
  return whole ? words : null;
};

/**
 * The side jobs' timers and what a miss costs (DEC-1042), with the caption's words. A job whose skull
 * goes on a space with no building plays without either, and the load says so.
 */
const timedRoute = (
  pack: CompiledPack,
  route: StoryRoute,
  say: (id: string) => string,
  issues: PackLoadIssue[],
): StoryRoute => ({
  ...route,
  detours: route.detours.map((detour) => {
    const { id, chapter, miss } = detour;
    if (!miss) return detour;
    if (miss.skull !== MISS_TOWER && !PROVING_GROUNDS_BOARD.spaceById.get(miss.skull)?.building) {
      issues.push({
        rule: "P2-1",
        file: `${pack.id}/manifest.json`,
        path: "route.detours",
        message: `P2-1: ${id} puts its skull on "${miss.skull}", which has no building, so it has no timer.`,
      });
      return { id, chapter };
    }
    return { ...detour, miss: { ...miss, line: say(miss.line) } };
  }),
});

/**
 * The pack's objectives and Board pieces (DEC-1039, DEC-1040) with each caption's words in place of
 * its id, as `withSkinWords` does for a Tomb. One broken line drops both, so the table is never sent
 * to a quest the game does not open.
 */
const ladderFrom = (
  pack: CompiledPack,
  route: StoryRoute | null,
  issues: PackLoadIssue[],
): Pick<ChapterPlan, "route" | "objectives" | "pieces"> => {
  const { objectives, pieces } = pack.manifest;
  // Without them nothing could show a timer or ask for a cost.
  const plain = route ? { route: untimedRoute(route) } : {};
  if (!objectives && !pieces) return plain;
  const words = ladderWords(pack, issues);
  if (!words) return plain;
  const say = (id: string) => words.get(id) ?? id;
  const lines = (rows: readonly { quest: string; line: string }[]) =>
    rows.map(({ quest, line }) => ({ quest, line: say(line) }));
  return {
    ...(route ? { route: timedRoute(pack, route, say, issues) } : {}),
    ...(objectives
      ? {
          objectives: {
            current: lines(objectives.current),
            tower: say(objectives.tower),
            side: lines(objectives.side),
            goal: {
              before: say(objectives.goal.before),
              after: say(objectives.goal.after),
              changesAfter: objectives.goal.changes_after,
            },
            clues: lines(objectives.clues),
            timer: {
              daysLeft: say(objectives.timer.days_left),
              lastDay: say(objectives.timer.last_day),
            },
          },
        }
      : {}),
    ...(pieces
      ? {
          pieces: {
            quests: Object.fromEntries(
              pieces.quests.map(({ quest, piece, opens_after: after }) => [
                quest,
                { piece, ...(after === undefined ? {} : { opensAfter: after }) },
              ]),
            ),
            onDone: Object.fromEntries(
              pieces.place.flatMap((row) =>
                "quest_done" in row ? [[row.quest_done, row.lines.map(say)]] : [],
              ),
            ),
            onChapter: Object.fromEntries(
              pieces.place.flatMap((row) =>
                "chapter" in row ? [[row.chapter, row.lines.map(say)]] : [],
              ),
            ),
            remove: {
              done: say(pieces.remove.done),
              expired: say(pieces.remove.expired),
              tower: say(pieces.remove.tower),
            },
          },
        }
      : {}),
  };
};

const storyPlayData = (pack: CompiledPack, issues: PackLoadIssue[]): StoryPlayData => {
  const manifest = pack.manifest;
  const tuning = manifest.tuning;
  const chapters = manifest.chapters ?? [];
  // A chapter quest with a top-level quest's id is that quest (pack-v3): it takes the top-level
  // quest's fixed space and dungeon block when the chapter entry names none.
  const listedQuests = chapters.map((chapter) => ({
    ...chapter,
    quests: chapter.quests.map((quest) => {
      const top = Object.hasOwn(manifest.quests, quest.id) ? manifest.quests[quest.id] : undefined;
      if (!top) return quest;
      // Lint reads the same inheritance (compiler/checks.ts), so it checks what the engine plays.
      const dungeon = quest.dungeon ?? top.dungeon;
      const placed = dungeon ? { ...quest, dungeon } : quest;
      if (quest.place || top.place.space === "random") return placed;
      return { ...placed, place: { space: top.place.space, type: "wild" as const } };
    }),
  }));
  const chapterQuests = listedQuests.map((chapter) => ({
    ...chapter,
    quests: chapter.quests.map((quest) =>
      quest.dungeon
        ? { ...quest, dungeon: withSkinWords(pack, quest.id, quest.dungeon, issues) }
        : quest,
    ),
  }));
  const placements = placementsFrom(manifest);
  const bosses = bossesFrom(manifest);
  const start = startFrom(manifest);
  // The pack's own route (DEC-1043); an older Ruined Keep pack is known by its six quests.
  const route = manifest.route
    ? routeFromPack(manifest.route, chapterQuests)
    : storyRouteOf(chapterQuests);
  return {
    narration: narrationFrom(pack),
    opening: openingFrom(pack, issues),
    quests: { chapters: chapterQuests, scenes: manifest.scenes, items: manifest.items },
    ...(tuning ? { tuning } : {}),
    ...(placements.length > 0 ? { placements } : {}),
    ...(Object.keys(bosses).length > 0 ? { bosses } : {}),
    ...(start ? { start } : {}),
    ...(manifest.first_move ? { firstMove: manifest.first_move } : {}),
    ...(manifest.rumours ? { rumours: manifest.rumours } : {}),
    chapters: tuning
      ? {
          chapters: chapterQuests.map((chapter) => ({
            id: chapter.id,
            index: chapter.index,
            kingdoms: chapter.kingdoms,
            quests: chapter.quests.flatMap((quest) =>
              quest.place ? [{ id: quest.id, spaceId: quest.place.space }] : [],
            ),
          })),
          seals: sealDefs(pack, issues),
          ...(manifest.tower ? { towerUnlock: manifest.tower.unlock } : {}),
          ...ladderFrom(pack, route, issues),
          foeLevel: {
            chapter1: tuning.setup.foe_level_by_chapter.chapter_1,
            perChapter: tuning.setup.foe_level_by_chapter.per_chapter,
          },
          sealBreakMin: tuning.skulls.seal_break.min,
        }
      : null,
  };
};

/** What a story needs to be played: without these it is listed, but Not ready. */
const missingForPlay = (manifest: RuntimePack): string[] =>
  (["players", "start", "chapters"] as const).filter((key) => manifest[key] === undefined);

/** The board graph a story plays on: the physical board, with the story's start. */
const playContentFor = (manifest: RuntimePack): PlayContent | null => {
  const start = startFrom(manifest);
  if (!start) return null;
  const sameAsBase = JSON.stringify(manifest.start) === JSON.stringify(PROVING_GROUNDS_PLAY.start);
  if (sameAsBase) return PROVING_GROUNDS_PLAY;
  return { board: PROVING_GROUNDS_BOARD, start };
};

const storyFrom = (pack: CompiledPack, issues: PackLoadIssue[]): ShellStory => {
  const manifest = pack.manifest;
  const missing = missingForPlay(manifest);
  if (missing.length > 0 && manifest.playable !== false) {
    issues.push({
      rule: "P2-1",
      file: `${pack.id}/manifest.json`,
      path: "(file)",
      message: `P2-1: story ${pack.id} has no ${missing.join(", ")}, so it is listed as Not ready.`,
    });
  }
  const nowhere = unknownStart(manifest);
  if (nowhere !== null) {
    issues.push({
      rule: "P2-1",
      file: `${pack.id}/manifest.json`,
      path: "start.space",
      message: `P2-1: story ${pack.id} starts on "${nowhere}", which is not on the Board, so it is listed as Not ready.`,
    });
  }
  const playable = (manifest.playable ?? true) && missing.length === 0 && nowhere === null;
  const tuningHeroes = manifest.tuning?.heroes;
  const heroes = (manifest.heroes ?? []).map((hero) => {
    // The tuning key for the magic user is `magic_user`; a role with no row leaves fight and hit
    // points unset, which the board reads as unavailable.
    const key = hero.role.replace("-", "_");
    const row =
      tuningHeroes && Object.hasOwn(tuningHeroes, key)
        ? tuningHeroes[key as keyof typeof tuningHeroes]
        : undefined;
    return {
      id: hero.id,
      name: hero.name,
      card: {
        role: hero.role,
        ability: hero.ability,
        ...(row ? { fight: row.fight, hitPoints: row.hit_points } : {}),
      },
    };
  });
  const story: ShellStory = {
    card: {
      id: pack.id,
      title: manifest.name,
      tagline: manifest.tagline ?? null,
      playable,
      players: manifest.players ?? null,
      cover: pack.cover ? coverUrl(pack.id, basename(pack.cover)) : null,
    },
    settings: (manifest.settings ?? []).map((setting) => ({
      id: setting.id,
      label: setting.label,
      options: setting.options.map((option) => ({ id: option.id, label: option.label })),
      default: setting.default,
    })),
    ...(manifest.setup && "markers" in manifest.setup
      ? { setup: [GAME_LIST_STEP], setupManifest: manifest.setup }
      : {
          setup: mergeSetupSteps(
            (manifest.setup ?? []).map((step) => ({ id: step.id, label: step.label })),
          ),
        }),
    heroes,
    ...(playable ? { play: storyPlayData(pack, issues) } : {}),
  };
  const indexed = new Map<string, { kind: string }>();
  for (const id of pack.files.keys()) {
    const asset = Object.hasOwn(manifest.assets, id) ? manifest.assets[id] : undefined;
    if (asset?.type !== "atomic") continue;
    // pack-v3 has no `glow` kind: a cover's mask is an image named `glow.*` (A1-8b-2).
    const kind =
      asset.kind === "image" && id.startsWith("glow.") ? "glow" : LEGACY_KIND[asset.kind];
    indexed.set(id, { kind: kind ?? asset.kind });
  }
  // The demo entry's line rows and packed files (A1-8b-2, D49). Ids only.
  attachPackMedia(story, {
    packId: pack.id,
    lines: new Map(
      [...packLines(manifest)].map(([id, line]) => [
        id,
        { speaker: line.speaker, text: line.text },
      ]),
    ),
    indexed,
  });
  return story;
};

/**
 * The stories `PACKS_DIR` holds, from its compiled packs (#952). A base pack gets no door, but its
 * media is served. A story that cannot be played (no chapters, or `playable: false`) is listed as
 * Not ready. Nothing throws: every problem is an issue the host logs.
 */
export const loadStoryCatalog = (packsDir: string): StoryCatalog => {
  const scan = scanPacks(packsDir);
  const issues = [...scan.issues];
  const stories: ShellStory[] = [];
  let defaultPlay: PlayContent | null = null;
  for (const pack of scan.packs) {
    if (pack.kind !== "story") continue;
    const story = storyFrom(pack, issues);
    stories.push(story);
    if (story.card.playable && !defaultPlay) defaultPlay = playContentFor(pack.manifest);
  }
  stories.sort((a, b) => a.card.id.localeCompare(b.card.id));
  return { stories, defaultPlay, issues, packs: scan.packs };
};
