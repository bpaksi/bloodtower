// The Engine Beat Registry: every moment the engine can ask the presentation layer to dress.
// Pure data and lookups, so the engine, the stage player and the web app can all import it.

export const BEAT_CHANNELS = ["backdrop", "ambient", "music", "stage", "ipad"] as const;
export type BeatChannel = (typeof BEAT_CHANNELS)[number];

/** `venue` is dropped until a story needs sub-locations. */
export const BEAT_SCOPE_DIMENSIONS = [
  "space",
  "building_type",
  "kingdom",
  "terrain",
  "quest",
  "quest_type",
  "character",
  "boss",
  "mood",
  "phase",
  "chapter",
  "first_visit",
] as const;
export type BeatScopeDimension = (typeof BEAT_SCOPE_DIMENSIONS)[number];

export type BeatPacing = "blocking" | "non-blocking";

export type BeatTemplate = {
  readonly id: string;
  /** The part of the id before the first dot. */
  readonly category: string;
  /** Plain-English authoring context: when the engine fires this beat. */
  readonly when: string;
  readonly pacing: BeatPacing;
  readonly channels: readonly BeatChannel[];
  /** Asset kinds an author is expected to bind (see `AtomicKind`). */
  readonly expectedKinds: readonly string[];
  /** What the base pack plays when nothing more specific is bound. */
  readonly baseDefault: string;
  readonly scopes: readonly BeatScopeDimension[];
  /** The game shows it before any story is on, so only the base pack binds it (BG-1). */
  readonly baseOnly?: true;
};

type Spec = Omit<BeatTemplate, "id" | "category">;

const GEO: readonly BeatScopeDimension[] = ["space", "building_type", "kingdom", "terrain"];
const QUEST: readonly BeatScopeDimension[] = ["quest", "quest_type", "kingdom", "terrain"];
const STATE: readonly BeatScopeDimension[] = ["chapter", "first_visit"];

/** A background of the game's own pages: pictures and effects, no sound, no Tower. */
const background = (when: string, baseDefault: string): Spec => ({
  when,
  pacing: "non-blocking",
  channels: ["backdrop"],
  expectedKinds: ["image"],
  baseDefault,
  scopes: [],
  baseOnly: true,
});

const SPECS: Record<string, Spec> = {
  "space.arrive": {
    when: "A party token lands on a board space and its turn there begins.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "ipad"],
    expectedKinds: ["image", "ambient"],
    baseDefault: "Neutral terrain backdrop with the kingdom ambient bed.",
    scopes: [...GEO, ...STATE, "mood"],
  },
  "building.enter": {
    when: "A hero walks into a building (inn, market, temple) on the current space.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "ambient", "music"],
    baseDefault: "Generic interior backdrop for the building type.",
    scopes: [...GEO, ...STATE],
  },
  "building.leave": {
    when: "A hero steps back outside after visiting a building.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient"],
    expectedKinds: ["image", "ambient"],
    baseDefault: "Return to the space backdrop.",
    scopes: [...GEO, "chapter"],
  },
  "day.dawn": {
    when: "The tower's day counter rolls over and a new day starts.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "music", "ipad"],
    expectedKinds: ["image", "ambient", "sfx"],
    baseDefault: "Soft sunrise wash and a short bird bed.",
    scopes: ["kingdom", "terrain", "chapter"],
  },
  "dungeon.enter": {
    when: "The party crosses the threshold into a dungeon.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "ambient", "music", "voice"],
    baseDefault: "Dark stone entrance with a low drone.",
    scopes: [...GEO, ...STATE],
  },
  "dungeon.corridor": {
    when: "The party advances along a dungeon corridor between rooms.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient"],
    expectedKinds: ["image", "ambient"],
    baseDefault: "Torch-lit corridor loop.",
    scopes: ["space", "kingdom", "terrain", "quest", "quest_type", "chapter", "mood"],
  },
  "dungeon.listen.quiet": {
    when: "A hero listens at a door and hears nothing.",
    pacing: "non-blocking",
    channels: ["ambient", "stage"],
    expectedKinds: ["sfx", "caption"],
    baseDefault: "Silence with a distant drip.",
    scopes: ["space", "kingdom", "terrain", "quest", "quest_type", "character"],
  },
  "dungeon.listen.trap": {
    when: "A hero listens at a door and hears signs of a trap beyond it.",
    pacing: "non-blocking",
    channels: ["ambient", "stage"],
    expectedKinds: ["sfx", "caption"],
    baseDefault: "A taut latch click and loose grit.",
    scopes: ["space", "kingdom", "terrain", "quest", "quest_type", "character"],
  },
  "dungeon.listen.danger": {
    when: "A hero listens at a door and hears enemies beyond it.",
    pacing: "non-blocking",
    channels: ["ambient", "stage"],
    expectedKinds: ["sfx", "caption"],
    baseDefault: "Muffled growls and scraping.",
    scopes: ["space", "kingdom", "terrain", "quest", "quest_type", "character"],
  },
  "dungeon.trap": {
    when: "The party enters a dungeon trap room and triggers its hazard.",
    pacing: "blocking",
    channels: ["backdrop", "stage", "ipad"],
    expectedKinds: ["image", "sfx", "tower_cue"],
    baseDefault: "Sudden pit collapse or falling stones with a sharp sting.",
    scopes: [...QUEST, "mood", "phase", "chapter"],
  },
  "dungeon.threshold": {
    when: "The party reaches the barred door before a dungeon guardian.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "ambient", "sfx", "voice"],
    baseDefault: "Barred crypt doorway with a low brooding chord.",
    scopes: [...QUEST, ...STATE],
  },
  "dungeon.signet": {
    when: "The dungeon guardian falls and the party claims its relic.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "sfx"],
    baseDefault: "Dark crypt chamber lit around the guardian's relic.",
    scopes: [...QUEST, ...STATE],
  },
  "dungeon.exit": {
    when: "The party finds the open doorway leading out of the dungeon.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "stage"],
    expectedKinds: ["image", "ambient", "sfx"],
    baseDefault: "Daylight spilling into the exit doorway.",
    scopes: [...QUEST, ...STATE],
  },
  "tower.door": {
    when: "The party stands before the next closed door on a Tower assault level.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "music"],
    expectedKinds: ["image", "ambient", "music"],
    baseDefault: "Iron-bound Tower door with the level's atmosphere bed.",
    scopes: ["phase", "mood", "chapter", "first_visit"],
  },
  "tower.trap": {
    when: "A Tower assault room springs a trap against the party.",
    pacing: "blocking",
    channels: ["backdrop", "stage", "ipad"],
    expectedKinds: ["image", "sfx", "tower_cue"],
    baseDefault: "Grinding iron trap impact with an angry Tower flash.",
    scopes: ["phase", "mood", "chapter"],
  },
  "tower.shrine": {
    when: "The party opens a quiet shrine room inside the Tower.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "ambient", "music", "sfx"],
    baseDefault: "Candlelit sanctuary offering a moment of respite.",
    scopes: ["phase", "mood", "chapter", "first_visit"],
  },
  "tower.stairs": {
    when: "The stair guard falls and the stairs to the next Tower level open.",
    pacing: "non-blocking",
    channels: ["backdrop", "ambient", "stage"],
    expectedKinds: ["image", "ambient", "sfx"],
    baseDefault: "Stone stairway ascending through shifting iron chains.",
    scopes: ["phase", "mood", "chapter"],
  },
  "tower.warden.arrive": {
    when: "The party opens the summit chamber and faces The Warden before battle.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice", "tower_cue"],
    baseDefault: "Storm-swept summit with broken chains and The Warden waiting.",
    scopes: ["boss", "phase", "chapter", "first_visit"],
  },
  "battle.start": {
    when: "A battle begins and the board hands over to the fight screen.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "sfx"],
    baseDefault: "Battle backdrop and combat theme sting.",
    scopes: [...QUEST, "boss", "chapter"],
  },
  "battle.hit": {
    when: "A hero or foe lands a hit during battle.",
    pacing: "non-blocking",
    channels: ["stage", "ipad"],
    expectedKinds: ["sfx", "tower_cue"],
    baseDefault: "Impact sting and a red tower flash.",
    scopes: ["boss", "character", "phase"],
  },
  "battle.victory": {
    when: "The party wins a battle.",
    pacing: "blocking",
    channels: ["music", "stage", "ipad"],
    expectedKinds: ["music", "voice", "sfx"],
    baseDefault: "Short victory fanfare.",
    scopes: [...QUEST, "boss", "chapter"],
  },
  "battle.defeat": {
    when: "The party is beaten in a battle.",
    pacing: "blocking",
    channels: ["music", "stage", "ipad"],
    expectedKinds: ["music", "voice", "sfx"],
    baseDefault: "Low somber sting.",
    scopes: [...QUEST, "boss", "chapter"],
  },
  "boss.reveal": {
    when: "A boss first appears, before its fight begins.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice", "tower_cue"],
    baseDefault: "Dark silhouette with a heavy drone.",
    scopes: ["boss", "kingdom", "terrain", "chapter", "first_visit"],
  },
  "boss.phase_change": {
    when: "A boss crosses a health threshold and changes phase.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice", "tower_cue"],
    baseDefault: "Roar and tower shake.",
    scopes: ["boss", "phase", "chapter"],
  },
  "boss.defeat": {
    when: "A boss is defeated.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice", "tower_cue"],
    baseDefault: "Collapse sting and a long exhale.",
    scopes: ["boss", "kingdom", "terrain", "chapter"],
  },
  "chapter.start": {
    when: "A story chapter begins.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice"],
    baseDefault: "Chapter title card with a rising motif.",
    scopes: ["chapter", "kingdom", "terrain"],
  },
  "chapter.end": {
    when: "A story chapter's goals are met and it closes.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice"],
    baseDefault: "Closing card with a resolving motif.",
    scopes: ["chapter", "kingdom", "terrain"],
  },
  "seal.break": {
    when: "The party breaks one of the tower's seals.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage", "ipad"],
    expectedKinds: ["image", "sfx", "tower_cue", "music"],
    baseDefault: "Crack of light and a deep boom.",
    scopes: ["chapter", "kingdom", "terrain", "boss"],
  },
  "finale.approach": {
    when: "The party starts the final approach to the tower's heart.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "ambient", "music"],
    baseDefault: "Storm backdrop and a building theme.",
    scopes: ["chapter", "kingdom", "terrain"],
  },
  "finale.choice": {
    when: "The players are asked to choose how the story ends.",
    pacing: "blocking",
    channels: ["music", "stage", "ipad"],
    expectedKinds: ["music", "voice", "caption"],
    baseDefault: "Held chord while the vote is open.",
    scopes: ["chapter", "character"],
  },
  "finale.ending": {
    when: "The chosen ending plays out and the game closes.",
    pacing: "blocking",
    channels: ["backdrop", "music", "stage", "ipad"],
    expectedKinds: ["image", "music", "voice"],
    baseDefault: "Ending card with a closing theme.",
    scopes: ["chapter", "character"],
  },
  "shell.landing": background(
    "The landing page is open, before a story is chosen.",
    "The title painting with its window, mist and bats.",
  ),
  "shell.waiting": background(
    "The TV shows its startup screens and the Tower is not connected.",
    "The title painting with its lights low.",
  ),
  "shell.connected": background(
    "The Tower connects while the TV shows its startup screens. It ends with a Go to the idle beat.",
    "The lights flare once and settle.",
  ),
  "shell.idle": background(
    "The TV shows its startup screens and the Tower is connected.",
    "The title painting with its window, mist and bats.",
  ),
  "shell.intro": {
    when: "The player presses Play intro on the landing page, before a story is chosen.",
    pacing: "blocking",
    channels: ["backdrop", "ambient", "music", "stage"],
    expectedKinds: ["image", "music", "voice", "sfx", "caption"],
    baseDefault: "The full-screen info movie beat, ending by returning to the landing page.",
    scopes: [],
    baseOnly: true,
  },
  "shell.play": {
    when: "A story is active and the TV shows the play board behind the bronze frame.",
    pacing: "non-blocking",
    channels: ["backdrop"],
    expectedKinds: ["image"],
    baseDefault: "Neutral play-board backdrop behind the bronze frame.",
    scopes: [],
  },
};

const BEATS: readonly BeatTemplate[] = Object.entries(SPECS).map(([id, spec]) => ({
  id,
  category: id.slice(0, id.indexOf(".")),
  ...spec,
}));

const BY_ID: ReadonlyMap<string, BeatTemplate> = new Map(BEATS.map((b) => [b.id, b]));

/** Every beat template, in registry order. */
export function listBeats(): readonly BeatTemplate[] {
  return BEATS;
}

/** The beat with this id, or `undefined`. Prototype keys like `constructor` never match. */
export function getBeat(id: string): BeatTemplate | undefined {
  return BY_ID.get(id);
}

export function isBeatId(id: string): boolean {
  return BY_ID.has(id);
}

export function beatsByCategory(category: string): readonly BeatTemplate[] {
  return BEATS.filter((b) => b.category === category);
}

export function beatsForChannel(channel: BeatChannel): readonly BeatTemplate[] {
  return BEATS.filter((b) => b.channels.includes(channel));
}
