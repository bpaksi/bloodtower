// Copy and paste. A browser can refuse either, and then the page shows a box to do it by hand.
import { errorText } from "../../../lib/errors.ts";

/** Copy a text that is still being fetched. Resolves false when the browser refuses. */
export async function copyText(text: Promise<string>): Promise<boolean> {
  try {
    // Safari allows a copy only while the click is handled, so it is given the promise at once.
    if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
      const blob = text.then((words) => new Blob([words], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    } else await navigator.clipboard.writeText(await text);
    return true;
  } catch (error) {
    // When the text itself failed, its own error is the one to show.
    await text;
    console.error(`[GF_INTERNAL] the browser would not copy: ${errorText(error)}`);
    return false;
  }
}

/** What is on the clipboard, or null when the browser will not say. */
export async function readClipboard(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch (error) {
    console.error(`[GF_INTERNAL] the browser would not paste: ${errorText(error)}`);
    return null;
  }
}
