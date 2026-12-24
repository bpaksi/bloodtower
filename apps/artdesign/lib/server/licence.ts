// May a file go with a prompt (#1301)? A prompt can reach an AI provider, so only the author's own work
// and public-domain or CC0 pieces may. This is the one place that answers, and the server asks it
// again when the prompt is copied: a page can be out of date.
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import { resolveInside, type Workspace } from "./packs.ts";

export type Answer =
  /** Free to use: public domain or CC0. */
  | { may: true; ticked: true; why: string }
  /** Nothing says where it came from, so the author has to. */
  | { may: true; ticked: false; why: string }
  | { may: false; ticked: false; why: string };

const FREE = /\bcc[- ]?0\b|\bcc[- ]?zero\b|public[- ]?domain|\bpdm\b/i;

export const UNRECORDED: Answer = {
  may: true,
  ticked: false,
  why: "No source recorded. Tick it only if it is yours.",
};
export const no = (why: string): Answer => ({ may: false, ticked: false, why });

/** What a recorded source allows. An offer under several licences is free when one of them is. */
export function answerFor(licences: readonly unknown[]): Answer {
  const names = licences.filter((name): name is string => typeof name === "string" && name !== "");
  const free = names.find((name) => FREE.test(name));
  if (free) return { may: true, ticked: true, why: free };
  return no(
    names.length > 0
      ? `Its licence is ${names.join(" or ")}. Only your own pictures and public domain or CC0 pieces may go.`
      : "It came from open art, and its licence is not recorded.",
  );
}

const strictness = (answer: Answer) => (answer.may ? (answer.ticked ? 0 : 1) : 2);
/** When two records disagree, the stricter one counts. */
export const stricter = (answers: readonly Answer[]): Answer =>
  answers.reduce((a, b) => (strictness(b) > strictness(a) ? b : a), answers[0] ?? UNRECORDED);

/** The record kept beside a take that was put in a pack: the open-art credit it came with. */
async function besideFile(
  pack: { dir: string; id: string },
  file: string,
): Promise<Answer | undefined> {
  const path = join(dirname(file), "source.json");
  let text: string;
  try {
    text = await readFile(await resolveInside(pack, path), "utf8");
  } catch (error) {
    const cause = error instanceof GfError ? error.cause : error;
    if ((cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return undefined;
    throw error;
  }
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch (error) {
    console.error(`[GF_LICENCE] ${path} is not JSON`, error);
    return no("The record of where it came from is damaged.");
  }
  const take = isObject(record) ? record.candidate : undefined;
  // The record is about one file. Another file in the same folder has none.
  if (!isObject(take) || !basename(file).startsWith(String(take.id))) return undefined;
  if (take.credit === undefined) return undefined;
  return answerFor(
    isObject(take.credit) && Array.isArray(take.credit.licenses) ? take.credit.licenses : [],
  );
}

/** What the packs say about the file a piece plays, in the pack that owns the file. */
export async function licenceOf(ws: Workspace, rowKey: string): Promise<Answer> {
  const row = ws.rows.find((item) => item.key === rowKey);
  if (!row?.media || row.suppressed) return no("This piece is no longer in the pack.");
  const { pack, file } = row.media;
  const owner = [ws.active, ws.base].find((item) => item.id === pack);
  if (!owner) return no("The pack that owns it is not open.");
  const answers: Answer[] = [];
  const beside = await besideFile(owner, file);
  if (beside) answers.push(beside);
  const tag: unknown = owner.authoring.tags?.[row.id];
  if (isObject(tag) && isObject(tag.source))
    answers.push(answerFor(Array.isArray(tag.source.licenses) ? tag.source.licenses : []));
  return answers.length > 0 ? stricter(answers) : UNRECORDED;
}
