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
}

/** Dangling references in a pack that has to resolve on its own (a base pack or a runtime pack). */
export function checkClosedRefs(pack: Closed, ctx: z.RefinementCtx): void {
  const missing = (path: (string | number)[], what: string, id: string): void => {
    ctx.addIssue({ code: "custom", path, message: `${what} "${id}" does not exist in the pack.` });
  };
  for (const [id, node] of Object.entries(pack.assets)) {
    for (const ref of refsOf(node)) {
      if (!(ref in pack.assets)) missing(["assets", id], "asset", ref);
    }
    if (node.type === "composite" && node.layers.speaker) {
      const { character } = node.layers.speaker;
      if (!(character in pack.characters)) missing(["assets", id], "character", character);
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
          if (!(ref in pack.assets)) missing(["characters", id], "asset", ref);
        }
      }
    }
  }
  for (const [id, quest] of Object.entries(pack.quests)) {
    if (quest.boss !== undefined && !(quest.boss in pack.characters)) {
      missing(["quests", id, "boss"], "character", quest.boss);
    }
    if (quest.scene !== undefined && !(quest.scene in pack.assets)) {
      missing(["quests", id, "scene"], "asset", quest.scene);
    }
  }
}
