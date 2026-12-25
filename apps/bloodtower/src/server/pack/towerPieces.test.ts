// The Tower names a pack may use are written out in pack-core, so a browser that reads packs does not
// load the Tower's data. They are the Tower's own (`packages/tower` inventory) or this fails.
import {
  TOWER_BASE_LEVELS,
  TOWER_CORNERS,
  TOWER_LEVELS,
  TOWER_LIGHT_STYLES,
  TOWER_SEQUENCES,
  TOWER_SIDES,
  TOWER_SOUND_COUNT,
  towerPieceSchema,
} from "@dark-tower/pack-core";
import {
  baseLightLevelSchema,
  lightEffectSchema,
  lightsParamsSchema,
  offeredLightSequenceSchema,
  SOUND_COUNT,
  towerCornerSchema,
  towerLevelSchema,
  towerSideSchema,
} from "@dark-tower/tower";
import { describe, expect, it } from "vitest";

describe("the Tower names in pack-core", () => {
  it.each([
    ["sides", TOWER_SIDES, towerSideSchema.options],
    ["levels", TOWER_LEVELS, towerLevelSchema.options],
    ["corners", TOWER_CORNERS, towerCornerSchema.options],
    ["base levels", TOWER_BASE_LEVELS, baseLightLevelSchema.options],
    ["light styles", TOWER_LIGHT_STYLES, lightEffectSchema.options],
    ["light sequences", TOWER_SEQUENCES, offeredLightSequenceSchema.options],
  ])("%s are the inventory's", (_what, ours, theirs) => {
    expect([...ours].sort()).toEqual([...theirs].sort());
  });

  it("has as many sounds", () => {
    expect(TOWER_SOUND_COUNT).toBe(SOUND_COUNT);
  });

  it("gives all 24 lights in the shape the lights command takes", () => {
    const style = "flicker" as const;
    const lights = {
      doorway: TOWER_SIDES.flatMap((position) =>
        TOWER_LEVELS.map((level) => ({ position, level, style })),
      ),
      ledge: TOWER_CORNERS.map((position) => ({ position, style })),
      base: TOWER_SIDES.flatMap((side) =>
        TOWER_BASE_LEVELS.map((level) => ({ position: { side, level }, style })),
      ),
    };
    expect(Object.values(lights).flat()).toHaveLength(24);
    const piece = towerPieceSchema.parse({ kind: "lights", lights });
    expect(lightsParamsSchema.parse(piece.kind === "lights" ? piece.lights : undefined)).toEqual(
      lights,
    );
  });
});
