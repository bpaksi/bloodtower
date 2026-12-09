import { z } from "zod";

/**
 * Two-layer inheritance: a `base` pack stands alone; a `story` pack names the base it
 * `extends` and changes entries of it with one of three operations:
 *
 * - `replace`: the entry is swapped for a whole new value;
 * - `extend`: the given fields are merged over the base entry (missing fields are inherited);
 * - `suppress`: the entry is switched off.
 *
 * Entries the base does not have are added in the story pack's own collections.
 */
export function overrideSchema<Full extends z.ZodType, Partial extends z.ZodType>(
  full: Full,
  partial: Partial,
) {
  return z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("replace"), value: full }),
    z.strictObject({ op: z.literal("extend"), value: partial }),
    z.strictObject({ op: z.literal("suppress") }),
  ]);
}

export type Override<Full, Partial> =
  | { op: "replace"; value: Full }
  | { op: "extend"; value: Partial }
  | { op: "suppress" };

/**
 * Apply an override to the base entry it names. `undefined` means the entry is suppressed.
 * An `extend` of an entry the base does not have is an error: a partial value is not an entry.
 */
export function applyOverride<Full extends object>(
  baseEntry: Full | undefined,
  override: Override<Full, Partial<Full>>,
): Full | undefined {
  if (override.op === "suppress") return undefined;
  if (override.op === "replace") return override.value;
  if (baseEntry === undefined) {
    throw new Error("An `extend` override names an entry that has no base entry to extend.");
  }
  return { ...baseEntry, ...override.value };
}
