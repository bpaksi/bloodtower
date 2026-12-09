import type { z } from "zod";
import { type RuntimeAsset, refsOf, type SourceAsset } from "./assets.ts";
import type { PresentationSlots } from "./character.ts";

interface Closed {
  assets: Record<string, SourceAsset | RuntimeAsset>;
  characters: Record<
    string,
    {
      presentation: {
        default: PresentationSlots;
        moods: Record<string, Partial<PresentationSlots>>;
      };
    }
  >;
  quests: Record<string, { boss?: string | undefined; scene?: string | undefined }>;
  heroes?: Array<{ portrait: string; voice?: string | undefined }> | undefined;
}

/** Dangling references in a pack that has to resolve on its own (a base pack or a runtime pack). */
export function checkClosedRefs(pack: Closed, ctx: z.RefinementCtx): void {
  const missing = (path: (string | number)[], what: string, id: string): void => {
    ctx.addIssue({ code: "custom", path, message: `${what} "${id}" does not exist in the pack.` });
  };
  // Own keys only: an id like "constructor" must not match an inherited Object.prototype member.
  const hasAsset = (id: string): boolean => Object.hasOwn(pack.assets, id);
  const hasCharacter = (id: string): boolean => Object.hasOwn(pack.characters, id);
  for (const [id, node] of Object.entries(pack.assets)) {
    for (const ref of refsOf(node)) {
      if (!hasAsset(ref)) missing(["assets", id], "asset", ref);
    }
    if (node.type === "composite" && node.layers.speaker) {
      const { character } = node.layers.speaker;
      const known = hasCharacter(character) ? pack.characters[character] : undefined;
      if (!known) {
        missing(["assets", id], "character", character);
      } else {
        const { mood } = node.layers.speaker;
        if (mood !== undefined && !Object.hasOwn(known.presentation.moods, mood)) {
          ctx.addIssue({
            code: "custom",
            path: ["assets", id],
            message: `mood "${mood}" does not exist on character "${character}".`,
          });
        }
      }
    }
  }
  for (const [index, hero] of (pack.heroes ?? []).entries()) {
    for (const ref of [hero.portrait, hero.voice]) {
      if (ref !== undefined && !hasAsset(ref)) missing(["heroes", index], "asset", ref);
    }
  }
  for (const [id, character] of Object.entries(pack.characters)) {
    const slotSets = [
      character.presentation.default,
      ...Object.values(character.presentation.moods),
    ];
    for (const slots of slotSets) {
      for (const pool of Object.values(slots)) {
        for (const ref of pool.refs) {
          if (!hasAsset(ref)) missing(["characters", id], "asset", ref);
        }
      }
    }
  }
  for (const [id, quest] of Object.entries(pack.quests)) {
    if (quest.boss !== undefined && !hasCharacter(quest.boss)) {
      missing(["quests", id, "boss"], "character", quest.boss);
    }
    if (quest.scene !== undefined && !hasAsset(quest.scene)) {
      missing(["quests", id, "scene"], "asset", quest.scene);
    }
  }
}
