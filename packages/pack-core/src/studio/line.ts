// A voice line's lip-sync timing, `line.json` (#1031). It sits beside the take's audio file
// (`voice/x.2.wav` has `voice/x.2.line.json`), so a redo or a swapped take keeps its own timing.
//
// Packs hold such files from before a recording had a mouth map (`talk.ts`), and `stage-player` still
// plays them. Nothing writes new ones here.
// The schema is asset-studio's (MIT, Copyright (c) 2026 asset-studio contributors).
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { z } from "zod";
import { captionShownText } from "../assets.ts";
import { errorText, STUDIO_CODE, StudioError } from "./pack.ts";

/** The older mouth shapes, by name. */
export const MOUTH_SHAPES = [
  "REST",
  "MBP",
  "CONS/EE",
  "EH/AE",
  "AH",
  "OH/ER",
  "OO/W",
  "FV",
  "L",
  "TH",
] as const;

const seconds = z.number().nonnegative();

export const lineJsonSchema = z
  .object({
    lineId: z.string().min(1),
    text: z.string(),
    audio: z.string().min(1).nullable(),
    cues: z.array(z.object({ time: seconds, shape: z.enum(MOUTH_SHAPES) })),
    words: z.array(
      z
        .object({ word: z.string().min(1), start: seconds, end: seconds })
        .refine((word) => word.end >= word.start, { message: "word end is before start" }),
    ),
    captionTiming: z.enum(["whisper", "fallback"]),
  })
  .superRefine((line, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    line.cues.forEach((cue, index) => {
      const previous = line.cues[index - 1];
      if (previous !== undefined && cue.time <= previous.time) {
        issue(["cues", index, "time"], "cues must be strictly increasing by time");
      }
    });
    const shown = captionShownText(line.text);
    if (!shown.ok) issue(["text"], shown.error);
    if (line.audio === null && line.captionTiming !== "fallback") {
      issue(["captionTiming"], "caption-only lines use fallback timing");
    }
    if (line.audio === null && line.cues.length > 0) {
      issue(["cues"], "caption-only lines have no mouth cues");
    }
  });
export type LineJson = z.infer<typeof lineJsonSchema>;

/** Where a take's timing is: beside the audio, with `.line.json` for its extension. */
export const lineTimingFile = (audioFile: string): string =>
  `${audioFile.slice(0, audioFile.length - extname(audioFile).length)}.line.json`;

export function parseLineJson(value: unknown): LineJson {
  const parsed = lineJsonSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  throw new StudioError(
    STUDIO_CODE.badTiming,
    `line.json is not valid: ${first?.path.join(".") || "(line)"}: ${first?.message ?? "unknown"}`,
  );
}

/** The timing at `path`, or undefined when there is no file. Anything else is an error. */
export async function readLineJson(path: string): Promise<LineJson | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw new StudioError(STUDIO_CODE.badTiming, `cannot read ${path}: ${errorText(error)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new StudioError(STUDIO_CODE.badTiming, `${path} is not JSON: ${errorText(error)}`);
  }
  return parseLineJson(value);
}
