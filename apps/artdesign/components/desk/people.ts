import { NARRATOR } from "../../lib/line-parts.ts";
import { isObject } from "../../lib/objects.ts";
import type { Namer } from "../../lib/piece-names.ts";
import type { Row } from "../../lib/rows.ts";
import { LOREMASTER_VOICE } from "../../lib/voices.ts";
import type { Person } from "./tools/LineParts.tsx";

/** Everybody who can speak a line, with the voice they have. The Loremaster is first. */
export function speakersOf(rows: readonly Row[], namer: Namer): Person[] {
  const all = rows.flatMap((item) =>
    item.section === "characters" && !item.suppressed ? [item.id] : [],
  );
  return [NARRATOR, ...all.filter((id) => id !== NARRATOR)].map((id) => {
    const value = rows.find((item) => item.key === `characters:${id}`)?.value;
    const voice = isObject(value) && isObject(value.voice) ? value.voice.voice : undefined;
    return {
      id,
      name: namer.character(id),
      voice: typeof voice === "string" ? voice : LOREMASTER_VOICE,
    };
  });
}
