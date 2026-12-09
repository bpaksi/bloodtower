import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Test support: in a copy of the repo's packs, turns these test pack narrator lines back into
 * placeholders with no file, so their beats run on the host's 4 s timer (#463), as with the audio
 * off. Throws when the pack declares one of them with no file already.
 */
export const unvoiceLines = (packsDir: string, lineIds: readonly string[]): void => {
  const file = join(packsDir, "test", "pack.yaml");
  let text = readFileSync(file, "utf8");
  for (const lineId of lineIds) {
    const id = lineId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const line = new RegExp(
      `(\\{id: "${id}", type: line, [^}]*?)status: final(, speaker: narrator, text: "(?:[^"\\\\]|\\\\.)*"), path: [^}]*\\}`,
    );
    const edited = text.replace(line, "$1status: placeholder$2}");
    if (edited === text) throw new Error(`The test pack declares no voiced line ${lineId}.`);
    text = edited;
  }
  writeFileSync(file, text);
};
