// Talking pictures in the pack (#1279): where a mouth is on a picture, the pictures of it, and the mouth
// map of a recording. The map comes from GameFoundry, which is free and on the author's own network.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setAside, talkSchema } from "@dark-tower/pack-core";
import { storedValueFor } from "../edit-target.ts";
import { errorText, GfError } from "../errors.ts";
import { type LinePart, NARRATOR, readParts, spokenOf } from "../line-parts.ts";
import { MOUTH_NAMES, MOUTH_PICTURES } from "../mouths.ts";
import { isObject, type Json } from "../objects.ts";
import type { Row } from "../rows.ts";
import { assetOf, editableRow } from "./authoring.ts";
import { sha256, soundType } from "./candidates.ts";
import type { Config } from "./config.ts";
import { rawOf, setIn, writePack } from "./edit.ts";
import { mouthMap } from "./gamefoundry/contract.ts";
import type { Source } from "./gamefoundry/request.ts";
import { licenceOf } from "./licence.ts";
import { readMedia } from "./media-file.ts";
import { openWorkspace, resolveInside, type Workspace } from "./packs.ts";
import { serialize } from "./serialize.ts";

type Target = { pack: string; row: string };

/** A piece as the author sees it, or a refusal when it is not theirs to change or has changed. */
async function opened(config: Config, target: Target, expected: unknown, kinds: readonly string[]) {
  const ws = await openWorkspace(config, target.pack);
  const row = editableRow(ws, target.row);
  const asset = assetOf(row, "atomic");
  if (row.suppressed || !row.editPath || !kinds.includes(String(asset.kind)))
    throw new GfError("GF_NOT_EDITABLE", "Nobody can talk on this piece.");
  if (!isDeepStrictEqual(row.value, expected))
    throw new GfError(
      "GF_EDIT_CONFLICT",
      "This piece has changed since you opened it. Reload the page and try again.",
    );
  return { ws, row, asset };
}

const put = (raw: Json, row: Row, next: Json, touched: readonly string[]) =>
  setIn(raw, row.editPath ?? [], storedValueFor(row, next, touched));

/** Set, move or turn off one character's mouth on a picture. A new place gets a piece for its mouths. */
export async function placeMouth(
  config: Config,
  target: Target,
  who: string,
  talk: unknown,
  expected: unknown,
): Promise<void> {
  const { ws, row, asset } = await opened(config, target, expected, ["image", "portrait"]);
  if (!ws.rows.some(({ key, suppressed }) => key === `characters:${who}` && !suppressed))
    throw new GfError("GF_BAD_REQUEST", `Nobody in this pack is called ${who}.`);
  const read = talkSchema.safeParse(talk);
  if (!read.success)
    throw new GfError("GF_BAD_REQUEST", `That is not a place: ${read.error.issues[0]?.message}`);
  const raw = rawOf(ws);
  const place = read.data;
  if (place.mouths === undefined && !place.off) {
    const id = freshId(ws, `${row.id}.mouths.${who}`);
    place.mouths = id;
    setIn(raw, ["assets", id], { type: "atomic", kind: "mouth_set", status: "draft", frames: 8 });
  }
  const talks = { ...(isObject(asset.talks) ? asset.talks : {}), [who]: place };
  put(raw, row, { ...asset, talks }, ["talks"]);
  await writePack(ws, raw);
}

function freshId(ws: Workspace, stem: string): string {
  const taken = (id: string) => ws.rows.some(({ key }) => key === `assets:${id}`);
  let id = stem;
  for (let n = 2; taken(id); n++) id = `${stem}-${n}`;
  return id;
}

/** Marks a voice is asked for with, which nobody says: a pause in angle brackets, a sigh in square ones. */
const bare = (words: string) => words.replace(/<[^>]*>|\[[^\]]*\]/g, " ");

/**
 * Ask GameFoundry when each mouth shape shows in a recording, and keep the answer beside it. `parts` are
 * the recording's own with a corrected word in one's `spoken`. The story's words never change.
 */
export async function mapMouth(
  config: Config,
  target: Target,
  ask: { expected: unknown; words: string; parts?: unknown },
  source: Source = {},
): Promise<void> {
  const { row, asset } = await opened(config, target, ask.expected, ["voice"]);
  if (!row.media) throw new GfError("GF_NOT_EDITABLE", "There is no recording to follow yet.");
  const parts = ask.parts === undefined ? undefined : corrected(asset, ask.parts);
  const told = readParts(parts ?? asset.parts);
  const bytes = await readMedia(config, row.media.pack, row.media.file);
  const map = await mouthMap(
    {
      bytes,
      type: soundType(bytes) ?? "",
      words: bare(told?.map(spokenOf).join(" ") ?? ask.words),
    },
    source,
  );
  // GameFoundry can take minutes, so other saves go on meanwhile and the pack is opened again.
  await serialize(async () => {
    const now = await opened(config, target, ask.expected, ["voice"]);
    if (sha256(await readMedia(config, target.pack, row.media?.file ?? "")) !== map.sha256)
      throw new GfError("GF_EDIT_CONFLICT", "The recording changed while its mouth map was made.");
    await mkdir(join(now.ws.active.dir, "media"), { recursive: true });
    const dir = await mkdtemp(join(await resolveInside(now.ws.active, "media"), "map-"));
    try {
      await writeFile(join(dir, "mouth.json"), `${JSON.stringify(map)}\n`, { flag: "wx" });
      const next: Json = {
        ...now.asset,
        mouth_map: `media/${basename(dir)}/mouth.json`,
        ...(parts ? { parts } : {}),
      };
      if (typeof now.asset.mouth_map === "string") setAside(next, [now.asset.mouth_map]);
      const raw = rawOf(now.ws);
      put(raw, now.row, next, ["mouth_map", "parts", "rejects"]);
      await writePack(now.ws, raw);
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch((e) =>
        console.error("[GF_PACK_WRITE]", errorText(e)),
      );
      throw error;
    }
  });
}

/** The recording's parts with other spoken words. Who says what, and when, stays as it was. */
function corrected(asset: Json, value: unknown): Json[] {
  const next = readParts(value);
  const kept: unknown[] = Array.isArray(asset.parts) ? asset.parts : [];
  const fits =
    next !== undefined &&
    (kept.length === 0
      ? next.length === 1
      : kept.length === next.length &&
        kept.every((part, at) => isObject(part) && sameWords(part, next[at])));
  if (!fits) throw new GfError("GF_BAD_REQUEST", "Only how a word sounds can be corrected here.");
  return next.map(({ who, words, spoken }, at) => {
    const { startMs, endMs } = (kept[at] ?? {}) as Json;
    return {
      who,
      words,
      ...(spoken === undefined ? {} : { spoken }),
      ...(startMs === undefined || endMs === undefined ? {} : { startMs, endMs }),
    };
  });
}
const sameWords = (part: Json, next: LinePart | undefined): boolean =>
  part.who === next?.who && String(part.words).trim() === next?.words.trim();

/** The words to make a character's mouths with on a web page, and the picture to attach. */
export async function mouthPrompt(
  config: Config,
  target: Target,
  who: string,
): Promise<{ prompt: string; attach: boolean; why: string }> {
  const ws = await openWorkspace(config, target.pack);
  const row = ws.rows.find((item) => item.key === target.row);
  const asset = isObject(row?.value) ? row.value : {};
  const talks = isObject(asset.talks) ? asset.talks : {};
  const place = talkSchema.safeParse(Object.hasOwn(talks, who) ? talks[who] : undefined);
  if (!row?.media || !place.success || who === NARRATOR)
    throw new GfError("GF_BAD_REQUEST", "Place the mouth on the picture first.");
  const { may, why } = await licenceOf(ws, target.row);
  const { x, y, width, tilt = 0 } = place.data;
  const at = (value: number) => `${Math.round(value * 100)}%`;
  return {
    attach: may,
    why: may ? "" : why,
    prompt: [
      "Make mouth pictures for a painted character who talks.",
      `The attached painting shows the face. Its mouth is ${at(x)} from the left and ${at(y)} from the top, and about ${Math.max(1, Math.round(width * 100))}% of the painting's width${tilt ? `, tilted ${tilt} degrees` : ""}.`,
      `Paint only that mouth, ${MOUTH_PICTURES} times, changing nothing but its shape. In this order: ${MOUTH_NAMES.join("; ")}. The first is closed.`,
      "The lips stay in the same place and at the same size in all of them. Skin, beard, light and brushwork stay as they are in the painting. No teeth show unless the shape needs them.",
      `Give them side by side in one PNG strip of ${MOUTH_PICTURES} equal parts, or as ${MOUTH_PICTURES} PNG files of one size. The mouth is in the middle of each. Around it the picture fades to transparent, so it can lie on the painting.`,
    ].join("\n\n"),
  };
}
