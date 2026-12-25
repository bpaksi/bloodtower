import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { flagPrompt, flagsFor, markFlag } from "../../../lib/server/flags.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";

export const dynamic = "force-dynamic";

/** GET ?pack=: the flags of a pack, as the game wrote them, each on its beat. */
export async function GET(request: Request): Promise<Response> {
  try {
    const pack = new URL(request.url).searchParams.get("pack");
    if (!pack) throw new GfError("GF_BAD_REQUEST", "Say which pack.");
    return Response.json(await flagsFor(loadConfig(), pack));
  } catch (error) {
    return errorResponse(error, "flags");
  }
}

/** POST `done` { pack, id, done } closes or opens a flag; `prompt` { pack, beat, id } is for T3. */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const body = await jsonBody(request);
    const pack = stringField(body, "pack");
    if (body.action === "prompt") {
      const ask = { pack, beat: stringField(body, "beat"), id: stringField(body, "id") };
      return Response.json({ prompt: await flagPrompt(loadConfig(), ask) });
    }
    if (body.action !== "done") throw new GfError("GF_BAD_REQUEST", "Unknown action.");
    await markFlag(body.id, body.done);
    return Response.json(await flagsFor(loadConfig(), pack));
  } catch (error) {
    return errorResponse(error, "flags");
  }
}
