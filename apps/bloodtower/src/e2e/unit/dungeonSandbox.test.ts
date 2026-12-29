// #1425: the dungeon sandbox compiles under pack-core's release lint, holds all six dungeon types
// and hands story state from earlier dungeons to later ones. The play itself is in
// `tests/dungeon-sandbox.spec.ts`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// By path: this package takes no dependency on pack-core for one test.
import {
  dungeonFlagReads,
  dungeonFlagWrites,
  dungeonItemRefs,
} from "../../../../../packages/pack-core/src/dungeon.ts";
import { questsFromPack } from "../../engine/loops/quest/store.ts";
import { scanPacks } from "../../server/pack/runtime.ts";
import {
  SANDBOX_FLAGS,
  SANDBOX_ITEMS,
  SANDBOX_QUESTS,
  SANDBOX_STORY_NAME,
  sandboxPacks,
} from "../tests/support/sandbox.ts";

describe("the dungeon sandbox pack", () => {
  let packs: Awaited<ReturnType<typeof sandboxPacks>>;
  let story: NonNullable<ReturnType<typeof scanPacks>["packs"][number]>["manifest"];

  beforeAll(async () => {
    // A release compile throws on any lint error.
    packs = await sandboxPacks();
    const scan = scanPacks(packs.packsDir);
    expect(scan.issues).toEqual([]);
    const test = scan.packs.find((pack) => pack.id === "test");
    if (!test) throw new Error("The sandbox compiled no story.");
    story = test.manifest;
  }, 60_000);
  afterAll(() => packs?.remove());

  const quests = () => story.chapters?.flatMap((chapter) => chapter.quests) ?? [];

  it("plays each of the six dungeon types once, as its own dungeon", () => {
    expect(story.name).toBe(SANDBOX_STORY_NAME);
    const { dungeonDefs, defs } = questsFromPack(story as Parameters<typeof questsFromPack>[0]);
    expect(dungeonDefs.map(({ id, type, item }) => ({ id, type, item }))).toEqual(
      SANDBOX_QUESTS.map(({ id, type }) => ({ id, type, item: SANDBOX_ITEMS[id].id })),
    );
    expect(new Set(dungeonDefs.map((def) => def.type)).size).toBe(6);
    expect(defs).toEqual([]);
  });

  it("reads in each later dungeon only what an earlier one leaves", () => {
    const written = new Set<string>();
    const carried = new Set<string>();
    const read: string[] = [];
    for (const quest of quests()) {
      if (!quest.dungeon) throw new Error(`${quest.id} has no dungeon block.`);
      for (const flag of dungeonFlagReads(quest.dungeon)) {
        expect(written, `${quest.id} reads ${flag}`).toContain(flag);
        read.push(flag);
      }
      for (const { item } of dungeonItemRefs(quest.dungeon)) {
        expect(carried, `${quest.id} takes ${item}`).toContain(item);
      }
      for (const flag of dungeonFlagWrites(quest.dungeon)) written.add(flag);
      carried.add(SANDBOX_ITEMS[quest.id as keyof typeof SANDBOX_ITEMS].id);
    }
    expect(read.sort()).toEqual(Object.values(SANDBOX_FLAGS).sort());
  });
});
