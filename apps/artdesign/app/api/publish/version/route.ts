import { extname } from "node:path";
import { GfError } from "../../../../lib/errors.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse } from "../../../../lib/server/http.ts";
import { MEDIA_TYPES } from "../../../../lib/server/media-file.ts";
import { fileAt } from "../../../../lib/server/pack-folder.ts";
import { foldersOf } from "../../../../lib/server/sync.ts";

/** GET ?pack=&commit=&file=: a picture or a sound as it is in one version, for choosing between two. */
export async function GET(request: Request): Promise<Response> {
  try {
    const query = new URL(request.url).searchParams;
    const [pack, commit, file] = ["pack", "commit", "file"].map(
      (name) => query.get(name) ?? "",
    ) as [string, string, string];
    const type = MEDIA_TYPES[extname(file).toLowerCase()];
    if (!/^[0-9a-f]{40,64}$/.test(commit) || !type)
      throw new GfError("GF_BAD_REQUEST", "Name a commit, and a picture or a sound in it.");
    const { dir } = await foldersOf(loadConfig(), pack);
    return new Response(new Uint8Array(await fileAt(dir, commit, file)), {
      headers: { "content-type": type, "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, "a version of a file");
  }
}
