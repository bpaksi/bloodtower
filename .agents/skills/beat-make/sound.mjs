#!/usr/bin/env node
// One paid sound for the beat-make skill (#1302): a voice through the google-tts skill, or music and
// ambience from Gemini's Lyria. It says the estimate and sends nothing without --yes, and it never
// sends a request twice.
import { spawn } from "node:child_process";
import { open, readFile, stat } from "node:fs/promises";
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
  const out = await freeName(request.out, "voice", "wav");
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

async function makeMusic({ kind, words, model, out, key }, fetcher) {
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
    const file = await freeName(out, kind, type);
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

export async function make(args, { key, fetcher, run }) {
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
