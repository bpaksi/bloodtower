import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Test support: in a copy of the repo's packs, turns the test pack's outcome narrator drafts back
 * into placeholders with no file, so the outcome scene runs on its 4 s timer (#684).
 */
export const unvoiceOutcomeLines = (packsDir: string): void => {
  const file = join(packsDir, "test", "pack.yaml");
  const text = readFileSync(file, "utf8");
  const edited = text.replace(
    /status: draft(, speaker: narrator, text: "[^"]*"), path: assets\/(?:chapter-win|finale-win|finale-loss)[^}]*\}/g,
    "status: placeholder$1}",
  );
  if (edited === text) throw new Error("The test pack declares no outcome narration drafts.");
  writeFileSync(file, edited);
};
