#!/usr/bin/env node
// What `pnpm beat` does not do for /beat-build (#1316): measure what a beat already plays, and write a
// whole beat into the pack in one save. It keeps the lines the pack already has unless `--rewrite`.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { compilerErrors } from "../../../packages/pack-core/src/studio/beat/edit.ts";
import { reachedFrom } from "../../../packages/pack-core/src/studio/beat/report.ts";
import {
  loadStudioPack,
  saveStudioPack,
  soundMs,
} from "../../../packages/pack-core/src/studio/index.ts";

const USAGE = `Usage: node beat.mjs lengths <pack folder> <beat> [--base <folder>]
         how long each sound and voice the beat plays lasts
       node beat.mjs put <pack folder> <beat> <beat.json> [--base <folder>] [--rewrite]
         write the beat: { "context", "style", "timeline", "pieces", "ref" }`;

const FIELDS = ["context", "style", "timeline", "pieces", "ref"];
/** Media goes in with `pnpm beat add`, which measures it and keeps the earlier file. */
const NOT_HERE = ["file", "stack", "status", "rejects", "mouth_map", "parts", "talks"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const own = (object, key) =>
  isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined;
const refuse = (message) => {
  throw new Error(message);
};

/** The beat as this pack writes it. A story never writes to its base. */
function bindingIn(pack, beat) {
  const found = (Array.isArray(pack.raw.beats) ? pack.raw.beats : []).find(({ id }) => id === beat);
  if (found) return found;
  const base = pack.merged.beats.base.some(({ id }) => id === beat);
  return refuse(
    base
      ? `${beat} is a beat of the base pack. A story never writes to its base.`
      : `${pack.source.id} has no beat called ${beat}.`,
  );
}

/** What a timeline's clips name, and what a pool among them draws. */
const namedBy = (pack, timeline) =>
  timeline.clips
    .flatMap((clip) => [clip?.voice, clip?.caption, clip?.ref])
    .filter((ref) => typeof ref === "string")
    .flatMap((ref) => [ref, ...(own(pack.merged.assets, ref)?.refs ?? [])]);

/**
 * The voices and captions that `id` plays and that say something. A timeline shows only what it
 * names. An older beat also shows the caption that rides beside a voice.
 */
const linesOf = (pack, id) => {
  const was = own(pack.merged.assets, id);
  const played = was?.type === "timeline" ? namedBy(pack, was) : reachedFrom(pack, [id]);
  return [...new Set(played)].filter((id) => {
    const asset = own(pack.merged.assets, id);
    return (
      asset?.type === "atomic" &&
      (asset.kind === "voice" || asset.kind === "caption") &&
      (asset.file !== undefined || asset.text !== undefined)
    );
  });
};

export async function lengths(pack, beat) {
  const { pool } = bindingIn(pack, beat);
  const found = [];
  for (const id of reachedFrom(pack, pool.refs)) {
    const asset = own(pack.merged.assets, id);
    if (asset?.type !== "atomic" || !["voice", "ambient", "music", "sfx"].includes(asset.kind))
      continue;
    const line = { id, kind: asset.kind };
    if (asset.file === undefined) found.push({ ...line, ms: null, why: "it has no file" });
    else {
      const file = join(pack.dirs[pack.merged.assetOwner[id]], asset.file);
      try {
        const ms = soundMs(await readFile(file));
        found.push(
          ms === undefined ? { ...line, ms: null, why: "it cannot be read" } : { ...line, ms },
        );
      } catch (error) {
        found.push({ ...line, ms: null, why: error.message });
      }
    }
  }
  return found;
}

/** Write context, style, new pieces and the timeline in one save, or nothing. */
export async function put(opened, beat, given, { rewrite = false } = {}) {
  const pack = { ...opened, raw: structuredClone(opened.raw) };
  if (!isObject(given)) refuse("the beat is not a JSON object.");
  const unknown = Object.keys(given).filter((key) => !FIELDS.includes(key));
  if (unknown.length > 0) refuse(`the beat has no "${unknown.join('", "')}".`);
  const binding = bindingIn(pack, beat);
  const written = [];

  for (const field of ["context", "style"]) {
    if (given[field] === undefined) continue;
    const text = typeof given[field] === "string" ? given[field].trim() : "";
    if (text === "") refuse(`the ${field} has no words.`);
    const there =
      binding[field] ?? (field === "style" ? (pack.raw.style ?? opened.base?.style) : undefined);
    if (there === text) continue;
    if (there) refuse(`the beat has a ${field} already, and it stays the author's.`);
    binding[field] = text;
    written.push(field);
  }

  pack.raw.assets ??= {};
  const assets = pack.raw.assets;
  for (const [id, piece] of Object.entries(given.pieces ?? {})) {
    if (!isObject(piece) || typeof piece.kind !== "string") refuse(`${id} does not say its kind.`);
    const media = NOT_HERE.filter((key) => Object.hasOwn(piece, key));
    if (media.length > 0)
      refuse(`${id} holds "${media.join('", "')}". Put a file in with pnpm beat add.`);
    const there = own(assets, id);
    if (there === undefined && own(pack.merged.assets, id) !== undefined)
      refuse(`${id} is a piece of the base pack. Use another id.`);
    if (there !== undefined && there.kind !== piece.kind)
      refuse(`${id} is a ${there.kind}, not a ${piece.kind}.`);
    const says = there?.kind === "caption" || there?.kind === "voice" ? there.text : undefined;
    if (!rewrite && says !== undefined && piece.text !== undefined && piece.text !== says)
      refuse(`${id} has words already. Give the new line its own id, or pass --rewrite.`);
    if (there === undefined && piece.kind !== "caption" && piece.kind !== "tower_cue")
      refuse(`${id} has no file yet. Add it with pnpm beat add, then its words here.`);
    assets[id] = { ...there, ...piece, type: "atomic" };
    delete assets[id].status;
    written.push(id);
  }

  if (given.timeline !== undefined) {
    const refs = binding.pool.refs;
    if (given.ref === undefined && refs.length > 1)
      refuse(`${beat} draws one of ${refs.join(", ")}. Name the one you mean as "ref".`);
    const at = refs.length === 0 ? 0 : refs.indexOf(given.ref ?? refs[0]);
    if (at < 0) refuse(`${given.ref} is not what ${beat} plays.`);
    const old = refs[at];
    // The beat's own timeline is written again. One that something else plays too is left alone.
    const uses = JSON.stringify(opened.raw).split(JSON.stringify(old ?? "")).length - 1;
    const mine = old !== undefined && own(assets, old)?.type === "timeline" && uses === 2;
    let id = old;
    for (let n = 1; !mine && (n === 1 || own(pack.merged.assets, id) || own(assets, id)); n++)
      id = n === 1 ? `beat.${beat}` : `beat.${beat}~${n}`;
    if (!isObject(given.timeline) || !Array.isArray(given.timeline.clips))
      refuse("the timeline has no clips.");
    // A caption nobody names is not on screen.
    const played = new Set(namedBy(pack, given.timeline));
    const lost = old === undefined ? [] : linesOf(opened, old).filter((line) => !played.has(line));
    if (!rewrite && lost.length > 0)
      refuse(`the timeline leaves out lines the beat plays: ${lost.join(", ")}. Pass --rewrite.`);
    assets[id] = { ...given.timeline, type: "timeline" };
    refs[at] = id;
    written.push(id);
  } else if (given.ref !== undefined)
    refuse(`"ref" says where a timeline goes, and there is none.`);

  const key = (item) => `${item.rule} ${item.path} ${item.message}`;
  const before = new Set((await compilerErrors(opened, opened.raw)).map(key));
  const fresh = (await compilerErrors(pack, pack.raw)).filter((item) => !before.has(key(item)));
  if (fresh.length > 0)
    refuse(
      `the compiler would refuse this:\n  ${fresh.map(({ message }) => message).join("\n  ")}`,
    );
  await saveStudioPack(pack);
  return written;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: "string" }, rewrite: { type: "boolean" } },
  });
  const [command, dir, beat, file, ...more] = positionals;
  const wants = { lengths: 3, put: 4 }[command];
  if (positionals.length !== wants || more.length > 0) refuse(USAGE);
  const pack = await loadStudioPack(resolve(dir), {
    baseDir: values.base === undefined ? undefined : resolve(values.base),
  });
  if (command === "lengths") {
    for (const { id, kind, ms, why } of await lengths(pack, beat))
      console.log(`${ms === null ? why : `${ms} ms`}  ${id}  ${kind}`);
    return;
  }
  const given = JSON.parse(await readFile(file, "utf8"));
  const written = await put(pack, beat, given, { rewrite: values.rewrite });
  console.log(written.length === 0 ? "nothing to write" : `wrote ${written.join(", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`beat-build: ${error.message}\nNothing was written.`);
    process.exitCode = 1;
  });
}
