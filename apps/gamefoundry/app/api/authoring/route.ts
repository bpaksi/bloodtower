import { applyAuthoring, parseOp } from "../../../lib/server/authoring.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";

/**
 * POST { pack, op, ... }: an edit of the open pack's gamefoundry.json (mouth anchor, prompt and
 * seed history, variant on/off, beat bindings). Base rows are refused in story mode.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    await applyAuthoring(loadConfig(), stringField(body, "pack"), parseOp(body));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "authoring");
  }
}
