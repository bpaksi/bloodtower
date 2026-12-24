// A picture's stack is cut from one take. Whatever puts another file on the picture, the old stack
// goes with it, or the TV would go on showing the earlier painting. Pure: the page's save and the
// one door to pack.json both use it, so what the page thinks it saved is what was saved.
import { dropStack } from "@dark-tower/pack-core";
import { isObject, type Json } from "./objects.ts";
import { same } from "./recovery.ts";

/** An asset as it is stored: itself, or inside a story's `replace` override. */
const inside = (value: unknown): Json | undefined => {
  if (!isObject(value)) return undefined;
  return "op" in value ? (isObject(value.value) ? value.value : undefined) : value;
};

/** `next`, without a stack that still belongs to the file `before` had. */
export function freshStack<T>(before: unknown, next: T): T {
  const [was, now] = [inside(before), inside(next)];
  if (was === undefined || now?.stack === undefined) return next;
  if (was.file === now.file || !same(was.stack, now.stack)) return next;
  const copy = structuredClone(next);
  const entry = inside(copy);
  if (entry !== undefined) dropStack(entry);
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

/** A whole pack.json: every picture given another file loses its old stack. Mutates `next`. */
export function freshStacks(before: unknown, next: Json): void {
  const was = new Map(entries(before));
  for (const [key, value] of entries(next)) {
    const fresh = freshStack(was.get(key), value);
    if (fresh !== value && isObject(value) && isObject(fresh)) {
      for (const name of Object.keys(value)) delete value[name];
      Object.assign(value, fresh);
    }
  }
}
