// Client helpers for the API routes. Every failure becomes a Notice with its error code.
import { type AuthoringOp, type BeatOp, opTarget } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { ApiError, EditConflict, ErrorMore } from "../lib/errors.ts";
import { freshStack } from "../lib/fresh-stack.ts";
import type { Row } from "../lib/rows.ts";
import type { Opened } from "./opened.ts";

export type Notice = {
  inline?: boolean;
  code: string;
  message: string;
  /** Git's own words, or the files it is about (#1358). */
  more?: ErrorMore | undefined;
  /** A refused save: the newer version, and how to say "keep mine" for the next save. */
  conflict?: (EditConflict & { target: string; keepMine: () => void }) | undefined;
};

/** Call an API route. Resolves to the JSON body, or throws a Notice with the error code. */
export async function call<T>(
  url: string,
  method: string,
  body?: unknown,
  onConflict?: { target: string; keepMine: (stored: unknown) => void },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      url,
      body === undefined
        ? { method }
        : body instanceof FormData
          ? { method, body }
          : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
  } catch (error) {
    throw { code: "GF_NETWORK", message: String(error) } satisfies Notice;
  }
  const json = (await response.json().catch((error: unknown) => {
    throw { code: "GF_INTERNAL", message: `bad response: ${String(error)}` } satisfies Notice;
  })) as T | ApiError;
  if (!response.ok) {
    const apiError = (json as ApiError).error;
    throw {
      code: apiError?.code ?? "GF_INTERNAL",
      message: apiError?.message ?? response.statusText,
      ...(apiError?.more ? { more: apiError.more } : {}),
      ...(apiError?.conflict && onConflict
        ? {
            conflict: {
              ...apiError.conflict,
              target: onConflict.target,
              keepMine: () => onConflict.keepMine(apiError.conflict?.stored),
            },
          }
        : {}),
    } satisfies Notice;
  }
  return json as T;
}

export const asNotice = (error: unknown): Notice =>
  typeof error === "object" && error !== null && "code" in error && "message" in error
    ? (error as Notice)
    : { code: "GF_INTERNAL", message: String(error) };

type Written = {
  compile?: AutoCompile | undefined;
  /** What went wrong with the flags from play before the write, in words. */
  flags?: string | undefined;
};

async function save(
  url: string,
  method: string,
  target: string,
  opened: Opened,
  body: Record<string, unknown>,
  next: unknown,
): Promise<Written> {
  const result = await call<Written>(
    url,
    method,
    opened.over.has(target) ? { ...body, over: opened.over.get(target) } : body,
    { target, keepMine: (stored) => opened.over.set(target, stored) },
  );
  opened.over.delete(target);
  opened.wrote.set(target, next);
  return result;
}

/** What `target` was when the edit began, or as this editor last wrote it. */
const start = (opened: Opened, target: string, first: () => unknown): unknown =>
  opened.wrote.has(target) ? opened.wrote.get(target) : first();

/** Save a row's stored value. `from` is where the edit started, for an editor that keeps count itself. */
export const saveRow = (
  pack: string,
  row: Row,
  edited: unknown,
  opened: Opened,
  from?: unknown,
): Promise<Written> => {
  const before = opened.rows.find((item) => item.key === row.key) ?? row;
  const began = from ?? start(opened, row.key, () => before.editValue ?? before.value);
  const value = freshStack(began, edited);
  return save(
    "/api/entry",
    "PUT",
    row.key,
    opened,
    {
      pack,
      row: row.key,
      value,
      opened: began,
    },
    value,
  );
};

/** Send an edit from the beat desk with what it started from. Resolves to what the beat plays now. */
export const saveBeat = (
  pack: string,
  op: BeatOp,
  opened: unknown,
  over: { get: () => unknown; set: (stored: unknown) => void },
): Promise<Written & { ref?: string | undefined }> => {
  const newer = over.get();
  return call(
    "/api/authoring",
    "POST",
    { pack, ...op, opened, ...(newer === undefined ? {} : { over: newer }) },
    {
      target: `${op.op}:${"binding" in op ? op.binding : ""}`,
      keepMine: (stored) => over.set(stored),
    },
  );
};

/** Send one authoring op with the value the editor opened, for the ops that replace one. */
export const saveOp = (pack: string, op: AuthoringOp, opened: Opened): Promise<Written> => {
  const name =
    "row" in op
      ? op.row
      : op.op === "binding.put"
        ? op.binding.id
        : op.op === "piece.remove"
          ? op.id
          : "";
  const target = `${op.op}:${name}`;
  const found = opTarget(op, opened.rows, opened.authoring);
  return save(
    "/api/authoring",
    "POST",
    target,
    opened,
    { pack, ...op, opened: start(opened, target, () => found?.value ?? null) },
    found?.next ?? null,
  );
};
