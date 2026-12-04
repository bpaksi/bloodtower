/** Plain-scene type (MEC-037) and its one step (MEC-077). Data only plus the lint. */

import type { PackPlainScene } from "../../../protocols/pack-v2/scenes.ts";

export type SceneCost =
  | { kind: "gold"; amount: number }
  /** Hit points from each present hero, stopping at 1 (DEC-714). */
  | { kind: "hp"; amount: number }
  /** One corruption to one hero the group picks (DEC-693). */
  | { kind: "corruption" }
  /** The Ambush toll (Q-C3-22): tuning gold, or all gold plus hit points per present hero. */
  | { kind: "toll" };

export type SceneEffect =
  /** Positive gains gold (DEC-642), negative spends it. */
  | { kind: "gold"; amount: number }
  /** A quest item; the group picks the hero who takes it (DEC-653). */
  | { kind: "item"; item: string }
  | { kind: "flag"; flag: string }
  /** Every present hero of the taking group back to full hit points (DEC-837). */
  | { kind: "heal-full" }
  /** The group leaves at no cost: the quest stays open and the option is forgotten (DEC-838). */
  | { kind: "leave" };

export type SceneOption = {
  id: string;
  label: string;
  /** Shown disabled when no present hero holds it (DEC-654). Never spent (DEC-674). */
  needsItem?: string;
  cost?: SceneCost;
  /** One to three, applied in order (DEC-692). */
  effects: SceneEffect[];
  /** Holds a battle: offered as Fight when `fight_enabled` is on, else hidden (Q-C3-02, Q-C4-02). */
  battle?: boolean;
  /** The battle's foe level when the scene names one; absent, the chapter's level (DEC-647). */
  foeLevel?: number;
};

export type PlainScene = {
  id: string;
  options: SceneOption[];
  /** Its one option needs a story item and it offers no other (The Lock, DEC-674). */
  needsItemOnly?: boolean;
};

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 3;
export const MAX_EFFECTS = 3;

/** The button of a battle option (C4/14 Copy `button.fight`), whatever the story calls it. */
export const FIGHT_LABEL = "Fight";

/**
 * Options the group sees. With Fight on, a battle option stands in its own place and reads Fight
 * (Q-C4-02); off, it is hidden, not disabled (Q-C3-02).
 */
export const visibleOptions = (scene: PlainScene, fightEnabled = false): SceneOption[] =>
  fightEnabled
    ? scene.options.map((option) => (option.battle ? { ...option, label: FIGHT_LABEL } : option))
    : scene.options.filter((option) => !option.battle);

/**
 * A pack's plain scene in the engine's shape (C3-18). The pack lists a battle as an effect so
 * DEC-692 can count it; here it becomes the option's `battle` flag and leaves the effect list.
 */
export const sceneFromPack = (scene: PackPlainScene): PlainScene => ({
  id: scene.id,
  ...(scene.needs_item_only ? { needsItemOnly: true } : {}),
  options: scene.options.map((option): SceneOption => {
    const effects: SceneEffect[] = [];
    let battle = false;
    for (const effect of option.effects) {
      if (effect.kind === "battle") battle = true;
      else effects.push({ ...effect });
    }
    return {
      id: option.id,
      label: option.label,
      ...(option.needs_item !== undefined ? { needsItem: option.needs_item } : {}),
      ...(option.cost !== undefined ? { cost: { ...option.cost } } : {}),
      effects,
      ...(battle ? { battle: true } : {}),
    };
  }),
});

/** Lint problems for one scene; empty when it is sound. */
export const lintScene = (scene: PlainScene): string[] => {
  const issues: string[] = [];
  const total = scene.options.length;
  const hidden = scene.options.filter((o) => o.battle).length;
  // C3 exception to DEC-692: one shown option is fine only when every other option is a hidden battle.
  const c3Exception = total === 2 && hidden === 1 && visibleOptions(scene).length === 1;
  // DEC-674: The Lock offers its one item option and nothing else.
  const keyed = scene.needsItemOnly === true;
  if (keyed && (total !== 1 || hidden > 0 || scene.options[0]?.needsItem === undefined)) {
    issues.push(`${scene.id}: a needs-item-only scene is one option that needs an item.`);
  } else if (!keyed && ((total < MIN_OPTIONS && !c3Exception) || total > MAX_OPTIONS)) {
    issues.push(
      `${scene.id}: a scene has ${MIN_OPTIONS} or ${MAX_OPTIONS} options, found ${total}.`,
    );
  } else if (!keyed && total < MIN_OPTIONS) {
    issues.push(`${scene.id}: a one-option scene needs a hidden battle option beside it.`);
  }
  if (visibleOptions(scene).length === 0) issues.push(`${scene.id}: no option can be shown.`);
  for (const option of scene.options) {
    // A battle is one of the option's effects (DEC-692), though it is held as a flag here.
    const count = option.effects.length + (option.battle ? 1 : 0);
    if (count < 1 || count > MAX_EFFECTS) {
      issues.push(`${scene.id}/${option.id}: 1 to ${MAX_EFFECTS} effects, found ${count}.`);
    }
  }
  return issues;
};
