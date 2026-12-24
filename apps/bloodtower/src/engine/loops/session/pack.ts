import type { SetupManifest } from "@dark-tower/pack-core";
import type { StoryPlayData } from "./storyPlay.ts";

/** Story metadata the shell loops use. No I/O; tests pass fixtures. */
export type SetupStep = {
  id: string;
  label: string;
  illustration?: string;
};

export type StorySetting = {
  id: string;
  label: string;
  options: { id: string; label: string }[];
  default: string;
};

export type ShellStoryCard = {
  id: string;
  title: string;
  tagline: string | null;
  playable: boolean;
  /** Null on a metadata-only door: the board must not invent a player count. */
  players: { min: number; max: number } | null;
  /** Served cover URL, or null when the file is not on disk. */
  cover?: string | null;
};

/** What the Pick board's hero card shows. Each field is absent when the pack does not give it. */
export type HeroCardData = {
  role?: string;
  ability?: string;
  fight?: number;
  hitPoints?: number;
};

export type ShellStory = {
  card: ShellStoryCard;
  settings: StorySetting[];
  setup: SetupStep[];
  /** What this game sets out (DEC-1010). With it `setup` is the one list the engine words from it. */
  setupManifest?: SetupManifest;
  heroes: { id: string; name: string; card?: HeroCardData }[];
  /** The pack's quests and chapter plan for a real game (F1/03). Absent: the story plays bare. */
  play?: StoryPlayData;
};

/** DEC-110: every game runs seals and skulls so the tower can drop skulls later (DEC-222). */
export const ENGINE_SETUP_STEPS: readonly SetupStep[] = [
  {
    id: "seals-and-skulls",
    label: "Fit all 12 seals in the Tower. Keep the skulls beside it.",
  },
];

export const mergeSetupSteps = (packSteps: readonly SetupStep[]): SetupStep[] => [
  ...ENGINE_SETUP_STEPS,
  ...packSteps,
];

export const TEST_STORY: ShellStory = {
  card: {
    id: "test",
    title: "Proving Grounds",
    tagline: "AREA-077 day slice",
    playable: true,
    players: { min: 1, max: 4 },
  },
  settings: [
    {
      id: "party-size",
      label: "Party size",
      options: [
        { id: "n-1", label: "1" },
        { id: "n-2", label: "2" },
        { id: "n-3", label: "3" },
        { id: "n-4", label: "4" },
      ],
      default: "n-4",
    },
  ],
  setup: [
    ...ENGINE_SETUP_STEPS,
    { id: "place-heroes", label: "Stand each hero on their start building." },
  ],
  heroes: [
    { id: "hero-a", name: "Hero A" },
    { id: "hero-b", name: "Hero B" },
    { id: "hero-c", name: "Hero C" },
    { id: "hero-d", name: "Hero D" },
    { id: "hero-e", name: "Hero E" },
    { id: "hero-f", name: "Hero F" },
  ],
};
