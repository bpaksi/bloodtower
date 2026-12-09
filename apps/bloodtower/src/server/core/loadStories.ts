import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { type BoardSpaceInput, buildBoardGraph } from "../../engine/loops/chapter/board.ts";
import type { PlayContent } from "../../engine/loops/chapter/playState.ts";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { OUTCOME_LINE_IDS } from "../../engine/loops/game/outcomeLine.ts";
import { mergeSetupSteps, type ShellStory } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import { idSchema } from "../../protocols/pack-v2/index.ts";
import {
  indexPackAssets,
  type PackAsset,
  type PackAssetIndex,
  resolveCover,
} from "../pack/assets.ts";
import { loadPackV2Dir, type PackV2LoadIssue } from "../pack/v2/load.ts";
import { attachPackMedia } from "./demoLine.ts";

export type StoryCatalog = {
  stories: ShellStory[];
  defaultPlay: PlayContent | null;
  issues: PackV2LoadIssue[];
  /** Image catalogs for the packs, so `/packs/<id>/assets/<file>` can serve covers and stills. */
  assetIndexes: PackAssetIndex[];
};

const coverUrl = (packId: string, file: string) =>
  `/packs/${encodeURIComponent(packId)}/assets/${encodeURIComponent(file)}`;

const indexAssets = (
  packRoot: string,
  packId: string,
  assets: readonly {
    id: string;
    type: PackAsset["type"];
    target: PackAsset["target"];
    status: PackAsset["status"];
    path?: string;
  }[],
  cover?: string,
): PackAssetIndex =>
  indexPackAssets(packRoot, {
    pack_id: packId,
    assets: assets.map((asset) => ({
      id: asset.id,
      type: asset.type,
      target: asset.target,
      status: asset.status,
      ...(asset.path ? { path: asset.path } : {}),
    })),
    ...(cover ? { cover } : {}),
  });

const kingdomLabels = [
  { id: "N" as const, name: "Arisilon", label: "Arisilon (N)" },
  { id: "E" as const, name: "Brynthia", label: "Brynthia (E)" },
  { id: "S" as const, name: "Durnin", label: "Durnin (S)" },
  { id: "W" as const, name: "Zenon", label: "Zenon (W)" },
];

// A board that cannot be read is reported as a pack issue (the host logs it), never dropped.
const playContentFor = (
  packsRoot: string,
  story: {
    base_pack: string;
    day: { move_roll: { dice: string; floor: number } };
    start: PlayContent["start"];
  },
  issues: PackV2LoadIssue[],
): PlayContent | null => {
  if (story.base_pack === "base") return PROVING_GROUNDS_PLAY;
  const spacesPath = join(packsRoot, story.base_pack, "board", "spaces.json");
  try {
    const boardJson = JSON.parse(readFileSync(spacesPath, "utf8")) as { spaces: BoardSpaceInput[] };
    return {
      board: buildBoardGraph({ kingdoms: kingdomLabels, spaces: boardJson.spaces }),
      moveRoll: { dice: story.day.move_roll.dice, floor: story.day.move_roll.floor },
      start: story.start,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({
      rule: "P2-1",
      file: `${story.base_pack}/board/spaces.json`,
      path: "(file)",
      message: `P2-1: the board for base pack ${story.base_pack} could not be read: ${message}`,
    });
    return null;
  }
};

type LoadedStory = Extract<ReturnType<typeof loadPackV2Dir>, { ok: true; kind: "story" }>;

/**
 * The quests and chapter plan a real game reads from the story pack (F1/03, DEC-949). A quest
 * with no place is left out of its chapter's goal. Numbers come from the base tuning; with no
 * tuning there is no chapter plan, and the quests still load.
 */
const narrationFrom = (story: LoadedStory["pack"], assets: PackAssetIndex) => {
  const seals = new Set((story.seals ?? []).flatMap((seal) => (seal.voice ? [seal.voice] : [])));
  // The outcome beats' lines, the seals' and the board's other voiced lines (#463).
  const spoken = (id: string) =>
    OUTCOME_LINE_IDS.includes(id) || BOARD_LINE_IDS.includes(id) || seals.has(id);
  const lines = story.assets.flatMap((row) =>
    row.type === "line" && spoken(row.id) ? [row.id] : [],
  );
  // A clip is packed when the asset route can serve it by id: named by `assets/index.json`, or
  // declared with its own file in pack.yaml.
  const packed = (id: string) =>
    assets.indexed.get(id)?.kind === "line" || assets.declaredSounds.has(id);
  return { lines, clips: lines.filter(packed) };
};

/**
 * The story's seals, each with the base pack's boon at the same place (DEC-303, Q-C3-17). A seal
 * with no boon row is reported as a pack issue and left out.
 */
const sealDefs = (
  story: LoadedStory["pack"],
  base: LoadedStory["base"],
  issues: PackV2LoadIssue[],
) =>
  (story.seals ?? []).flatMap((seal, index) => {
    const boon = base.seal_boons?.[index];
    if (!boon) {
      issues.push({
        rule: "P2-1",
        file: `${story.pack_id}/pack.yaml`,
        path: `seals.${index}`,
        message: `P2-1: seal ${seal.id} has no boon: base pack ${base.pack_id} lists too few seal_boons.`,
      });
      return [];
    }
    const caption = story.assets.find((row) => row.id === seal.voice)?.text;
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

const storyPlayData = (
  story: LoadedStory["pack"],
  base: LoadedStory["base"],
  assets: PackAssetIndex,
  issues: PackV2LoadIssue[],
): StoryPlayData => {
  const tuning = base.tuning;
  return {
    narration: narrationFrom(story, assets),
    quests: { chapters: story.chapters, scenes: story.scenes, items: story.items },
    ...(tuning ? { tuning } : {}),
    chapters: tuning
      ? {
          chapters: story.chapters.map((chapter) => ({
            id: chapter.id,
            index: chapter.index,
            kingdoms: chapter.kingdoms,
            quests: chapter.quests.flatMap((quest) =>
              quest.place ? [{ id: quest.id, spaceId: quest.place.space }] : [],
            ),
          })),
          seals: sealDefs(story, base, issues),
          ...(story.tower ? { towerUnlock: story.tower.unlock } : {}),
          foeLevel: {
            chapter1: tuning.setup.foe_level_by_chapter.chapter_1,
            perChapter: tuning.setup.foe_level_by_chapter.per_chapter,
          },
          sealBreakMin: tuning.skulls.seal_break.min,
        }
      : null,
  };
};

/**
 * A story pack that failed to load, as a door that is not playable. It reads only the manifest's
 * id and title; a base pack or an unreadable manifest gets no door (its issues are already
 * reported, and a manifest that cannot be read adds one more).
 */
const notReadyStory = (
  dir: string,
  folder: string,
  issues: PackV2LoadIssue[],
): ShellStory | null => {
  const manifest = ["pack.yaml", "pack.yml", "pack.json"]
    .map((file) => join(dir, file))
    .find((path) => existsSync(path));
  if (!manifest) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(manifest, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const head = parsed as Record<string, unknown>;
    if (head.kind === "base-content") return null;
    const id = typeof head.pack_id === "string" && head.pack_id !== "" ? head.pack_id : folder;
    // An id that cannot be a door is reported by the loader and gets no door (C2-14 EV-03).
    if (!idSchema.safeParse(id).success) return null;
    const title = typeof head.title === "string" && head.title !== "" ? head.title : id;
    return {
      card: { id, title, tagline: null, playable: false, players: null, cover: null },
      settings: [],
      setup: [],
      heroes: [],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({
      rule: "P2-1",
      file: folder,
      path: "(file)",
      message: `P2-1: the manifest could not be read for Pick story: ${message}`,
    });
    return null;
  }
};

export const loadStoryCatalog = (packsDir: string): StoryCatalog => {
  const root = realpathSync(resolve(packsDir));
  const stories: ShellStory[] = [];
  const issues: PackV2LoadIssue[] = [];
  const assetIndexes: PackAssetIndex[] = [];
  let defaultPlay: PlayContent | null = null;

  for (const name of readdirSync(root, { withFileTypes: true })) {
    if (!name.isDirectory()) continue;
    const dir = join(root, name.name);
    // Every door loads through v2. A folder that does not load is reported, never dropped.
    const loaded = loadPackV2Dir(dir, root);
    if (!loaded.ok) {
      issues.push(...loaded.issues);
      // A pack that fails lint still shows on Pick story, as Not ready (SCR-009), never playable.
      const notReady = notReadyStory(dir, name.name, issues);
      if (notReady) stories.push(notReady);
      continue;
    }
    if (loaded.kind === "base-content") {
      // No door, but its files are served: the board plays the base pack's horn (#825).
      assetIndexes.push(indexAssets(dir, loaded.pack.pack_id, loaded.pack.assets));
      continue;
    }
    if (loaded.kind === "metadata") {
      // Dracula (DEC-691): listed with its title and settings, never bound as a story.
      const pack = loaded.pack;
      const file = pack.cover ? basename(pack.cover) : "";
      const cover =
        file && loaded.assets.byBasename.has(file) ? coverUrl(pack.pack_id, file) : null;
      assetIndexes.push(loaded.assets);
      stories.push({
        card: {
          id: pack.pack_id,
          title: pack.title,
          tagline: pack.tagline ?? null,
          playable: false,
          players: null,
          cover,
        },
        settings: pack.settings.map((setting) => ({
          id: setting.id,
          label: setting.label,
          options: setting.options.map((option) => ({ id: option.id, label: option.label })),
          default: setting.default,
        })),
        setup: [],
        heroes: [],
      });
      continue;
    }
    const story = loaded.pack;
    // The Pick Story cover is the pack's `cover:` file, as for a metadata pack (#650 item 5).
    const cover = story.cover && resolveCover(dir, story.cover) ? story.cover : undefined;
    const assetIndex = indexAssets(dir, story.pack_id, story.assets, cover);
    assetIndexes.push(assetIndex);
    // The pick pool is every base hero. Party size decides how many sit; start assignments
    // only place the ones who do.
    const tuningHeroes = loaded.base.tuning?.heroes;
    const heroes = loaded.base.heroes.map((hero) => {
      // The tuning key for the magic user is `magic_user`; a role with no row leaves fight and
      // hit points unset, which the board reads as unavailable.
      const row = tuningHeroes?.[hero.role.replace("-", "_") as keyof typeof tuningHeroes];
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
    const packSteps = story.setup.map((step) => ({ id: step.id, label: step.label }));
    const shellStory: ShellStory = {
      card: {
        id: story.pack_id,
        title: story.title,
        tagline: story.tagline ?? null,
        playable: story.playable ?? true,
        players: story.players,
        cover: cover ? coverUrl(story.pack_id, basename(cover)) : null,
      },
      settings: (story.settings ?? []).map((setting) => ({
        id: setting.id,
        label: setting.label,
        options: setting.options.map((option) => ({ id: option.id, label: option.label })),
        default: setting.default,
      })),
      setup: mergeSetupSteps(packSteps),
      heroes,
      play: storyPlayData(story, loaded.base, assetIndex, issues),
    };
    stories.push(shellStory);
    // The demo entry's line rows and packed files (A1-8b-2, D49). Ids only.
    attachPackMedia(shellStory, {
      packId: story.pack_id,
      lines: new Map(
        story.assets.flatMap((row) =>
          row.type === "line" && row.speaker !== undefined && row.text !== undefined
            ? [[row.id, { speaker: row.speaker, text: row.text }] as const]
            : [],
        ),
      ),
      indexed: assetIndex.indexed,
    });

    if (story.playable && !defaultPlay) {
      defaultPlay = playContentFor(
        root,
        {
          base_pack: story.base_pack,
          day: story.day,
          start: {
            mode: story.start.mode,
            assignments: story.start.assignments.map((row) => ({
              hero: row.hero,
              kingdom: row.kingdom,
            })),
          },
        },
        issues,
      );
    }
  }

  stories.sort((a, b) => a.card.id.localeCompare(b.card.id));
  return { stories, defaultPlay, issues, assetIndexes };
};
