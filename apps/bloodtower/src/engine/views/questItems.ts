/**
 * Names of the story items quests hand over (pack `items`, Loremaster Copy, C3/14): what a game with
 * no pack names reads, which is a save from before it kept them (#1481).
 */
export const QUEST_ITEM_NAMES: Record<string, string> = {
  "tomas-map": "Tomas's Map",
  signet: "The Warden's Signet",
  "oath-blade": "The Warden's oath-blade",
  "quartermaster-lantern": "The Quartermaster's Lantern",
};

/** Item id to the name its pack gives it. */
export type ItemNames = Readonly<Record<string, string>>;

/** The pack's name for an item, else the table's; null when neither has one. */
export const knownItemName = (names: ItemNames | undefined, id: string): string | null => {
  const source = [names, QUEST_ITEM_NAMES].find((row) => row && Object.hasOwn(row, id));
  return source?.[id] ?? null;
};

/** An item with no name reads "unavailable", never the raw id (root CLAUDE.md). */
export const itemNameIn = (names: ItemNames | undefined, id: string): string =>
  knownItemName(names, id) ?? "unavailable";

/*
 * A page shows one game, and its scenes carry item ids (the art is keyed by them). The names come
 * with each view; `web/lib/session.ts` puts them here. The host never sets this: it names an item
 * from the game's own store.
 */
let pageNames: ItemNames | undefined;

export const showPackItemNames = (names: ItemNames | undefined): void => {
  pageNames = names;
};

/** For the web pages only. */
export const questItemName = (id: string): string => itemNameIn(pageNames, id);
