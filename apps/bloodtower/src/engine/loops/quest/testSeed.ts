import type { PlayState } from "../chapter/playState.ts";
import type { PlainScene } from "../scene/scene.ts";
import { AMBUSH, CURSE, HERALD, ROAD } from "./fixtures.ts";
import { ensureQuests, type TombDef } from "./store.ts";

/**
 * TEST ONLY (F1/02, EV-09). The marker `~test-quest:<space>=<quest>` loads one of the quest
 * fixtures as a def and opens it at that space, so an end-to-end test can reach a Quest row before
 * quests load from the pack in a real game. A seed with no marker changes nothing.
 *
 * It is not in `TEST_SEED_MARKERS` (`loops/chapter/playState.ts`, a D1 path), so a seed that
 * carries only this marker is not a test seed; the e2e seeds also carry `~test-at:`.
 */
export const TEST_QUEST = "~test-quest:";

const FIXTURE_SCENES: Record<string, PlainScene> = {
  herald: HERALD,
  ambush: AMBUSH,
  curse: CURSE,
  road: ROAD,
};

/** TEST ONLY (C4/12): a Tomb that is not The Barrow, so the board shows the plain Tomb lines. */
const FIXTURE_TOMBS: Record<string, TombDef> = {
  crypt: { id: "crypt", chapter: 1, item: "signet" },
};

const MARKER = /~test-quest:([\w-]*)=([\w-]*)/g;

/** TEST ONLY (C4/12 EV-04): every room of every built Tomb is on the map. */
export const TEST_TOMB_REVEAL = "~test-tomb-reveal";

/**
 * TEST ONLY (C4/10 EV-27). `~test-quest-item:<hero>=<item>` puts a quest item in a hero's hand, so
 * an end-to-end test can spend it without playing the quest that gives it.
 */
export const TEST_QUEST_ITEM = "~test-quest-item:";
const ITEM_MARKER = /~test-quest-item:([\w-]+)=([\w-]+)/g;

export const applyQuestTestSeed = (play: PlayState, seed: string): void => {
  for (const [, heroId, item] of seed.matchAll(ITEM_MARKER)) {
    if (!heroId || !item || !play.groups.some((group) => group.heroIds.includes(heroId))) {
      throw new Error(`The test quest item seed names "${heroId}", which is not a hero at play.`);
    }
    const store = ensureQuests(play);
    store.items[heroId] = [...(store.items[heroId] ?? []), item];
  }
  if (seed.includes(TEST_TOMB_REVEAL)) {
    for (const record of Object.values(ensureQuests(play).tombs ?? {})) {
      record.found = record.layout.rooms.map((room) => room.id);
    }
  }
  for (const [, space, quest] of seed.matchAll(MARKER)) {
    if (!space || !play.content.board.spaceById.has(space)) {
      throw new Error(`The test quest seed names "${space}", which is not a space.`);
    }
    const store = ensureQuests(play);
    const fixtureTomb = quest ? FIXTURE_TOMBS[quest] : undefined;
    if (fixtureTomb && !store.tombDefs?.some((def) => def.id === fixtureTomb.id)) {
      store.tombDefs = [...(store.tombDefs ?? []), fixtureTomb];
    }
    if (quest && store.tombDefs?.some((def) => def.id === quest)) {
      store.bySpace[space] = quest;
      continue;
    }
    // F1/03: a store that holds the pack's defs opens a pack quest and loads no fixture defs.
    if (store.defs.length > 0) {
      // C3/14: a fixture the pack does not carry (the corruption cost) is added beside the pack's quests.
      const fixture = quest ? FIXTURE_SCENES[quest] : undefined;
      if (quest && fixture && !store.defs.some((def) => def.id === quest)) {
        store.defs = [...store.defs, { id: quest, chapter: 1, scene: fixture }];
      }
      if (!quest || !store.defs.some((def) => def.id === quest)) {
        throw new Error(
          `The test quest seed names "${quest}", which is not a quest in the pack (${store.defs.map((def) => def.id).join(", ")}).`,
        );
      }
      store.bySpace[space] = quest;
      continue;
    }
    const scene = quest ? FIXTURE_SCENES[quest] : undefined;
    if (!quest || !scene) {
      throw new Error(
        `The test quest seed names "${quest}", which is not a quest fixture (${Object.keys(FIXTURE_SCENES).join(", ")}).`,
      );
    }
    store.defs = [
      ...store.defs.filter((def) => def.id !== quest),
      { id: quest, chapter: 1, scene },
    ];
    store.bySpace[space] = quest;
  }
};
