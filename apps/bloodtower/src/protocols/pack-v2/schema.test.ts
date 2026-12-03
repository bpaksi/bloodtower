import { describe, expect, it } from "vitest";
import { baseContentPackSchema } from "./base.ts";
import { storyPackSchema } from "./story.ts";

describe("pack format v2 schema", () => {
  it("uses hero and quest names, not R1 legacy glossary fields", () => {
    const parsed = baseContentPackSchema.safeParse({
      format: 2,
      kind: "base-content",
      pack_id: "base",
      title: "Base",
      version: "0.1.0",
      engine_min: "0.1.0",
      heroes: [
        {
          id: "hero-a",
          name: "Hero A",
          role: "fighter",
          might: 5,
          stealth: 2,
          magic: 1,
          wits: 2,
          ability: "Duel",
          portrait: "portrait.hero-a",
        },
      ],
      building_types: [{ id: "citadel", name: "Citadel" }],
      quest_types: [{ id: "tomb", name: "Tomb" }],
      board: {
        kingdoms: [
          { id: "N", name: "Arisilon", label: "Arisilon (N)" },
          { id: "E", name: "Brynthia", label: "Brynthia (E)" },
          { id: "S", name: "Durnin", label: "Durnin (S)" },
          { id: "W", name: "Zenon", label: "Zenon (W)" },
        ],
        spaces: [
          {
            id: "N-radiant-mountains",
            name: "Radiant Mountains",
            kingdom: "N",
            terrain: "mountains",
            building: "citadel",
            adjacent: [],
          },
        ],
      },
    });
    expect(parsed.success).toBe(true);
    const story = storyPackSchema.safeParse({
      format: 2,
      kind: "story",
      pack_id: "test",
      title: "Test",
      version: "0.1.0",
      engine_min: "0.1.0",
      base_pack: "base",
      players: { min: 1, max: 4 },
      day: { move_roll: { dice: "2d4", floor: 2, modifiers: false } },
      start: {
        mode: "one-per-kingdom-citadel",
        assignments: [{ hero: "hero-a", kingdom: "N" }],
      },
      chapters: [
        {
          id: "proving-grounds",
          index: 1,
          kingdoms: ["N"],
          quests: [{ id: "sample-quest", quest_type: "tomb" }],
        },
      ],
    });
    expect(story.success).toBe(true);
  });

  it("passes a hero with no voice, and still takes one that has it (ruling 28, #645)", () => {
    const hero = {
      id: "hero-a",
      name: "Hero A",
      role: "fighter",
      might: 5,
      stealth: 2,
      magic: 1,
      wits: 2,
      ability: "Duel",
      portrait: "portrait.hero-a",
    };
    const pack = (heroes: Record<string, unknown>[]) => ({
      format: 2,
      kind: "base-content",
      pack_id: "base",
      title: "Base",
      version: "0.1.0",
      engine_min: "0.1.0",
      heroes,
      building_types: [{ id: "citadel", name: "Citadel" }],
      quest_types: [{ id: "tomb", name: "Tomb" }],
      board: {
        kingdoms: [
          { id: "N", name: "Arisilon", label: "Arisilon (N)" },
          { id: "E", name: "Brynthia", label: "Brynthia (E)" },
          { id: "S", name: "Durnin", label: "Durnin (S)" },
          { id: "W", name: "Zenon", label: "Zenon (W)" },
        ],
        spaces: [
          {
            id: "N-radiant-mountains",
            name: "Radiant Mountains",
            kingdom: "N",
            terrain: "mountains",
            adjacent: [],
          },
        ],
      },
    });
    const silent = baseContentPackSchema.safeParse(pack([hero]));
    expect(silent.success, silent.error?.message).toBe(true);
    expect(silent.data?.heroes[0]?.voice).toBeUndefined();
    const voiced = baseContentPackSchema.safeParse(pack([{ ...hero, voice: "vo.hero-a" }]));
    expect(voiced.success).toBe(true);
    expect(voiced.data?.heroes[0]?.voice).toBe("vo.hero-a");
    expect(baseContentPackSchema.safeParse(pack([{ ...hero, voice: "Not An Id" }])).success).toBe(
      false,
    );
  });

  it("lets a space point at a declared region and refuses an unknown one (DEC-242)", () => {
    const pack = (region: string) => ({
      format: 2,
      kind: "base-content",
      pack_id: "base",
      title: "Base",
      version: "0.1.0",
      engine_min: "0.1.0",
      heroes: [
        {
          id: "hero-a",
          name: "Hero A",
          role: "fighter",
          might: 5,
          stealth: 2,
          magic: 1,
          wits: 2,
          ability: "Duel",
          portrait: "portrait.hero-a",
        },
      ],
      building_types: [{ id: "citadel", name: "Citadel" }],
      quest_types: [{ id: "tomb", name: "Tomb" }],
      board: {
        kingdoms: [
          { id: "N", name: "Arisilon", label: "Arisilon (N)" },
          { id: "E", name: "Brynthia", label: "Brynthia (E)" },
          { id: "S", name: "Durnin", label: "Durnin (S)" },
          { id: "W", name: "Zenon", label: "Zenon (W)" },
        ],
        region_labels: [{ id: "REG-03", name: "Long Water" }],
        spaces: [{ id: "N-dayside", name: "Dayside", kingdom: "N", terrain: "lake", region }],
      },
    });
    expect(baseContentPackSchema.safeParse(pack("REG-03")).success).toBe(true);
    const unknown = baseContentPackSchema.safeParse(pack("REG-09"));
    expect(unknown.success).toBe(false);
    expect(unknown.error?.issues.map((i) => i.message)).toContain(
      "P2-2: space N-dayside points at unknown region REG-09.",
    );
  });
});
