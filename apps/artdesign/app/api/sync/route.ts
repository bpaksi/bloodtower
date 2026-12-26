import { GfError } from "../../../lib/errors.ts";
import { autoCompile } from "../../../lib/server/auto-compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import { lookPack, openPack } from "../../../lib/server/sync.ts";
import type { SyncState } from "../../../lib/sync-state.ts";

/**
 * POST { pack, action }: `open` gets the newest version when nothing here is unpublished, `look` only
 * says what is unpublished, and `finish` completes an interrupted update, keeping copies of the files
 * in its way. None of them publishes.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const action = stringField(body, "action");
    if (action === "look") return Response.json(await lookPack(config, pack));
    if (action !== "open" && action !== "finish")
      throw new GfError("GF_BAD_REQUEST", "Unknown sync action.");
    const state: SyncState = await openPack(config, pack, action === "finish");
    if (state.moved) await serialize(() => autoCompile(config, pack));
    return Response.json(state);
  } catch (error) {
    return errorResponse(error, "sync");
  }
}
