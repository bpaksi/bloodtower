// Voices to choose from for a line (#1303): the ones Google's speech model has, each with a recording
// from a pack on this computer when there is one. Reads only, and asks no provider.
import { speakersByLine } from "../character.ts";
import { errorText } from "../errors.ts";
import { NARRATOR } from "../line-parts.ts";
import { isObject } from "../objects.ts";
import { packMediaUrl, stageLibraryOf } from "../stage.ts";
import { LOREMASTER_VOICE, VOICES, voiceIn } from "../voices.ts";
import type { Config } from "./config.ts";
import { listPacks, openWorkspace } from "./packs.ts";

export type VoiceChoice = {
  voice: string;
  /** What Google calls it. */
  sounds: string;
  sample?: { url: string; from: string } | undefined;
};

export async function voicesFor(config: Config, pack: string): Promise<VoiceChoice[]> {
  const samples = new Map<string, { url: string; from: string }>();
  const all = await listPacks(config);
  // The open pack's own recordings are heard first.
  for (const { id } of [...all].sort((a, b) => Number(b.id === pack) - Number(a.id === pack))) {
    if (id === undefined) continue;
    try {
      const { rows, active } = await openWorkspace(config, id);
      const speakers = speakersByLine(stageLibraryOf(rows, id).assets);
      const people = new Map(
        rows.flatMap((row) => (row.section === "characters" ? [[row.id, row] as const] : [])),
      );
      for (const row of rows) {
        if (row.section !== "assets" || row.detail !== "voice" || !row.media || row.suppressed)
          continue;
        const value = isObject(row.value) ? row.value : {};
        const who =
          speakers.get(row.id)?.[0]?.character ?? /^vo\.([^.]+)\./.exec(row.id)?.[1] ?? NARRATOR;
        const person = people.get(who);
        const character = isObject(person?.value) ? person.value : {};
        const own = isObject(character.voice) ? character.voice.voice : undefined;
        // What it was made with is in its prompt. A character's voice may have changed since.
        const voice =
          (typeof value.prompt === "string" ? voiceIn(value.prompt) : undefined) ??
          (typeof own === "string" ? own : who === NARRATOR ? LOREMASTER_VOICE : undefined);
        if (voice === undefined || samples.has(voice)) continue;
        samples.set(voice, {
          url: packMediaUrl(row.media.pack, row.media.file),
          from: `${who === NARRATOR ? "The Loremaster" : (person?.name ?? who)}, in ${active.pack.name}`,
        });
      }
    } catch (error) {
      // One pack that cannot be read never hides the voices.
      console.error(`[GF_INTERNAL] recordings of ${id}: ${errorText(error)}`);
    }
  }
  return Object.entries(VOICES).map(([voice, sounds]) => ({
    voice,
    sounds,
    sample: samples.get(voice),
  }));
}
