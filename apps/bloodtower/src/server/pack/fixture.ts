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

/** The captions `ladderStory` names, as The Ruined Keep words them (#1390). */
export const LADDER_WORDS = {
  "copy.objective.hear-tomas": "Hear Tomas at the well in Egan's End.",
  "copy.objective.muted-forest": "Clear the forest road at Muted Forest.",
  "copy.objective.barrow": "Enter Inner Kinghills and descend into The Keep Below.",
  "copy.objective.lock": "Unlock The Lock at Howling Desert.",
  "copy.objective.tower": "Climb the Dark Tower.",
  "copy.side.grain-cache": "The Sunken Grain Cache at Utar's Barrows.",
  "copy.side.shrine": "The Shrine at Greater Tombstones.",
  "copy.side.last-stand": "The Last Stand on the Grass Sea.",
  "copy.goal.before-barrow": "Bring Greyford's winter grain home before spring.",
  "copy.goal.after-barrow": "Stop the Warden and free Greyford's grain.",
  "copy.clue.herald":
    "The stolen carts held Greyford's winter grain. Raiders wait at Muted Forest.",
  "copy.clue.ambush": "Split wheel-ruts run to Inner Kinghills and to a stash at Utar's Barrows.",
  "copy.clue.grain-cache":
    "The tally ledger still bears an unbroken seal. Someone pays to hoard the grain.",
  "copy.clue.barrow":
    "The Warden, the keep's lost lord, serves the Tower. He holds the sealed grain in The Keep Below.",
  "copy.clue.shrine":
    "The old oath named a guardian. The shard still holds Greyford's dead asleep.",
  "copy.piece.herald-foe": "Put a Foe token on Muted Forest (North).",
  "copy.piece.chapter-1-dungeons":
    "Put a Dungeon token on Inner Kinghills (East) and one on Utar's Barrows (East).",
  "copy.piece.barrow-unlock":
    "Put quest markers on Greater Tombstones (East) and Howling Desert (South).",
  "copy.piece.barrow-foe": "Put a Foe token on the Grass Sea (West).",
  "copy.piece.remove-done": "Take the piece off {place}. That job is done.",
  "copy.piece.remove-expired": "Take the piece off {place}. The days ran out.",
  "copy.piece.remove-tower":
    "Take the piece off {place}. You entered the Tower, and that job is closed.",
  "copy.timer.days-left": "{days} days left.",
  "copy.timer.last-day": "Last day. Finish this job before nightfall.",
} as const;

/**
 * `routeStory`, and the objectives and Board pieces The Ruined Keep names on that route (DEC-1039,
 * DEC-1040): The Ambush waits for The Herald, and each chapter asks for its own pieces.
 */
export const ladderStory = (story: SourceJson): void => {
  routeStory(story);
  const assets = story.assets as Record<string, unknown>;
  for (const [id, text] of Object.entries(LADDER_WORDS)) {
    assets[id] = { type: "atomic", kind: "caption", text };
  }
  const lines = (kind: string, ids: Record<string, string>) =>
    Object.entries(ids).map(([quest, line]) => ({ quest, line: `copy.${kind}.${line}` }));
  const own = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, id]));
  story.objectives = {
    current: lines("objective", {
      herald: "hear-tomas",
      ambush: "muted-forest",
      barrow: "barrow",
      lock: "lock",
    }),
    tower: "copy.objective.tower",
    side: lines("side", own("grain-cache", "shrine", "last-stand")),
    goal: {
      before: "copy.goal.before-barrow",
      after: "copy.goal.after-barrow",
      changes_after: "barrow",
    },
    clues: lines("clue", own("herald", "ambush", "grain-cache", "barrow", "shrine")),
    timer: { days_left: "copy.timer.days-left", last_day: "copy.timer.last-day" },
  };
  story.pieces = {
    quests: [
      { quest: "herald", piece: "quest-marker" },
      { quest: "ambush", piece: "foe-token", opens_after: "herald" },
      { quest: "barrow", piece: "dungeon-token" },
      { quest: "grain-cache", piece: "dungeon-token" },
      { quest: "shrine", piece: "quest-marker" },
      { quest: "lock", piece: "quest-marker" },
      { quest: "last-stand", piece: "foe-token" },
    ],
    place: [
      { quest_done: "herald", lines: ["copy.piece.herald-foe"] },
      { chapter: 2, lines: ["copy.piece.chapter-1-dungeons"] },
      { chapter: 3, lines: ["copy.piece.barrow-unlock", "copy.piece.barrow-foe"] },
    ],
    remove: {
      done: "copy.piece.remove-done",
      expired: "copy.piece.remove-expired",
      tower: "copy.piece.remove-tower",
    },
  };
};

/** What a missed side job costs, as The Ruined Keep words it (#1390, #1386). */
export const PENALTY_WORDS = {
  "copy.penalty.grain-cache": "The cache is lost. Add 1 skull to Egan's End.",
  "copy.penalty.shrine":
    "Whatever lay under the shrine's altar is gone. Add 1 skull to Greater Tombstones.",
  "copy.penalty.last-stand":
    "The sworn guard reinforces the Tower. Drop 1 more skull into it with the night's skulls.",
} as const;

/** `ladderStory`, and the side jobs' days and what a miss costs, as The Ruined Keep has them. */
export const timedStory = (story: SourceJson): void => {
  ladderStory(story);
  const assets = story.assets as Record<string, unknown>;
  for (const [id, text] of Object.entries(PENALTY_WORDS)) {
    assets[id] = { type: "atomic", kind: "caption", text };
  }
  const timed = (id: string, days: number, skull: string) => ({
    days,
    miss: { line: `copy.penalty.${id}`, skull },
  });
  (story.route as Record<string, unknown>).detours = [
    { id: "grain-cache", ...timed("grain-cache", 3, "N-egans-end") },
    { id: "shrine", unlocks_after: "barrow", ...timed("shrine", 3, "E-greater-tombstones") },
    { id: "last-stand", unlocks_after: "barrow", ...timed("last-stand", 4, "tower") },
  ];
};
