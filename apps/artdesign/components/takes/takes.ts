"use client";

// The takes of one piece (issue #1245): the file in use, the ones it replaced, and the files added
// on this computer. One list, so every tool of the desk talks about the same takes by the same names.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Row } from "../../lib/rows.ts";
import type { Candidate, candidates } from "../../lib/server/candidates.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { asNotice, call } from "../api.ts";

export type Take = {
  id: string;
  /** What the author calls it: "In use", "Earlier 1", "Take 3". */
  name: string;
  url: string;
  /** The same picture at tray size. */
  small: string;
  /** The pack plays this one now. */
  now: boolean;
  /** An added picture whose file is gone from this computer. */
  missing: boolean;
  /** The pack file behind it: in use, or replaced. */
  file?: string | undefined;
  /** The picture added on this computer behind it. */
  candidate?: Candidate | undefined;
};

type Listed = Awaited<ReturnType<typeof candidates>>;

const stem = (file: string): string => (file.split("/").pop() ?? "").replace(/\.[^.]+$/, "");
const media = (row: Row) => {
  const value = (row.value ?? {}) as { file?: unknown; rejects?: unknown; stack?: unknown };
  const layers: unknown[] = Array.isArray(value.stack) ? value.stack : [];
  return {
    /** The files of the stack laid over the picture, if it has one. */
    layers: layers.flatMap((layer) => {
      const file = (layer as { file?: unknown } | null)?.file;
      return typeof file === "string" ? [file] : [];
    }),
    file: typeof value.file === "string" ? value.file : undefined,
    rejects: Array.isArray(value.rejects)
      ? value.rejects.filter((file): file is string => typeof file === "string")
      : [],
  };
};

export const candidateUrl = (item: { pack: string; row: string; id: string }, small = false) =>
  `/api/workbench?${new URLSearchParams({ pack: item.pack, row: item.row, id: item.id, size: small ? "thumb" : "full" })}`;

/** The takes in the order they were made. A flat stand-in is not a take. */
export function takesOf(row: Row, packId: string, listed: Listed): Take[] {
  const { file, rejects, layers } = media(row);
  const owner = row.media?.pack ?? packId;
  const added = listed
    .filter((item): item is Exclude<typeof item, { unreadable: true }> => !("unreadable" in item))
    .sort((a, b) => a.created.localeCompare(b.created));
  const known = new Set(added.map((item) => item.id));
  // A stack's images carry the take's id after their own name, and an earlier stack is one take.
  const ofKnown = (path: string) => [...known].some((id) => stem(path).endsWith(id));
  const stacked = added.find((item) => layers.some((path) => stem(path).endsWith(item.id)));
  const inPack = (name: string, path: string, now: boolean): Take => {
    const url = packMediaUrl(owner, path);
    return { id: path, name, url, small: `${url}&size=small`, now, missing: false, file: path };
  };
  return [
    ...rejects
      // An earlier mouth map is kept there too, and is nothing to look at.
      .filter((path) => path !== file && !ofKnown(path) && !path.endsWith(".json"))
      .map((path, at) => inPack(`Earlier ${at + 1}`, path, false)),
    ...(file && row.media && !row.standIn && !known.has(stem(file))
      ? [stacked ? inPack("The painting under it", file, false) : inPack("In use", file, true)]
      : []),
    ...added.map((item, at) => {
      const plays = file !== undefined && stem(file) === item.id;
      const now = stacked ? item === stacked : plays;
      return {
        id: item.id,
        name: `Take ${at + 1}`,
        url: candidateUrl(item),
        small: candidateUrl(item, true),
        now,
        missing: item.missing,
        file: plays ? file : undefined,
        candidate: item,
      };
    }),
  ];
}

export const isPicture = (row: Row): boolean =>
  row.section === "assets" &&
  row.kind === "atomic" &&
  (row.detail === "image" || row.detail === "portrait" || row.detail === "mouth_set");

const SOUNDS = new Set(["voice", "sfx", "ambient", "music"]);
export const isSound = (row: Row): boolean =>
  row.section === "assets" && row.kind === "atomic" && SOUNDS.has(row.detail ?? "");

/** `came` changes when takes came in from elsewhere, so they are read again. */
export function useTakes(packId: string, row: Row, came = 0) {
  const [listed, setListed] = useState<{ key: string; items: Listed } | null>(null);
  const [error, setError] = useState("");
  const key = `${packId}/${row.key}`;
  const standing = (isPicture(row) || isSound(row)) && !row.suppressed;
  const reload = useCallback(async () => {
    if (!standing) return;
    try {
      const items = await call<Listed>("/api/workbench", "POST", {
        action: "list",
        pack: packId,
        row: row.key,
      });
      setListed({ key, items });
      setError("");
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] takes of ${row.key}: ${notice.message}`);
      setError(`${notice.code} · ${notice.message}`);
    }
  }, [key, packId, standing, row.key]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `came` is why they are read again.
  useEffect(() => {
    void reload();
  }, [reload, came]);
  const items = listed?.key === key ? listed.items : null;
  const takes = useMemo(() => takesOf(row, packId, items ?? []), [row, packId, items]);
  return {
    takes,
    /** The added pictures are still being read. */
    loading: standing && items === null && error === "",
    error,
    /** Added pictures whose records cannot be read. */
    unreadable: (items ?? []).filter((item) => "unreadable" in item).length,
    reload,
  };
}
