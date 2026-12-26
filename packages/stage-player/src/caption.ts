// Parts of this file are taken from asset-studio's `@asset-studio/formats` 0.5.0 (#1336).
// MIT License. Copyright (c) 2026 asset-studio contributors. The notice is in ./talking-face.LICENSE.

const MARKER = /\[pause[^\]]*\]?/gi;
const VALID_MARKER = /^\[pause\s+[0-9]+(?:\.[0-9]+)?\]$/;

/**
 * The words of a line, without its `[pause N]` markers. A marker that is no good (no number, not
 * closed, not in lower case) throws, so the caller chooses what is shown then.
 */
export function captionText(text: string): string {
  const words: string[] = [];
  let from = 0;
  for (const { 0: marker, index } of text.matchAll(MARKER)) {
    if (!VALID_MARKER.test(marker)) throw new Error(`Invalid pause marker: ${marker}`);
    words.push(text.slice(from, index).trim());
    from = index + marker.length;
  }
  words.push(text.slice(from).trim());
  return words.filter((part) => part !== "").join(" ");
}

/** A talking face's own caption. It is read aloud, so whatever looks like a pause goes. */
export function faceCaption(text: string): string {
  try {
    return captionText(text);
  } catch {
    // The marker is no good, and still never reaches the screen.
    return text.replace(MARKER, " ").replace(/\s+/g, " ").trim();
  }
}
