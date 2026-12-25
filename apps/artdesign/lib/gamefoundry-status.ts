// GameFoundry's state as the header shows it: one word, and each part on its own. Pure.

/** One part of GameFoundry, in the author's words. */
export type FoundryPart = { name: string; ok: boolean; words: string };
export type FoundryStatus = {
  state: "ready" | "partly" | "off";
  /** Shown under its name in the header. */
  words: string;
  parts: FoundryPart[];
  /** The computer it runs on. */
  host: string;
};

type Reading =
  | { state: "ready"; note?: string | undefined; count?: number | undefined }
  | { state: "off" | "unusable"; why: string };

const partOf = (name: string, reading: Reading, unit: string): FoundryPart => {
  if (reading.state !== "ready") return { name, ok: false, words: reading.why };
  const count =
    reading.count === undefined ? "" : `, ${reading.count.toLocaleString("en")} ${unit}`;
  return { name, ok: true, words: `Ready${count}.${reading.note ? ` ${reading.note}` : ""}` };
};

export function foundryStatus(
  status: {
    answering: boolean;
    capabilities: { art: Reading; references: Reading; writing: Reading; mouths: Reading };
  },
  host: string,
): FoundryStatus {
  const { art, references, writing, mouths } = status.capabilities;
  const off = (name: string): FoundryPart => ({ name, ok: false, words: "Not answering." });
  const parts = status.answering
    ? [
        partOf("Open art", art, "pieces"),
        partOf("Your library", references, "items"),
        partOf("Mouth maps", mouths, ""),
        partOf("Concepts", writing, ""),
      ]
    : [off("Open art"), off("Your library"), off("Mouth maps"), off("Concepts")];
  const [found, ...rest] = parts;
  const working = parts.slice(0, 2).filter((part) => part.ok).length;
  return {
    state: !status.answering ? "off" : working === 2 ? "ready" : "partly",
    words: !status.answering ? "Not answering" : working === 2 ? "Ready" : "Partly ready",
    parts: [
      ...(found ? [found] : []),
      // GameFoundry says nothing of them here. A search in Research does.
      status.answering
        ? { name: "Museums", ok: true, words: "Searched from Research." }
        : off("Museums"),
      ...rest,
    ],
    host,
  };
}
