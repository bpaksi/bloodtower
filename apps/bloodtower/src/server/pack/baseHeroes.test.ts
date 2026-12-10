import { readFileSync } from "node:fs";
import { join } from "node:path";
import { heroRoleSchema, heroSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { BASE_HERO_ROLES } from "../../engine/loops/encounter/picks.ts";
import { FIXTURE_SOURCE_DIR } from "./fixture.ts";

/** The base heroes as the pack-v3 fixture carries them (#952): a port of `packs/base`. */
const basePack = join(FIXTURE_SOURCE_DIR, "base");

/** DEC-936 / DEC-380: each class's two intrinsic virtues, in the DEC-380 table's order. */
const CLASS_VIRTUES: Record<string, string> = {
  fighter: "Shield Wall, Weapon Master",
  healer: "Lightning, Mend",
  "magic-user": "Magic Missile, Fireball",
  scout: "Shadow, Slip Past",
  ranger: "Beast Hunter, Pathfinder",
  bard: "Silver Tongue, Rally",
};

describe("base pack heroes (#609, DEC-936, DEC-378)", () => {
  const raw = JSON.parse(readFileSync(join(basePack, "pack.json"), "utf8")) as {
    heroes: { id: string; role: string; ability: string }[];
  };

  it("EV-01: each hero's ability is its class's two intrinsic virtues", () => {
    expect(Object.fromEntries(raw.heroes.map((h) => [h.role, h.ability]))).toEqual(CLASS_VIRTUES);
  });

  it("EV-02: the Bard replaces the Scholar", () => {
    expect(raw.heroes.map((h) => h.role)).not.toContain("scholar");
    expect(raw.heroes.map((h) => h.role)).toContain("bard");
    expect(heroRoleSchema.safeParse("bard").success).toBe(true);
    expect(heroRoleSchema.safeParse("scholar").success).toBe(false);
  });

  it("the engine's BASE_HERO_ROLES is the base pack's hero id to role map, so it cannot drift", () => {
    expect(BASE_HERO_ROLES).toEqual(Object.fromEntries(raw.heroes.map((h) => [h.id, h.role])));
  });

  it("EV-03: the pack still loads with the new values", () => {
    for (const hero of raw.heroes) expect(heroSchema.safeParse(hero).success).toBe(true);
  });
});
