import {
  TOWER_BASE_LEVELS,
  TOWER_CORNERS,
  TOWER_LEVELS,
  TOWER_LIGHT_STYLES,
  TOWER_SIDES,
  type TowerLights,
} from "@dark-tower/pack-core";
import { LIGHT_EFFECT_NUMBERS } from "@dark-tower/tower/runtime";
import {
  getBaseLightIndexForSide,
  getLedgeLightIndexForSide,
  getLightIndexForSide,
  getTowerLayerForLevel,
  TOWER_LAYERS,
  type TowerState,
} from "ultimatedarktower";

/*
 * The Tower's 24 lights by name (#1325): what each one shows, read from the library's own state,
 * and `lighting.set` parameters to and from that. Reading sends nothing.
 */

export type LightStyle = (typeof TOWER_LIGHT_STYLES)[number];
/** `doorway/top/north`, `ledge/northeast` or `base/bottom/west`. */
export type LightName = string;
/** `undefined` for a light that shows something this has no name for. */
export type LightsNow = ReadonlyMap<LightName, LightStyle | undefined>;

const styleOf = (effect: number | undefined): LightStyle | undefined =>
  TOWER_LIGHT_STYLES.find((style) => LIGHT_EFFECT_NUMBERS[style] === effect);

export const readLights = (state: TowerState): LightsNow => {
  const at = (layer: number, light: number) => styleOf(state.layer[layer]?.light[light]?.effect);
  const now = new Map<LightName, LightStyle | undefined>();
  for (const level of TOWER_LEVELS) {
    for (const side of TOWER_SIDES) {
      now.set(
        `doorway/${level}/${side}`,
        at(getTowerLayerForLevel(level), getLightIndexForSide(side)),
      );
    }
  }
  for (const corner of TOWER_CORNERS) {
    now.set(`ledge/${corner}`, at(TOWER_LAYERS.LEDGE, getLedgeLightIndexForSide(corner)));
  }
  for (const level of TOWER_BASE_LEVELS) {
    const layer = level === "top" ? TOWER_LAYERS.BASE2 : TOWER_LAYERS.BASE1;
    for (const side of TOWER_SIDES) {
      now.set(`base/${level}/${side}`, at(layer, getBaseLightIndexForSide(side)));
    }
  }
  return now;
};

/** The lights a `lighting.set` names, and what it gives each. */
export const namedLights = (lights: TowerLights): Map<LightName, LightStyle> =>
  new Map<LightName, LightStyle>([
    ...(lights.doorway ?? []).map(
      (light) => [`doorway/${light.level}/${light.position}`, light.style] as const,
    ),
    ...(lights.ledge ?? []).map((light) => [`ledge/${light.position}`, light.style] as const),
    ...(lights.base ?? []).map(
      (light) => [`base/${light.position.level}/${light.position.side}`, light.style] as const,
    ),
  ]);

/** The `lighting.set` that gives each named light its style. */
export const lightsParams = (lights: ReadonlyMap<LightName, LightStyle>): TowerLights => {
  const doorway: NonNullable<TowerLights["doorway"]> = [];
  const ledge: NonNullable<TowerLights["ledge"]> = [];
  const base: NonNullable<TowerLights["base"]> = [];
  for (const level of TOWER_LEVELS) {
    for (const position of TOWER_SIDES) {
      const style = lights.get(`doorway/${level}/${position}`);
      if (style !== undefined) doorway.push({ position, level, style });
    }
  }
  for (const position of TOWER_CORNERS) {
    const style = lights.get(`ledge/${position}`);
    if (style !== undefined) ledge.push({ position, style });
  }
  for (const level of TOWER_BASE_LEVELS) {
    for (const side of TOWER_SIDES) {
      const style = lights.get(`base/${level}/${side}`);
      if (style !== undefined) base.push({ position: { side, level }, style });
    }
  }
  return {
    ...(doorway.length > 0 ? { doorway } : {}),
    ...(ledge.length > 0 ? { ledge } : {}),
    ...(base.length > 0 ? { base } : {}),
  };
};
