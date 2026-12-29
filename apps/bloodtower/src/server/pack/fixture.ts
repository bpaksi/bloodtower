import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type CompileIssue, compilePack } from "@dark-tower/pack-core/compiler";

/*
 * The synthetic pack-v3 fixture (`packs/fixture`, #952): a base pack and a playable story over it
 * (The Ruined Keep's chapters, quests and scenes, with tiny media), plus Beat Registry bindings,
 * characters with moods, 0/1/N pools, chains, composites and beds. Tests and e2e compile it into a
 * temp runtime folder, the way Artdesign compiles a real pack into `~/BloodTower/packs/`.
 */

const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");
export const FIXTURE_SOURCE_DIR = join(REPO_ROOT, "packs", "fixture");
/** Source folders by pack id, base first: the order they compile in. */
export const FIXTURE_PACKS = [
  { folder: "base", id: "base" },
  { folder: "story", id: "test", extends: "base" },
  // A story that is listed but not ready to play (no players, day, start or chapters): Pick
  // story's "Not playable yet" door.
  { folder: "unready", id: "dracula", extends: "base" },
] as const;

/** Where this checkout's compiled fixture goes for its unit tests (one folder per checkout). */
export const FIXTURE_PACKS_DIR = join(
  tmpdir(),
  `bloodtower-fixture-packs-${createHash("sha1").update(REPO_ROOT).digest("hex").slice(0, 10)}`,
);

export class FixtureCompileError extends Error {
  readonly issues: CompileIssue[];
  constructor(issues: CompileIssue[]) {
    super(
      `The pack fixture did not compile:\n${issues
        .map((item) => `${item.rule} ${item.pack} ${item.path}: ${item.message}`)
        .join("\n")}`,
    );
    this.issues = issues;
  }
}

/**
 * Compiles the fixture sources in `sourceDir` (default `packs/fixture`) into `outDir`, base first,
 * in `release` mode, so a draft or a missing file fails here as it would for a real release.
 * Throws a `FixtureCompileError` naming every error; returns the warnings.
 */
export const compileFixturePacks = async (
  outDir: string,
  sourceDir: string = FIXTURE_SOURCE_DIR,
): Promise<CompileIssue[]> => {
  const warnings: CompileIssue[] = [];
  for (const pack of FIXTURE_PACKS) {
    const result = await compilePack({
      sourceDir: join(sourceDir, pack.folder),
      baseDir: "extends" in pack ? join(sourceDir, "base") : undefined,
      outDir,
      mode: "release",
    });
    if (!result.ok) throw new FixtureCompileError(result.errors);
    warnings.push(...result.warnings);
  }
  return warnings;
};

/** A source pack's `pack.json`, parsed, for a test to edit. */
export type SourceJson = Record<string, unknown>;

/**
 * A temp copy of the fixture sources with `edit` applied to each pack's `pack.json` (by pack id),
 * compiled into a fresh runtime folder. Returns that folder and a `remove` for both. For tests
 * that need a changed pack (a tuning switch, an unvoiced line).
 */
export const compileEditedFixture = async (
  edit: (packs: { base: SourceJson; test: SourceJson }) => void,
): Promise<{ packsDir: string; remove: () => void }> => {
  const work = mkdtempSync(join(tmpdir(), "bloodtower-fixture-src-"));
  const sources = join(work, "src");
  const packsDir = join(work, "packs");
  cpSync(FIXTURE_SOURCE_DIR, sources, { recursive: true });
  const read = (folder: string) =>
    JSON.parse(readFileSync(join(sources, folder, "pack.json"), "utf8")) as SourceJson;
  const packs = { base: read("base"), test: read("story") };
  edit(packs);
  writeFileSync(join(sources, "base", "pack.json"), JSON.stringify(packs.base));
  writeFileSync(join(sources, "story", "pack.json"), JSON.stringify(packs.test));
  const remove = () => rmSync(work, { recursive: true, force: true });
  try {
    await compileFixturePacks(packsDir, sources);
  } catch (error) {
    remove();
    throw error;
  }
  return { packsDir, remove };
};

/**
 * Turns story lines into lines with no clip yet: each voice asset becomes a caption with its
 * caption's text, and its `.say` composite and every chain step that plays it are dropped. Their
 * beats then run on the host's 4 s timer (#463), as with the audio off. Throws for a line the
 * story does not voice.
 */
export const unvoiceStoryLines = (story: SourceJson, lineIds: readonly string[]): void => {
  const assets = story.assets as Record<string, Record<string, unknown>>;
  for (const id of lineIds) {
    const voice = Object.hasOwn(assets, id) ? assets[id] : undefined;
    const caption = Object.hasOwn(assets, `${id}.caption`) ? assets[`${id}.caption`] : undefined;
    if (voice?.kind !== "voice" || typeof caption?.text !== "string") {
      throw new Error(`The fixture story voices no line ${id}.`);
    }
    assets[id] = { type: "atomic", kind: "caption", text: caption.text };
    delete assets[`${id}.say`];
  }
  const gone = (ref: unknown) => typeof ref === "string" && !Object.hasOwn(assets, ref);
  for (const asset of Object.values(assets)) {
    if (asset.type === "chain") {
      asset.steps = (asset.steps as { ref: string }[]).filter((step) => !gone(step.ref));
    }
  }
  for (const [id, asset] of Object.entries(assets)) {
    if (asset.type === "chain" && (asset.steps as unknown[]).length === 0) delete assets[id];
  }
  // A seal's `voice` must be a voice line: a seal whose line lost its clip has none.
  for (const seal of (story.seals ?? []) as { voice?: string }[]) {
    if (seal.voice && lineIds.includes(seal.voice)) delete seal.voice;
  }
};

/** The captions `routeStory` gives its two Tombs, as The Ruined Keep words them. */
export const ROUTED_WORDS = {
  "barrow.title.caption": "The Keep Below",
  "barrow.descent.caption":
    "The keep's gate hangs open. Steps go down under it, and the air that comes up is cold.",
  "barrow.threshold.caption":
    "A sealed door, with the shield's missing crest on it. Behind it, something stands up.",
  "barrow.exit.caption": "The way out is open. Behind you, the dead lie where they fell.",
  "barrow.signet.caption":
    "From a skeletal hand you take the Warden's Signet, its tower-on-a-shield crest whole and cold.",
  "grain-cache.title.caption": "The Sunken Grain Cache",
  "grain-cache.descent.caption":
    "Under Utar's Barrows a stair drops into a cold cellar. Sealed sacks wait in the dark.",
  "grain-cache.threshold.caption":
    "A living quartermaster stands among the sacks. His shield shows no whole crest.",
  "grain-cache.exit.caption":
    "You climb out with the cart road open behind you. Egan's End can take the grain home.",
} as const;

/**
 * Turns the fixture story, which has the older Ruined Keep's six quests and names no route, into one
 * that names its own (DEC-1043): The Barrow under the Citadel of Inner Kinghills, The Sunken Grain
 * Cache at Utar's Barrows, and The Shrine in chapter 3, after The Barrow.
 */
export const routeStory = (story: SourceJson): void => {
  const assets = story.assets as Record<string, unknown>;
  for (const [id, text] of Object.entries(ROUTED_WORDS)) {
    assets[id] = { type: "atomic", kind: "caption", text };
  }
  type Quest = { id: string } & Record<string, unknown>;
  const chapters = story.chapters as Array<{ index: number; quests: Quest[] }>;
  const [, keep, tower] = chapters;
  const shrine = keep?.quests.find((quest) => quest.id === "shrine");
  if (!keep || !tower || !shrine) throw new Error("The fixture story has no Shrine to move.");
  const skin = (quest: string, fields: readonly string[]) =>
    Object.fromEntries(fields.map((field) => [field, `${quest}.${field}.caption`]));
  const words = ["title", "descent", "threshold", "exit"];
  keep.quests = [
    {
      id: "barrow",
      quest_type: "tomb",
      place: { space: "E-inner-kinghills", type: "citadel" },
      dungeon: {
        type: "tomb",
        length: "standard",
        skin: { ...skin("barrow", words), item: "barrow.signet.caption" },
      },
    },
    {
      id: "grain-cache",
      quest_type: "tomb",
      place: { space: "E-utars-barrows", type: "wild" },
      dungeon: { type: "tomb", length: "short", skin: skin("grain-cache", words) },
    },
  ];
  tower.quests = [shrine, ...tower.quests];
  (story.items as object[]).push({
    id: "quartermaster-lantern",
    label: "The Quartermaster's Lantern",
    from: { quest: "grain-cache" },
    boon: "listen-keeps-bold",
  });
  story.tower = { unlock: { quest_done: "lock" } };
  story.route = {
    required: ["herald", "ambush", "barrow", "lock"],
    detours: [
      { id: "grain-cache" },
      { id: "shrine", unlocks_after: "barrow" },
      { id: "last-stand", unlocks_after: "barrow" },
    ],
    unlock_quest: "lock",
    warden_roams_after: "barrow",
  };
};
