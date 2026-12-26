// The block a T3 skill prints for ArtDesign (#1301), read from whatever the author pasted. A block that
// cannot be read is refused whole. One bad take in a good block is refused alone. Pure.
import { type Ground, groundSchema } from "@dark-tower/pack-core";
import { GfError } from "./errors.ts";
import { isObject } from "./objects.ts";

export type StackImage = {
  name: string;
  file: string;
  travel?: number | undefined;
  drift?: number | undefined;
  /** This image is the ground, or stands on it at `foot` (decision 0007). Then it needs no travel. */
  ground?: Ground | undefined;
  foot?: number | undefined;
};
/** What one take is made of. Files are named from the results folder. */
export type TakeFiles =
  | { is: "file"; file: string }
  /** A stack, back to front. */
  | { is: "stack"; files: StackImage[] }
  /** A line spoken in parts: which part each recording is. Words and speakers stay in ArtDesign. */
  | { is: "parts"; parts: { part: string; file: string }[] }
  /** One image of a stack, made again. */
  | { is: "image"; image: { name: string; file: string } };
export type PastedTake = { clip: string; model: string; note: string } & TakeFiles;
export type Judged =
  | { ok: true; take: PastedTake }
  | { ok: false; clip?: string | undefined; why: string };
export type Pasted = { run: string; pack: string; beat: string; takes: Judged[] };

/** One reference a research session chose. The id and the reason are all that is read from a paste. */
export type PastedPick = { source: "openart" | "artic"; id: string; reason: string };
export type JudgedPick = { ok: true; pick: PastedPick } | { ok: false; why: string };
export type PastedPicks = {
  pack: string;
  beat: string;
  clip: string;
  searches: string[];
  picks: JudgedPick[];
};

const TAKES_MAX = 40;
const PICKS_MAX = 20;
const NOTE_MAX = 200;
const NAME_MAX = 40;
export const RUN = /^[a-z0-9]{12,40}$/;

const refuse = (why: string): never => {
  throw new GfError("GF_PASTE", why);
};
const words = (value: unknown, most: number): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= most;
const others = (value: object, names: readonly string[]) =>
  Object.keys(value).filter((name) => !names.includes(name));

/** The one JSON object around `mark`, wherever it stands in the text. */
function blockIn(text: string, mark: string): unknown {
  const at = text.lastIndexOf(`"${mark}"`);
  const start = at < 0 ? -1 : text.lastIndexOf("{", at);
  if (start < 0) return undefined;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch (error) {
        return refuse(
          `The block is damaged: ${error instanceof Error ? error.message : "it is not JSON"}. Copy it from T3 again.`,
        );
      }
    }
  }
  return refuse("The block is cut short: its last bracket is missing. Copy all of it from T3.");
}

const isImage = (value: unknown): value is StackImage =>
  isObject(value) && words(value.name, NAME_MAX) && words(value.file, 500);

function filesOf(take: Record<string, unknown>): TakeFiles | string {
  const given = ["file", "files", "parts", "image"].filter((name) => name in take);
  if (given.length !== 1) return "A take needs exactly one of “file”, “files”, “parts” or “image”.";
  const { file, files, parts, image } = take;
  switch (given[0]) {
    case "file":
      return words(file, 500) ? { is: "file", file } : "“file” does not name a file.";
    case "files": {
      if (!Array.isArray(files) || files.length < 3 || files.length > 4)
        return "A stack has 3 or 4 images.";
      for (const item of files) {
        if (!isImage(item)) return "Each image of a stack needs a name and a file.";
        const more = others(item, ["name", "file", "travel", "drift", "ground", "foot"]);
        if (more.length > 0) return `“${more[0]}” does not belong in an image of a stack.`;
        for (const share of [item.travel, item.drift])
          if (share !== undefined && !(typeof share === "number" && share >= 0 && share <= 1))
            return `“${item.name}” has a travel or drift that is not a share of the picture.`;
        if (
          item.foot !== undefined &&
          !(typeof item.foot === "number" && item.foot >= 0 && item.foot <= 1)
        )
          return `“${item.name}” has a foot that is not a height from 0 to 1.`;
        if (item.ground !== undefined && !groundSchema.safeParse(item.ground).success)
          return `“${item.name}” has a ground without its top, far and near as shares of the picture.`;
      }
      if (new Set(files.map((item) => item.name)).size < files.length)
        return "Two images of the stack have the same name.";
      return { is: "stack", files: files as StackImage[] };
    }
    case "parts": {
      if (!Array.isArray(parts) || parts.length === 0) return "“parts” is empty.";
      const read: { part: string; file: string }[] = [];
      for (const item of parts) {
        if (!isObject(item) || !words(item.part, 20) || !words(item.file, 500))
          return "Each part needs its letter and a file.";
        const more = others(item, ["part", "file"]);
        // Words that came back changed must never replace the story's own.
        if (more.length > 0)
          return `“${more[0]}” does not belong in a part. A block names only which part a file is.`;
        read.push({ part: item.part, file: item.file });
      }
      if (new Set(read.map(({ part }) => part)).size < read.length)
        return "Two recordings are for the same part.";
      return { is: "parts", parts: read };
    }
    default:
      return isImage(image) && others(image, ["name", "file"]).length === 0
        ? { is: "image", image: { name: image.name, file: image.file } }
        : "“image” needs the image's name and a file.";
  }
}

function judge(value: unknown, clip: string | undefined): Judged {
  if (!isObject(value)) return { ok: false, clip, why: "This take is not an object." };
  const own = value.clip === undefined ? clip : value.clip;
  if (!words(own, 200)) return { ok: false, why: "This take does not say which piece it is for." };
  const no = (why: string): Judged => ({ ok: false, clip: own, why });
  const more = others(value, ["clip", "file", "files", "parts", "image", "model", "note"]);
  if (more.length > 0) return no(`“${more[0]}” does not belong in a take.`);
  if (!words(value.model, 100)) return no("It does not say which model made it.");
  if (!words(value.note, NOTE_MAX)) return no(`Its note must be 1 to ${NOTE_MAX} characters.`);
  const files = filesOf(value);
  return typeof files === "string"
    ? no(files)
    : { ok: true, take: { clip: own, model: value.model, note: value.note.trim(), ...files } };
}

/** The takes in what was pasted: the block alone, or a whole answer with the block in it. */
export function readTakes(text: string): Pasted {
  const block = blockIn(text, "artdesignTakes");
  if (block === undefined) {
    if (text.includes('"artdesignPicks"'))
      refuse("This block holds picks from research. Paste it under Research.");
    refuse("There is no block of takes in this. Copy the block T3 prints at the end.");
  }
  if (!isObject(block)) return refuse("The block is not a JSON object.");
  if (block.artdesignTakes !== 1)
    refuse("This block is of a kind this ArtDesign does not know. Update ArtDesign or the skill.");
  const { run, pack, beat, clip, takes } = block;
  if (!words(run, 40) || !RUN.test(run))
    return refuse("The block does not say which prompt it answers. Copy a new prompt and run it.");
  if (!words(pack, 200) || !words(beat, 200))
    return refuse("The block does not say which pack and beat it is for.");
  if (clip !== undefined && !words(clip, 200)) refuse("The block's “clip” is not a name.");
  const more = others(block, ["artdesignTakes", "run", "pack", "beat", "clip", "takes"]);
  if (more.length > 0) refuse(`“${more[0]}” does not belong in the block.`);
  if (!Array.isArray(takes) || takes.length === 0) return refuse("There are no takes in it.");
  if (takes.length > TAKES_MAX) refuse(`The block holds more than ${TAKES_MAX} takes.`);
  return { run, pack, beat, takes: takes.map((take) => judge(take, clip as string | undefined)) };
}

function judgePick(value: unknown): JudgedPick {
  if (!isObject(value)) return { ok: false, why: "This pick is not an object." };
  const { source, id, reason } = value;
  if (source !== "openart" && source !== "artic")
    return { ok: false, why: "It does not say whether it is from open art or a museum." };
  if (typeof id !== "string" || !/^\d{1,12}$/.test(id))
    return { ok: false, why: "Its id is not one GameFoundry uses." };
  // One line of plain text: a reason is only ever shown as words.
  const said = words(reason, 1000) ? reason.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim() : "";
  return { ok: true, pick: { source, id, reason: said.slice(0, NOTE_MAX) } };
}

/** The picks in what was pasted. A broken pick is named, and the good ones beside it still count. */
export function readPicks(text: string): PastedPicks {
  const block = blockIn(text, "artdesignPicks");
  if (block === undefined) {
    if (text.includes('"artdesignTakes"')) refuse("This block holds takes. Paste it under Make.");
    refuse("There is no block of picks in this. Copy the block T3 prints at the end.");
  }
  if (!isObject(block)) return refuse("The block is not a JSON object.");
  if (block.artdesignPicks !== 1)
    refuse("This block is of a kind this ArtDesign does not know. Update ArtDesign or the skill.");
  const { pack, beat, clip, searches, picks } = block;
  if (!words(pack, 200) || !words(beat, 200) || !words(clip, 200))
    return refuse("The block does not say which pack, beat and piece it is for.");
  if (!Array.isArray(picks) || picks.length === 0) return refuse("There are no picks in it.");
  if (picks.length > PICKS_MAX) refuse(`The block holds more than ${PICKS_MAX} picks.`);
  return {
    pack,
    beat,
    clip,
    searches: (Array.isArray(searches) ? searches : [])
      .filter((item): item is string => words(item, 100))
      .slice(0, 12),
    picks: picks.map(judgePick),
  };
}
