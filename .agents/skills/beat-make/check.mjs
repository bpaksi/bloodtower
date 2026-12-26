#!/usr/bin/env node
// Checks the block that goes back to ArtDesign from the beat-make skill (#1302, format of #1301), and
// the files it names. Prints the block only when both are right.
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const WIDTH = 1920;
const HEIGHT = 1080;
const NOTE_MAX = 200;
const NAME_MAX = 40;
const TAKES_MAX = 40;
/** The same limits as ArtDesign, so nothing passes here that is refused there. */
const PICTURE_MAX = 16 * 1024 * 1024;
const SOUND_MAX = 50 * 1024 * 1024;
const RUN = /^[a-z0-9]{12,40}$/;
const TRAVEL_MAX = 0.35;
const DRIFTING_TRAVEL_MAX = 0.25;
const DRIFT_MAX = 0.1;

/** A reason the author can read. */
export class Refusal extends Error {}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value, most) =>
  typeof value === "string" && value.trim() !== "" && value.length <= most;
const extras = (value, names) => Object.keys(value).filter((name) => !names.includes(name));

/** What is wrong with the block itself, in words. */
export function shapeProblems(block) {
  if (!isObject(block)) return ["The block must be one JSON object."];
  const problems = [];
  if (block.artdesignTakes !== 1) problems.push('"artdesignTakes" must be 1.');
  if (!RUN.test(block.run ?? "")) problems.push('"run" is missing. Copy it from the prompt.');
  for (const name of ["pack", "beat"])
    if (!words(block[name], 200)) problems.push(`"${name}" is missing. Copy it from the prompt.`);
  if (block.clip !== undefined && !words(block.clip, 200)) problems.push('"clip" is not a name.');
  for (const name of extras(block, ["artdesignTakes", "run", "pack", "beat", "clip", "takes"]))
    problems.push(`"${name}" does not belong in the block.`);
  if (!Array.isArray(block.takes) || !block.takes.length || block.takes.length > TAKES_MAX)
    return [...problems, `"takes" must hold 1 to ${TAKES_MAX} takes.`];
  for (const [index, take] of block.takes.entries())
    problems.push(
      ...takeProblems(take, block.clip).map((problem) => `Take ${index + 1}: ${problem}`),
    );
  return problems;
}

const KINDS = ["file", "files", "parts", "image"];

function takeProblems(take, clip) {
  if (!isObject(take)) return ["it must be an object."];
  const problems = extras(take, ["clip", ...KINDS, "model", "note"]).map(
    (name) => `"${name}" does not belong in a take.`,
  );
  if (!words(take.clip ?? clip, 200))
    problems.push('"clip" is missing. Copy it from the prompt, for the piece this take is for.');
  if (!words(take.model, 100)) problems.push('"model" must say what made it.');
  if (!words(take.note, NOTE_MAX) || /[\r\n]/.test(take.note))
    problems.push(`"note" must be one line, up to ${NOTE_MAX} characters.`);
  if (KINDS.filter((kind) => kind in take).length !== 1)
    problems.push('it needs exactly one of "file", "files", "parts" or "image".');
  else if ("file" in take) {
    if (!words(take.file, 500)) problems.push('"file" must be a path in the results folder.');
  } else if ("image" in take) {
    const { image } = take;
    if (!isObject(image) || !words(image.name, NAME_MAX) || !words(image.file, 500))
      problems.push('"image" needs the "name" the stack has for it and a "file".');
    else if (extras(image, ["name", "file"]).length)
      problems.push('"image" holds only a "name" and a "file".');
  } else if ("parts" in take) problems.push(...partProblems(take.parts));
  else if (!Array.isArray(take.files) || take.files.length < 3 || take.files.length > 4)
    problems.push("a stack has 3 or 4 images.");
  else problems.push(...stackProblems(take.files));
  return problems;
}

/** A line spoken in parts: which part each recording is, and nothing about its words or speaker. */
function partProblems(parts) {
  if (!Array.isArray(parts) || !parts.length) return ['"parts" must hold the recorded parts.'];
  const problems = [];
  for (const [index, part] of parts.entries()) {
    if (!isObject(part) || !words(part.part, 20) || !words(part.file, 500))
      problems.push(`part ${index + 1} needs its "part" letter from the prompt and a "file".`);
    else
      for (const name of extras(part, ["part", "file"]))
        problems.push(`"${name}" does not belong in part ${index + 1}.`);
  }
  if (new Set(parts.map((part) => part?.part)).size !== parts.length)
    problems.push("two recordings are for the same part.");
  return problems;
}

function stackProblems(files) {
  const problems = [];
  for (const [index, image] of files.entries()) {
    const at = `image ${index + 1}`;
    if (!isObject(image) || !words(image.file, 500) || !words(image.name, NAME_MAX)) {
      problems.push(`${at} needs a "name" and a "file".`);
      continue;
    }
    for (const name of extras(image, ["name", "file", "travel", "drift", "ground", "foot"]))
      problems.push(`"${name}" does not belong in ${at}.`);
    const { travel, drift } = image;
    const most = drift ? DRIFTING_TRAVEL_MAX : TRAVEL_MAX;
    if (travel !== undefined && !(typeof travel === "number" && travel >= 0 && travel <= most))
      problems.push(`${at}: "travel" must be 0 to ${most}.`);
    if (drift !== undefined && !(typeof drift === "number" && drift >= 0 && drift <= DRIFT_MAX))
      problems.push(`${at}: "drift" must be 0 to ${DRIFT_MAX}.`);
    problems.push(...rootProblems(image, files).map((problem) => `${at}: ${problem}`));
  }
  if (new Set(files.map((image) => image?.name)).size !== files.length)
    problems.push("two images have the same name.");
  return problems;
}

const share = (value, most) => typeof value === "number" && value >= 0 && value <= most;

/** The ground, and what stands on it (ST-7 and ST-8 of the pack). Their travel is worked out. */
function rootProblems(image, files) {
  const { ground, foot, travel, drift } = image;
  if (ground === undefined && foot === undefined) return [];
  const problems = [];
  if (ground !== undefined && foot !== undefined) problems.push("the ground has no foot.");
  if (travel !== undefined)
    problems.push('leave "travel" out. The pack works it out from the ground.');
  if (drift) problems.push('it is rooted, so it has no "drift".');
  if (foot !== undefined && !share(foot, 1)) problems.push('"foot" must be a height from 0 to 1.');
  const first = files.find((other) => other?.ground !== undefined);
  if (foot !== undefined && !first) problems.push("it has a foot, and no image is the ground.");
  if (ground === undefined) return problems;
  if (first !== image) problems.push("it is a second ground, and a stack has one.");
  if (
    !isObject(ground) ||
    extras(ground, ["top", "far", "near"]).length ||
    !share(ground.top, 0.99) ||
    !share(ground.far, TRAVEL_MAX) ||
    !share(ground.near, TRAVEL_MAX)
  )
    problems.push(`"ground" needs "top" 0 to 0.99, and "far" and "near" 0 to ${TRAVEL_MAX}.`);
  else if (ground.far > ground.near)
    problems.push('"far" is more than "near", and ground does the opposite.');
  return problems;
}

/** Size and transparency of a PNG or WebP, or that it is a sound, from its first bytes. */
export function kindOf(bytes) {
  const text = (from, to) => bytes.toString("latin1", from, to);
  if (bytes.length >= 33 && text(1, 4) === "PNG" && text(12, 16) === "IHDR")
    return {
      type: "image",
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
      clear: bytes[25] === 4 || bytes[25] === 6 || bytes.includes("tRNS", 33, "latin1"),
    };
  if (bytes.length >= 30 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") {
    const chunk = text(12, 16);
    if (chunk === "VP8X")
      return {
        type: "image",
        width: bytes.readUIntLE(24, 3) + 1,
        height: bytes.readUIntLE(27, 3) + 1,
        clear: (bytes[20] & 0x10) !== 0,
      };
    if (chunk === "VP8L") {
      const bits = bytes.readUInt32LE(21);
      return {
        type: "image",
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
        clear: ((bits >>> 28) & 1) === 1,
      };
    }
    if (chunk === "VP8 ")
      return {
        type: "image",
        width: bytes.readUInt16LE(26) & 0x3fff,
        height: bytes.readUInt16LE(28) & 0x3fff,
        clear: false,
      };
  }
  if (bytes.length >= 12 && text(0, 4) === "RIFF" && text(8, 12) === "WAVE")
    return { type: "sound" };
  if (bytes.length >= 3 && (text(0, 3) === "ID3" || (bytes[0] === 0xff && bytes[1] >= 0xe0)))
    return { type: "sound" };
  return undefined;
}

/** A file inside the results folder, read. A link is refused, even to something inside. */
async function readInside(folder, file) {
  if (isAbsolute(file)) throw new Refusal(`${file}: name it from the results folder.`);
  const path = resolve(folder, file);
  if (!path.startsWith(folder + sep)) throw new Refusal(`${file} is outside the results folder.`);
  try {
    if ((await realpath(path)) !== path) throw new Refusal(`${file} is a link.`);
    const { size } = await stat(path);
    if (size > SOUND_MAX) throw new Refusal(`${file} is over ${SOUND_MAX / 1024 / 1024} MB.`);
    return await readFile(path);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`${file} cannot be read (${error.code}).`);
  }
}

async function fileProblems(folder, take) {
  const problems = [];
  const images = take.files ?? take.parts ?? [take.image ?? { file: take.file }];
  const wanted = take.files || take.image ? "a PNG or WebP" : take.parts ? "a sound" : undefined;
  for (const [index, { file }] of images.entries()) {
    let kind;
    let size = 0;
    try {
      const bytes = await readInside(folder, file);
      kind = kindOf(bytes);
      size = bytes.length;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      problems.push(error.message);
      continue;
    }
    if (!kind || (wanted && (kind.type === "sound") !== (wanted === "a sound")))
      problems.push(`${file} is not ${wanted ?? "a picture or sound"}.`);
    else if (kind.type === "image" && size > PICTURE_MAX)
      problems.push(`${file} is over ${PICTURE_MAX / 1024 / 1024} MB.`);
    else if (kind.type === "image" && (kind.width !== WIDTH || kind.height !== HEIGHT))
      problems.push(`${file} is ${kind.width} x ${kind.height}, not ${WIDTH} x ${HEIGHT}.`);
    else if (take.files && index === 0 && kind.clear)
      problems.push(`${file} is the back, so it must be solid.`);
    else if (take.files && index > 0 && !kind.clear)
      problems.push(`${file} has no transparent part, so it would hide what is behind it.`);
  }
  return problems;
}

export async function check(folder, block) {
  const problems = shapeProblems(block);
  if (problems.length) return problems;
  let real;
  try {
    real = await realpath(folder);
  } catch (error) {
    return [`The results folder cannot be read (${error.code}).`];
  }
  for (const take of block.takes) problems.push(...(await fileProblems(real, take)));
  return problems;
}

export async function main(args) {
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { folder: { type: "string" } },
    });
    if (!values.folder || positionals.length !== 1)
      throw new Refusal("Use: check.mjs --folder <results folder> <block.json>");
    let block;
    try {
      block = JSON.parse(await readFile(positionals[0], "utf8"));
    } catch (error) {
      throw new Refusal(`The block cannot be read: ${error.message}`);
    }
    const problems = await check(values.folder, block);
    if (problems.length) throw new Refusal(problems.join("\n"));
    console.log(JSON.stringify(block, null, 2));
    return 0;
  } catch (error) {
    if (!(error instanceof Refusal) && !String(error.code).startsWith("ERR_PARSE_ARGS"))
      throw error;
    console.error(`check: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main(process.argv.slice(2));
