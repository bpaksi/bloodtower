// What ArtDesign says about a pack and its copy on GitHub (#1358). Shared by the server and the page.

/** One thing in a pack that is not on GitHub's `main` yet. */
export type Change = {
  /** `assets:<id>`, `characters:<id>`, `beats:<id>`, `overrides.assets:<id>`, `setting:<name>` or `file:<path>`. */
  key: string;
  what: "new" | "changed" | "removed";
  /** Now final, or media with no status, which the game takes for final (DEC-384). */
  mark?: "final" | "unmarked" | undefined;
  /** It had no status before either, and still has none. */
  stillUnmarked?: true | undefined;
};

/** One side of a question: what the piece is there. */
export type Version = {
  /** Over the entry and its files, so a choice counts only for what was seen. */
  id: string;
  /** Null when this side has removed it. */
  value: unknown;
  /** The commit its files are read from. */
  commit: string;
  files: string[];
};

/** A piece that changed differently here and on GitHub. */
export type Question = { key: string; pieces: string[]; mine: Version; theirs: Version };

export type Choice = { keep: "mine" | "theirs"; mine: string; theirs: string };
export type Choices = Record<string, Choice>;

/** What went wrong, in words for the author, and git's own words for the details. */
export type Trouble = {
  code: string;
  message: string;
  details?: string | undefined;
  /** Files only the author can decide about: a copy can be kept beside the packs. */
  files?: string[] | undefined;
};

export type SyncState = {
  pack: string;
  changes: Change[];
  /** Files that are not part of a pack. They stay here. */
  leftOut: string[];
  /** Stands for exactly these changes. Publish takes nothing else. */
  seen: string | null;
  /** Newer changes on GitHub that wait, because there is unpublished work here. */
  waiting: number;
  /** The folder was brought up to date just now. */
  moved: boolean;
  /** Pieces that came from GitHub with no status: the game takes them for final. */
  unmarked: string[];
  trouble: Trouble | null;
  /** How many changes of a story's base are not published. */
  baseChanges: number;
};

export type PublishResult = {
  outcome: "published" | "nothing" | "questions" | "changed";
  questions: Question[];
  state: SyncState;
};

export type CheckRun = {
  state: "waiting" | "running" | "passed" | "failed" | "unknown";
  /** Where to read it, when the pack is on GitHub. */
  url: string | null;
  /** Why it is unknown. */
  why?: string | undefined;
};
