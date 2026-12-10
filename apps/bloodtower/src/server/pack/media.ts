import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { contentTypeFor, parseByteRange, requestPath } from "../server.ts";
import { resolvePackId } from "./aliases.ts";
import type { CompiledPack } from "./runtime.ts";

/*
 * Compiled pack media, straight from disk (#952). Routes, all GET or HEAD:
 *
 * - `/packs/<id>/manifest.json`: the runtime manifest, for the Story board's StagePlayer library.
 * - `/packs/<id>/media/<path>`: a media file by its pack-relative path, as the manifest names it.
 * - `/packs/<id>/by-id/<assetId>` and `/packs/<id>/asset/<assetId>`: an atomic asset's file by id.
 * - `/packs/<id>/assets/<file>` and `/packs/<id>/audio/<file>`: a media file by base name (covers,
 *   stills and beds the board names by file).
 *
 * Only files the manifest names, found inside the pack folder at scan time, are served, so a
 * request path is never joined onto the disk. Media answers HTTP `Range` (206 with Content-Range,
 * 416 when unsatisfiable) and carries `Accept-Ranges`, `ETag`, `Last-Modified` and a cache header.
 * Every failure is logged (decision 0003); a 404 is logged at debug, since a probe for an optional
 * file is expected.
 */

export interface MediaLog {
  error: (code: string, message: string) => void;
  debug: (code: string, message: string) => void;
}

/** Packs are immutable per compile, but a recompile keeps the same path, so revalidate. */
export const MEDIA_CACHE_CONTROL = "public, max-age=0, must-revalidate";

const sendText = (res: ServerResponse, status: number, text: string) => {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
};

const notFound = (res: ServerResponse, log: MediaLog, pathname: string, why: string) => {
  log.debug("pack-media-404", `${pathname}: ${why}`);
  sendText(res, 404, "Not found.\n");
  return true;
};

const decode = (part: string): string | undefined => {
  try {
    const value = decodeURIComponent(part);
    return value.includes("\0") ? undefined : value;
  } catch {
    return undefined;
  }
};

const header = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Sends one file with Range, ETag and cache headers. */
export const sendMediaFile = async (
  file: string,
  req: IncomingMessage,
  res: ServerResponse,
  log: MediaLog,
): Promise<boolean> => {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error("pack-media-read", `${file}: ${message}`);
    sendText(res, 404, "Not found.\n");
    return true;
  }
  const size = info.size;
  const etag = `"${size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const common = {
    "content-type": contentTypeFor(file),
    "accept-ranges": "bytes",
    "cache-control": MEDIA_CACHE_CONTROL,
    etag,
    "last-modified": new Date(info.mtimeMs).toUTCString(),
  };
  if (header(req.headers["if-none-match"]) === etag) {
    res.writeHead(304, common);
    res.end();
    return true;
  }
  // `If-Range` with another validator asks for the whole file.
  const ifRange = header(req.headers["if-range"]);
  const rangeHeader = ifRange === undefined || ifRange === etag ? header(req.headers.range) : "";
  const range = parseByteRange(rangeHeader, size);
  if (range === "unsatisfiable") {
    res.writeHead(416, { ...common, "content-range": `bytes */${size}` });
    res.end();
    return true;
  }
  const status = range ? 206 : 200;
  const length = range ? range.end - range.start + 1 : size;
  res.writeHead(status, {
    ...common,
    "content-length": String(length),
    ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
  });
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  const stream = createReadStream(file, range ?? {});
  res.on("close", () => stream.destroy());
  stream.on("error", (error) => {
    log.error("pack-media-stream", `${file}: ${error.message}`);
    if (!res.destroyed) res.destroy();
  });
  stream.pipe(res);
  return true;
};

/** Serves a pack route; false when the request is not one. */
export const tryServePackMedia = async (
  packs: () => readonly CompiledPack[],
  req: IncomingMessage,
  res: ServerResponse,
  log: MediaLog,
): Promise<boolean> => {
  const pathname = requestPath(req.url);
  if (!pathname?.startsWith("/packs/")) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("allow", "GET, HEAD");
    sendText(res, 405, "Method not allowed.\n");
    return true;
  }
  const parts = pathname.split("/").slice(2);
  const packId = decode(parts[0] ?? "");
  if (!packId) return notFound(res, log, pathname, "no pack id");
  const list = packs();
  const resolvedId = resolvePackId(packId, new Set(list.map((item) => item.id)));
  const pack = list.find((item) => item.id === resolvedId);
  if (!pack) return notFound(res, log, pathname, `no pack ${packId}`);
  const route = parts[1];
  const rest = parts.slice(2).map(decode);
  if (rest.some((part) => part === undefined || part === "" || part === "." || part === "..")) {
    sendText(res, 400, "Bad request.\n");
    log.debug("pack-media-400", `${pathname}: bad path`);
    return true;
  }
  const segments = rest as string[];

  if (route === "manifest.json" && segments.length === 0) {
    const body = JSON.stringify(pack.manifest);
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": MEDIA_CACHE_CONTROL,
    });
    res.end(req.method === "HEAD" ? undefined : body);
    return true;
  }
  if (route === "media" && segments.length > 0) {
    const file = pack.media.get(segments.join("/"));
    if (!file) return notFound(res, log, pathname, "not a media file of the pack");
    return sendMediaFile(file, req, res, log);
  }
  if ((route === "by-id" || route === "asset") && segments.length === 1) {
    const file = pack.files.get(segments[0] as string);
    if (!file) return notFound(res, log, pathname, "no asset file with that id");
    return sendMediaFile(file, req, res, log);
  }
  if ((route === "assets" || route === "audio") && segments.length === 1) {
    const file = pack.byBasename.get(segments[0] as string);
    if (!file) return notFound(res, log, pathname, "no media file with that name");
    return sendMediaFile(file, req, res, log);
  }
  return notFound(res, log, pathname, "unknown pack route");
};
