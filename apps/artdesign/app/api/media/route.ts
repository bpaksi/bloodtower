import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { errorText, GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse } from "../../../lib/server/http.ts";
import { resolveMediaFile } from "../../../lib/server/packs.ts";

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

/** GET ?pack=<id>&file=<relative path>: one media file from a source pack folder. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const pack = url.searchParams.get("pack");
    const file = url.searchParams.get("file");
    if (!pack || !file) throw new GfError("GF_BAD_REQUEST", "pack and file are required.");
    const path = await resolveMediaFile(loadConfig(), pack, file);
    let data: Buffer;
    try {
      data = await readFile(path);
    } catch (error) {
      throw new GfError("GF_MEDIA_READ", `cannot read ${path}: ${errorText(error)}`);
    }
    const type = TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
    return new Response(new Uint8Array(data), {
      headers: { "content-type": type, "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, "media");
  }
}
