// Two versions of the words for a piece, side by side (#1247): where they differ, sentence by sentence.

/** The brief in stretches that end where a sentence or a paragraph does. Joined, they are the brief. */
export function passages(text: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (const end of text.matchAll(/[.!?]["”’)]*\s+(?=["“‘(]?[A-Z0-9])|\s*\n\s*/g)) {
    const at = end.index + end[0].length;
    if (at < text.length) {
      found.push(text.slice(from, at));
      from = at;
    }
  }
  if (from < text.length) found.push(text.slice(from));
  return found;
}

/** A stretch two briefs share, or one where they differ. */
export type Change = { same: string } | { was: string; now: string };

/** Longest common run, as steps. Both lists are short: sentences, or the words of one. */
function steps(a: readonly string[], b: readonly string[]): Change[] {
  const width = b.length + 1;
  const best = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i * width + j] =
        a[i] === b[j]
          ? (best[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(best[(i + 1) * width + j] ?? 0, best[i * width + j + 1] ?? 0);
  const found: Change[] = [];
  const add = (kind: "same" | "was" | "now", text: string) => {
    const last = found.at(-1);
    if (kind === "same") {
      if (last && "same" in last) last.same += text;
      else found.push({ same: text });
    } else {
      const open = last && "was" in last ? last : { was: "", now: "" };
      if (open !== last) found.push(open);
      open[kind] += text;
    }
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    if (x !== undefined && x === y) {
      add("same", x);
      i++;
      j++;
    } else if (
      y === undefined ||
      (x !== undefined && (best[(i + 1) * width + j] ?? 0) >= (best[i * width + j + 1] ?? 0))
    ) {
      add("was", x ?? "");
      i++;
    } else {
      add("now", y);
      j++;
    }
  }
  return found;
}

/** Sentences and the space after each, apart: a new paragraph is not a change to the sentence before it. */
const pieces = (text: string): string[] =>
  passages(text).flatMap((passage) => {
    const body = passage.trimEnd();
    return [body, passage.slice(body.length)].filter((part) => part !== "");
  });

/** Where a suggested brief differs from the saved one, sentence by sentence. Each new sentence is its own. */
export function briefChanges(was: string, now: string): Change[] {
  return steps(pieces(was), pieces(now)).flatMap((item) => {
    if (!("was" in item) || item.was !== "") return [item];
    const added: Change[] = [];
    let space = "";
    for (const part of pieces(item.now)) {
      if (part.trim() === "") space += part;
      else {
        added.push({ was: "", now: space + part });
        space = "";
      }
    }
    const last = added.at(-1);
    if (last && "now" in last) last.now += space;
    return added.length > 0 ? added : [item];
  });
}

/** The words that differ inside one change, to mark. Null when the two have too little in common. */
export function wordChanges({ was, now }: { was: string; now: string }): Change[] | null {
  const words = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];
  const [a, b] = [words(was), words(now)];
  if (a.length === 0 || b.length === 0 || a.length * b.length > 1_000_000) return null;
  const found = steps(a, b);
  const shared = found.reduce((n, item) => n + ("same" in item ? item.same.trim().length : 0), 0);
  return shared * 2 < Math.min(was.length, now.length) ? null : found;
}

/** The brief with only the taken changes in it. */
export const takeChanges = (changes: readonly Change[], taken: (at: number) => boolean): string =>
  changes
    .map((item, at) => ("same" in item ? item.same : taken(at) ? item.now : item.was))
    .join("");
