#!/usr/bin/env node
// Paid sounds for the beat-make skill (#1302, #1301): a voice through the google-tts skill, or music and
// ambience from Gemini's Lyria. It says the estimate and sends nothing without --yes, and it never
// sends a request twice. `list` makes several sounds for one yes to one priced list.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const TTS = fileURLToPath(new URL("../google-tts/scripts/generate.mjs", import.meta.url));
const LYRIA = "https://generativelanguage.googleapis.com/v1beta/interactions";
const KEY = "GEMINI_API_KEY";
const WORDS_MAX = 5000;
const WAIT_MS = 300_000;

/** Read from Google's price page on 2026-12-24. Prices change, so the estimate says when. */
const PRICES = {
  "lyria-4": "about $0.10 for one piece, 45 seconds to 5 minutes long",
  "lyria-3.5": "about $0.08 for one piece, up to 3 minutes long",
  "lyria-3-clip-preview": "about $0.04 for one 30 second piece",
  "gemini-3.8-flash-tts": "under $0.03 for each minute of speech",
};
/** The same prices as numbers, in dollars, to add up a list. A voice is priced by the minute. */
const DOLLARS = {
  "lyria-4": 0.1,
  "lyria-3.5": 0.08,
  "lyria-3-clip-preview": 0.04,
  "gemini-3.8-flash-tts": 0.03,
};
/** Slow, grim reading, so the estimate is not too low. */
const WORDS_A_MINUTE = 100;
const DEFAULTS = {
  voice: "gemini-3.8-flash-tts",
  music: "lyria-4",
  ambience: "lyria-4",
};

export const CHARGE = {
  none: "Nothing was sent, so nothing was charged.",
  refused: "The provider refused it, so it should not be charged.",
  maybe: "It was sent and no usable answer came back, so it may have been charged.",
  made: "It was made, so it was charged.",
};

/** A reason the author can read, always with what it may have cost. */
export class Refusal extends Error {
  constructor(message, charge = CHARGE.none) {
    super(`${message} ${charge}`);
    this.charge = charge;
  }
}

export function estimateOf(kind, model) {
  const price = PRICES[model];
  return price
    ? `Estimate for one ${kind} with ${model}: ${price}. Price read on 2026-12-24.`
    : `One ${kind} with ${model}: the price of this model is not known.`;
}

/** What the voice skill is started with. No retries: a second try could be a second charge. */
export function voiceCommand({ wordsFile, out, model, voice, style }) {
  const command = [TTS, "--input", wordsFile, "--out", out, "--model", model, "--max-retries", "0"];
  if (voice) command.push("--voice", voice);
  if (style) command.push("--style", style);
  return command;
}

function runNode(command) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, command, { stdio: ["ignore", "ignore", "pipe"] });
    let errors = "";
    child.stderr.setEncoding("utf8").on("data", (text) => {
      errors += text;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, errors: errors.trim() }));
  });
}

/** What a failed voice may have cost, from the voice skill's exit code and words. */
export function voiceCharge(code, errors) {
  if (code === 1 || code === 2) return CHARGE.none;
  if (code === 4) return CHARGE.made;
  if (/ENOTFOUND|ECONNREFUSED/.test(errors)) return CHARGE.none;
  if (/API rejected request|too large \(413\)|Rate limit \(429/.test(errors)) return CHARGE.refused;
  return CHARGE.maybe;
}

async function makeVoice(request, run) {
  const out = await freeName(request.out, request.name ?? "voice", "wav");
  const { code, errors } = await run(voiceCommand({ ...request, out }));
  if (code !== 0) throw new Refusal(`The voice failed: ${errors}`, voiceCharge(code, errors));
  return out;
}

/** The kind of sound from its first bytes, whatever the answer calls it. */
export function soundType(bytes) {
  if (bytes.length < 1000) return undefined;
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE")
    return "wav";
  if (bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && bytes[1] >= 0xe0))
    return "mp3";
  return undefined;
}

export function soundIn(answer) {
  const steps = Array.isArray(answer?.steps) ? answer.steps : [];
  return steps
    .filter((step) => step?.type === "model_output" && Array.isArray(step.content))
    .flatMap((step) => step.content)
    .find((part) => part?.type === "audio" && typeof part.data === "string")?.data;
}

async function makeMusic({ kind, words, model, out, key, name = kind }, fetcher) {
  let response;
  let text;
  try {
    response = await fetcher(LYRIA, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "Api-Revision": "2026-05-20",
        "x-goog-api-key": key,
      },
      body: JSON.stringify({ model, input: `${words}\n\nInstrumental only, no vocals.` }),
      signal: AbortSignal.timeout(WAIT_MS),
    });
    text = await response.text();
  } catch (error) {
    const reason = error.cause?.code ?? error.name;
    const unsent = ["ENOTFOUND", "ECONNREFUSED"].includes(reason);
    throw new Refusal(
      `The ${kind} failed: no answer (${reason}).`,
      unsent ? CHARGE.none : CHARGE.maybe,
    );
  }
  if (!response.ok) {
    const refused = response.status >= 400 && response.status < 500 && response.status !== 408;
    const said = text.split(key).join("[key]").slice(0, 300);
    throw new Refusal(
      `The ${kind} failed with ${response.status}: ${said}`,
      refused ? CHARGE.refused : CHARGE.maybe,
    );
  }
  let data;
  try {
    data = soundIn(JSON.parse(text));
  } catch (error) {
    throw new Refusal(`The ${kind} answer is not JSON (${error.name}).`, CHARGE.maybe);
  }
  if (!data) throw new Refusal(`The ${kind} answer has no sound in it.`, CHARGE.maybe);
  const bytes = Buffer.from(data, "base64");
  const type = soundType(bytes);
  if (!type) throw new Refusal(`The ${kind} answer is not a WAV or MP3.`, CHARGE.made);
  try {
    const file = await freeName(out, name, type);
    const handle = await open(file, "wx");
    await handle.writeFile(bytes).finally(() => handle.close());
    return file;
  } catch (error) {
    throw new Refusal(`The ${kind} could not be saved (${error.code}).`, CHARGE.made);
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** The next free name, so a second take never replaces the first. */
async function freeName(folder, kind, type) {
  for (let number = 1; ; number += 1) {
    const path = join(folder, `${kind}-${number}.${type}`);
    if (!(await exists(path))) return path;
  }
}

// Several sounds for one yes.

const LIST_MAX = 40;
const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** What one sound of a list may cost, or undefined when its price is not known. */
export function dollarsOf({ kind, model, words }) {
  const price = DOLLARS[model];
  if (price === undefined || kind !== "voice") return price;
  return price * Math.max(1, Math.ceil(words.split(/\s+/).length / WORDS_A_MINUTE));
}

async function readList(path) {
  let list;
  try {
    list = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Refusal(`The list cannot be read (${error.code ?? error.name}).`);
  }
  if (!Array.isArray(list) || !list.length || list.length > LIST_MAX)
    throw new Refusal(`The list must hold 1 to ${LIST_MAX} sounds.`);
  const items = list.map((item, index) => {
    const at = `Sound ${index + 1}`;
    const { name, kind, words, voice, style, model, ...more } = item ?? {};
    if (Object.keys(more).length)
      throw new Refusal(`${at}: "${Object.keys(more)[0]}" does not belong in a list.`);
    if (typeof name !== "string" || !NAME.test(name))
      throw new Refusal(`${at} needs a "name" of small letters, digits and dashes.`);
    if (!Object.hasOwn(DEFAULTS, kind ?? "")) throw new Refusal(`${name}: "kind" is wrong.`);
    if (typeof words !== "string" || !words.trim()) throw new Refusal(`${name} has no words.`);
    if (words.length > WORDS_MAX)
      throw new Refusal(`${name}: the words are over ${WORDS_MAX} characters.`);
    for (const value of [voice, style, model])
      if (value !== undefined && typeof value !== "string")
        throw new Refusal(`${name}: its voice, style and model are words.`);
    return { name, kind, words: words.trim(), voice, style, model: model ?? DEFAULTS[kind] };
  });
  if (new Set(items.map((item) => item.name)).size < items.length)
    throw new Refusal("Two sounds in the list have the same name.");
  return items;
}

const marker = (out, name, kind) => join(out, `${name}.${kind}`);

/** Where a sound of the list stands: to make, made, or sent with no answer noted. */
async function standing(out, { name }) {
  if (await exists(marker(out, name, "done"))) return "made";
  return (await exists(marker(out, name, "started"))) ? "unsure" : "ready";
}

/** The word a yes has to carry. Any change to what would be made or sent is another list. */
export const listCode = (items) =>
  createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 8);

const lineOf = (item) => {
  const dollars = dollarsOf(item);
  const price = dollars === undefined ? "price not known" : `about $${dollars.toFixed(2)}`;
  const words = item.words.length > 60 ? `${item.words.slice(0, 60)}…` : item.words;
  return `- ${item.name}: ${item.kind} with ${item.model}, ${price}. ${words}`;
};

const madeBefore = (made) => (made.length ? `Made before that: ${made.join(", ")}. ` : "");

async function makeList({ list, out, yes }, { key, fetcher, run }) {
  const items = await readList(list);
  const at = [];
  for (const item of items) at.push(await standing(out, item));
  const ready = items.filter((_, index) => at[index] === "ready");
  const told = [];
  for (const [index, { name }] of items.entries()) {
    if (at[index] === "made") told.push(`${name} is made already. For another take, name it anew.`);
    if (at[index] === "unsure")
      told.push(
        `${name} was sent before and no answer was noted, so it may have been charged. It is left out. To pay for it again, ask about it alone and give it a new name.`,
      );
  }
  if (!ready.length) return [...told, "Nothing is left to make."].join("\n");
  const code = listCode(ready);
  const costs = ready.map(dollarsOf);
  const total = costs.includes(undefined)
    ? "The total is not known."
    : `Total: about $${costs.reduce((sum, cost) => sum + cost, 0).toFixed(2)}. Prices read on 2026-12-24.`;
  const priced = [...told, ...ready.map(lineOf), total];
  if (yes === undefined)
    return [
      ...priced,
      `Nothing was sent. Once the author says yes to exactly this list, run it again with --yes ${code}.`,
    ].join("\n");
  if (yes !== code)
    throw new Refusal(
      "That yes was for another list. Show the author this one and ask again: run it without --yes.",
    );
  const made = [];
  for (const item of ready) {
    const { name, kind, words } = item;
    const wordsFile = join(out, `${name}.txt`);
    const started = marker(out, name, "started");
    try {
      // Noted before it is sent, and only one run can: a second one stops here.
      await writeFile(started, `${JSON.stringify(item)}\n`, { flag: "wx" });
    } catch (error) {
      throw new Refusal(
        `${name} was started by something else (${error.code}). ${madeBefore(made)}It stopped before sending it.`,
      );
    }
    try {
      await writeFile(wordsFile, words);
      const file =
        kind === "voice"
          ? await makeVoice({ ...item, wordsFile, out }, run)
          : await makeMusic({ ...item, out, key }, fetcher);
      await writeFile(marker(out, name, "done"), `${JSON.stringify({ file })}\n`, { flag: "wx" });
      made.push(file);
    } catch (error) {
      const charge = error instanceof Refusal ? error.charge : CHARGE.maybe;
      // Only what surely cost nothing may be asked for again with this name.
      if (charge === CHARGE.none || charge === CHARGE.refused) await rm(started, { force: true });
      if (!(error instanceof Refusal)) throw error;
      error.message = `${name}: ${error.message}\n${madeBefore(made)}It stopped there, and nothing after it was sent.`;
      throw error;
    }
  }
  return [...told, ...made.map((file) => `Made: ${file}`), "Nobody has heard them yet."].join("\n");
}

export async function make(args, { key, fetcher, run }) {
  if (args[0] === "list") {
    const { positionals, values } = parseArgs({
      args: args.slice(1),
      allowPositionals: true,
      options: { list: { type: "string" }, out: { type: "string" }, yes: { type: "string" } },
    });
    if (positionals.length || !values.list || !values.out)
      throw new Refusal("Use: sound.mjs list --list <list.json> --out <results folder>.");
    if (!key) throw new Refusal(`${KEY} is not set in this thread, so nothing can be made.`);
    if (!(await exists(values.out))) throw new Refusal(`There is no folder ${values.out}.`);
    return makeList(values, { key, fetcher, run });
  }
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      words: { type: "string" },
      out: { type: "string" },
      model: { type: "string" },
      voice: { type: "string" },
      style: { type: "string" },
      yes: { type: "boolean", default: false },
    },
  });
  const [kind, ...rest] = positionals;
  if (!Object.hasOwn(DEFAULTS, kind ?? "") || rest.length)
    throw new Refusal("Use: sound.mjs voice|music|ambience --words <file> --out <results folder>.");
  // The key comes first, so nobody says yes to something that cannot run.
  if (!key) throw new Refusal(`${KEY} is not set in this thread, so no ${kind} can be made.`);
  if (!values.words || !values.out) throw new Refusal("--words and --out are both needed.");
  let words;
  try {
    words = (await readFile(values.words, "utf8")).trim();
  } catch (error) {
    throw new Refusal(`The words cannot be read (${error.code}).`);
  }
  if (!words) throw new Refusal("The words are empty.");
  if (words.length > WORDS_MAX) throw new Refusal(`The words are over ${WORDS_MAX} characters.`);
  if (!(await exists(values.out))) throw new Refusal(`There is no folder ${values.out}.`);
  const model = values.model ?? DEFAULTS[kind];
  const estimate = estimateOf(kind, model);
  if (!values.yes)
    return `${estimate}\nNothing was sent. Run it again with --yes once the author says yes.`;
  const { out, voice, style, words: wordsFile } = values;
  const file =
    kind === "voice"
      ? await makeVoice({ wordsFile, out, model, voice, style }, run)
      : await makeMusic({ kind, words, model, out, key }, fetcher);
  return `${estimate}\nMade: ${file}\nNobody has heard it yet.`;
}

export async function main(args, parts = { key: process.env[KEY], fetcher: fetch, run: runNode }) {
  try {
    console.log(await make(args, parts));
    return 0;
  } catch (error) {
    if (!(error instanceof Refusal) && !String(error.code).startsWith("ERR_PARSE_ARGS"))
      throw error;
    console.error(`sound: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main(process.argv.slice(2));
