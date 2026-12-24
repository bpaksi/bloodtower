#!/usr/bin/env node
// GameFoundry's open art for the beat-research skill (#1308): search it, fetch previews to look at,
// and check the block that goes back to ArtDesign. It only reads, and only the paths in `PATHS`: the
// reference library must never reach an AI provider.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const PATHS = {
  search: "/api/art/search",
  item: (id) => `/api/art/assets/${id}`,
};

/** What each kind of piece may be: the catalog types to search, and the modalities to accept. */
export const KINDS = {
  picture: { types: ["2D Art", "Concept Art", "Texture"], modalities: ["image"] },
  ambience: { types: ["Sound Effect", "Music"], modalities: ["sfx", "audio"] },
  effects: { types: ["Sound Effect"], modalities: ["sfx"] },
  music: { types: ["Music"], modalities: ["audio"] },
};
const SOURCES = ["openart", "artic"];
const MOST = 8;
const REASON_MAX = 200;
const LOOK_MOST = 16;
const PREVIEW_MAX = 8 * 1024 * 1024;
const PREVIEW_HOST = "opengameart.org";
const WAIT_MS = 15_000;

/** A reason the author can read. */
export class Refusal extends Error {}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value) => typeof value === "string" && value.trim() !== "";
/** One line of plain text, so a title cannot break the list it is printed in. */
const line = (value, most) =>
  String(value ?? "")
    .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
    .trim()
    .slice(0, most);

export function addressOf(at) {
  let url;
  try {
    url = new URL(at);
  } catch {
    throw new Refusal(`"${at}" is not an address. Copy GameFoundry's address from the prompt.`);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Refusal(`"${url.protocol}//…" is not an address this can use.`);
  return url.origin;
}

/** GET one of `PATHS`. `undefined` is "it does not have that". */
async function ask(at, path, fetcher) {
  let response;
  try {
    response = await fetcher(`${addressOf(at)}${path}`, {
      signal: AbortSignal.timeout(WAIT_MS),
      redirect: "error",
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`GameFoundry is not answering at ${addressOf(at)}.`, { cause: error });
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Refusal(`GameFoundry answered with an error (${response.status}).`);
  try {
    return await response.json();
  } catch (error) {
    throw new Refusal("GameFoundry sent an answer that cannot be read.", { cause: error });
  }
}

const kindOf = (name) => {
  if (!Object.hasOwn(KINDS, name ?? ""))
    throw new Refusal(`--kind must be ${Object.keys(KINDS).join(", ")}.`);
  return KINDS[name];
};

/** Search every word list at once. Each piece comes back once, the searches taking turns. */
export async function find({ at, kind, queries, limit = 6, fetcher = fetch }) {
  const { types } = kindOf(kind);
  const asked = [...new Set(queries.map((query) => query.trim()).filter(Boolean))];
  if (asked.length === 0) throw new Refusal("Give at least one search.");
  const lists = await Promise.all(
    asked.flatMap((q) =>
      types.map(async (type) => {
        const found = await ask(
          at,
          `${PATHS.search}?${new URLSearchParams({ q, type, limit })}`,
          fetcher,
        );
        if (!Array.isArray(found?.items))
          throw new Refusal("GameFoundry sent a search answer that cannot be used.");
        return found.items.filter(isObject).map((item) => ({ ...item, foundBy: q }));
      }),
    ),
  );
  const seen = new Map();
  for (let i = 0; i < limit; i += 1)
    for (const list of lists)
      if (list[i] !== undefined && !seen.has(list[i].id)) seen.set(list[i].id, list[i]);
  return [...seen.values()];
}

/** One search result as a line to read. */
export const describe = (item) =>
  [
    item.id,
    line(item.title, 80),
    line(item.artType, 20),
    (item.licenses ?? []).map((name) => line(name, 20)).join("/"),
    (item.files ?? [])
      .slice(0, 3)
      .map((file) => `${line(file.name, 40)} ${line(file.size, 12)}`)
      .join(", "),
    `tags: ${(item.tags ?? [])
      .slice(0, 8)
      .map((tag) => line(tag, 24))
      .join(", ")}`,
    line(item.description, 160),
  ].join(" | ");

const TYPES = [
  [".png", (b) => b.readUInt32BE(0) === 0x89504e47],
  [".jpg", (b) => b.readUInt16BE(0) === 0xffd8],
  [".gif", (b) => b.toString("latin1", 0, 4) === "GIF8"],
  [".webp", (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP"],
];

async function preview(at, id, dir, fetcher) {
  if (!/^\d{1,12}$/.test(id)) return { id, why: "not an id" };
  const item = await ask(at, PATHS.item(id), fetcher);
  if (item === undefined) return { id, why: "GameFoundry does not have it" };
  const url = (item.previewUrls ?? []).find((link) => {
    try {
      const { protocol, hostname } = new URL(link);
      return (
        protocol === "https:" &&
        (hostname === PREVIEW_HOST || hostname.endsWith(`.${PREVIEW_HOST}`))
      );
    } catch {
      return false;
    }
  });
  if (url === undefined) return { id, why: "it has no preview" };
  try {
    const response = await fetcher(url, {
      signal: AbortSignal.timeout(WAIT_MS),
      redirect: "error",
    });
    if (!response.ok) return { id, why: `its preview answered ${response.status}` };
    if (Number(response.headers.get("content-length") ?? 0) > PREVIEW_MAX)
      return { id, why: "its preview is too big" };
    const bytes = Buffer.from(await response.arrayBuffer());
    const type = bytes.length > 12 && TYPES.find(([, is]) => is(bytes))?.[0];
    if (!type || bytes.length > PREVIEW_MAX) return { id, why: "its preview is not a picture" };
    const file = join(dir, `${id}${type}`);
    await writeFile(file, bytes);
    return { id, title: line(item.title, 80), file };
  } catch (error) {
    return { id, why: `its preview could not be fetched (${line(error?.message, 80)})` };
  }
}

/** Save previews to a new temporary folder. One that fails says why and leaves the rest. */
export async function look({ at, ids, fetcher = fetch }) {
  if (ids.length === 0 || ids.length > LOOK_MOST)
    throw new Refusal(`Look at 1 to ${LOOK_MOST} pieces at a time.`);
  const dir = await mkdtemp(join(tmpdir(), "beat-research-"));
  return Promise.all([...new Set(ids)].map((id) => preview(at, id, dir, fetcher)));
}

/** What is wrong with a block's shape, in words. */
export function shapeProblems(block) {
  if (!isObject(block)) return ["The block must be one JSON object."];
  const problems = [];
  const only = (value, allowed, where) => {
    for (const key of Object.keys(value))
      if (!allowed.includes(key))
        problems.push(`${where} has a field ArtDesign does not know: "${line(key, 40)}".`);
  };
  only(block, ["artdesignPicks", "pack", "beat", "clip", "searches", "picks"], "The block");
  if (block.artdesignPicks !== 1) problems.push('"artdesignPicks" must be 1.');
  for (const name of ["pack", "beat", "clip"])
    if (!words(block[name])) problems.push(`"${name}" is missing. Copy it from the prompt.`);
  if (!Array.isArray(block.searches) || block.searches.length === 0 || !block.searches.every(words))
    problems.push('"searches" must list the words you searched for.');
  if (!Array.isArray(block.picks) || block.picks.length === 0 || block.picks.length > MOST) {
    problems.push(`"picks" must list 1 to ${MOST} pieces.`);
    return problems;
  }
  const seen = new Set();
  block.picks.forEach((pick, index) => {
    const where = `Pick ${index + 1}`;
    if (!isObject(pick)) {
      problems.push(`${where} must be an object.`);
      return;
    }
    only(pick, ["source", "id", "reason"], where);
    if (!SOURCES.includes(pick.source))
      problems.push(
        `${where}: "${line(pick.source, 40)}" is not a source. Use ${SOURCES.join(" or ")}.`,
      );
    if (typeof pick.id !== "string" || !/^\d{1,12}$/.test(pick.id))
      problems.push(`${where}: "id" must be the number from the search, as text.`);
    if (
      !words(pick.reason) ||
      pick.reason.length > REASON_MAX ||
      line(pick.reason, REASON_MAX) !== pick.reason.trim()
    )
      problems.push(`${where}: "reason" must be one line of at most ${REASON_MAX} characters.`);
    const name = `${pick.source} ${pick.id}`;
    if (seen.has(name)) problems.push(`${where}: ${name} is there twice.`);
    seen.add(name);
  });
  return problems;
}

/** Everything wrong with a block. Asks GameFoundry for every id, so a made-up one never passes. */
export async function problemsOf({ at, kind, block, fetcher = fetch }) {
  const { modalities } = kindOf(kind);
  const shape = shapeProblems(block);
  if (shape.length > 0) return shape;
  const found = await Promise.all(
    block.picks.map(async ({ source, id }, index) => {
      const where = `Pick ${index + 1}`;
      // Museums have no address in GameFoundry yet (bpaksi/gamefoundry#23).
      if (source === "artic") return `${where}: GameFoundry has no museums yet. Use open art.`;
      const item = await ask(at, PATHS.item(id), fetcher);
      if (item === undefined || String(item.id) !== id)
        return `${where}: GameFoundry does not have ${source} ${id}.`;
      if (!modalities.includes(item.modality))
        return `${where}: ${source} ${id} is ${line(item.artType, 20)}, not for ${kind}.`;
      return undefined;
    }),
  );
  return found.filter((problem) => problem !== undefined);
}

function parse(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { at: { type: "string" }, kind: { type: "string" } },
    });
    const [command, ...given] = positionals;
    return { command, given, ...values };
  } catch (error) {
    throw new Refusal(line(error?.message, 200), { cause: error });
  }
}

export async function main(argv, { fetcher = fetch, out = console.log } = {}) {
  const { command, at, kind, given } = parse(argv);
  if (at === undefined)
    throw new Refusal("--at is missing: GameFoundry's address from the prompt.");
  if (command === "find") {
    const items = await find({ at, kind, queries: given, fetcher });
    if (items.length === 0) out("Nothing found. Try other words.");
    for (const item of items) out(describe(item));
  } else if (command === "look") {
    for (const seen of await look({ at, ids: given, fetcher }))
      out(
        seen.file
          ? `${seen.id} | ${seen.title} | ${seen.file}`
          : `${seen.id} | cannot look: ${seen.why}`,
      );
  } else if (command === "check") {
    let block;
    try {
      block = JSON.parse(await readFile(given[0] ?? "", "utf8"));
    } catch (error) {
      throw new Refusal(`The block cannot be read as JSON: ${line(error?.message, 160)}`, {
        cause: error,
      });
    }
    const problems = await problemsOf({ at, kind, block, fetcher });
    if (problems.length > 0) throw new Refusal(problems.join("\n"));
    out(JSON.stringify(block, null, 1));
  } else throw new Refusal("Use find, look or check.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    // Every failure is said here, and nothing goes to stdout after it: no block without a check.
    console.error(error instanceof Refusal ? error.message : (error?.stack ?? String(error)));
    process.exitCode = 1;
  });
}
