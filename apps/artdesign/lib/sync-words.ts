// What the Publish panel calls things (#1358). Pure.
import { spoken } from "./names.ts";
import { isObject } from "./objects.ts";
import type { Change, SyncState } from "./sync-state.ts";

/** The author's name for a changed thing. `titles` are the names the page already uses, by key. */
export function nameOf(key: string, titles: ReadonlyMap<string, string>): string {
  const at = key.indexOf(":");
  const [section, id] = [key.slice(0, at), key.slice(at + 1)];
  if (section === "file") return id;
  if (key === "setting:order") return "The order of things";
  if (section === "setting" && id.startsWith("order."))
    return id === "order.beats" ? "The order of the beats" : "The order of the beats' notes";
  if (section === "setting") {
    const [first, ...rest] = id.split(".");
    return first === "notes" ? `Notes: ${spoken(rest.join("-"))}` : `The pack's ${spoken(id)}`;
  }
  const [layer, inner] = section.split(".");
  const plain = titles.get(layer === "overrides" ? `${inner}:${id}` : key) ?? spoken(id);
  if (layer === "overrides") return `${plain} (this story's own version)`;
  if (layer !== "notes") return plain;
  if (inner === "shadows") {
    const [asset = id, mood = ""] = id.split("/");
    const picture = titles.get(`assets:${asset}`) ?? spoken(asset);
    return `${picture} (${spoken(mood)} shadow)`;
  }
  return `${inner === "bindings" ? (titles.get(`beats:${id}`) ?? plain) : plain} (${inner === "bindings" ? "the beat" : "notes"})`;
}

export const WHAT = { new: "New", changed: "Changed", removed: "Removed" } as const;
export const MARKS = { final: "now final", unmarked: "no status" } as const;

/** What needs the author's eye first: no status, then newly final. */
export const inOrder = (changes: readonly Change[]): Change[] => {
  const rank = ({ mark }: Change) => (mark === "unmarked" ? 0 : mark === "final" ? 1 : 2);
  return [...changes].sort((a, b) => rank(a) - rank(b));
};

/** An entry, or the one inside a story's own version of it. */
export const entryIn = (value: unknown): Record<string, unknown> | null => {
  if (!isObject(value)) return null;
  return "op" in value && isObject(value.value) ? value.value : value;
};

/** The status of a picture, a sound or a Tower cue, as the game takes it. Nothing else has one. */
export function statusWords(value: unknown): string | null {
  const entry = entryIn(value);
  if (!entry || (typeof entry.file !== "string" && entry.kind !== "tower_cue")) return null;
  if (entry.status === "final" || entry.status === "draft")
    return entry.status === "final" ? "Final" : "Draft";
  return "No status: the game takes it for final";
}

export const countOf = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** The few words on the button. */
export function shortState(state: SyncState | null): { words: string; dot: string } {
  if (!state) return { words: "Checking", dot: "" };
  const { trouble, changes, waiting } = state;
  if (state.seen === null)
    return trouble?.code === "GF_SYNC_FOLDER"
      ? { words: "Not available", dot: "" }
      : { words: "Needs a look", dot: "off" };
  if (changes.length > 0) return { words: countOf(changes.length, "change"), dot: "draft" };
  if (trouble)
    return trouble.code === "GF_SYNC_OFFLINE"
      ? { words: "Offline", dot: "off" }
      : { words: "Needs a look", dot: "off" };
  if (waiting > 0) return { words: "Newer on GitHub", dot: "draft" };
  return { words: "Up to date", dot: "ok" };
}
