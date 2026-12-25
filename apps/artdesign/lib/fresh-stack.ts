// Some of what a piece holds belongs to its file: a picture's stack and the places of its mouths, a
// recording's mouth map and the times of its parts. Whatever puts another file on the piece, that goes
// with the old one, or the TV would show or move the wrong thing. Pure: the page's save and the
// one door to pack.json both use it, so what the page thinks it saved is what was saved.
import { dropFileData, rejectMasksOf } from "@dark-tower/pack-core";
import { isObject, type Json } from "./objects.ts";
import { same } from "./recovery.ts";

/** An asset as it is stored: itself, or inside a story's `replace` override. */
const inside = (value: unknown): Json | undefined => {
  if (!isObject(value)) return undefined;
  return "op" in value ? (isObject(value.value) ? value.value : undefined) : value;
};

const OF_THE_FILE = ["stack", "mouth_map", "parts", "talks"] as const;

/** `next`, without what still belongs to the file `before` had. */
export function freshStack<T>(before: unknown, next: T): T {
  const [was, now] = [inside(before), inside(next)];
  if (was === undefined || now === undefined || was.file === now.file) return next;
  const old = OF_THE_FILE.filter((key) => now[key] !== undefined && same(was[key], now[key]));
  if (old.length === 0) return next;
  const copy = structuredClone(next);
  const entry = inside(copy);
  if (entry === undefined) return next;
  // What came with the new file stays as it came.
  const fresh = OF_THE_FILE.filter((key) => entry[key] !== undefined && !old.includes(key));
  const came = fresh.map((key) => [key, entry[key]] as const);
  for (const key of fresh) delete entry[key];
  dropFileData(entry);
  Object.assign(entry, Object.fromEntries(came));
  return copy;
}

const entries = (pack: unknown): [string, unknown][] => {
  if (!isObject(pack)) return [];
  const overrides = isObject(pack.overrides) ? pack.overrides.assets : undefined;
  return [
    ...Object.entries(isObject(pack.assets) ? pack.assets : {}).map(
      ([id, value]): [string, unknown] => [`own ${id}`, value],
    ),
    ...Object.entries(isObject(overrides) ? overrides : {}).map(
      ([id, value]): [string, unknown] => [`override ${id}`, value],
    ),
  ];
};

/**
 * A whole pack.json: every piece given another file loses what belonged to the old one, and the light
 * masks cut from a replaced painting go to their rejects. Mutates `next`.
 */
export function freshStacks(before: unknown, next: Json): void {
  const was = new Map(entries(before));
  for (const [key, value] of entries(next)) {
    const fresh = freshStack(was.get(key), value);
    if (fresh !== value && isObject(value) && isObject(fresh)) {
      for (const name of Object.keys(value)) delete value[name];
      Object.assign(value, fresh);
    }
    const [old, now] = [inside(was.get(key)), inside(value)];
    if (old?.file !== undefined && now?.kind === "image" && old.file !== now.file)
      rejectMasksOf(next, key.slice(key.indexOf(" ") + 1));
  }
}
