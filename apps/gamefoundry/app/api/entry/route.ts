import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { saveEntry } from "../../../lib/server/edit.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";

/** PUT { pack, row, value }: save one row's value. Base rows are refused in story mode. */
export async function PUT(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    if (!Object.hasOwn(body, "value")) throw new GfError("GF_BAD_REQUEST", '"value" is missing.');
    await saveEntry(loadConfig(), stringField(body, "pack"), stringField(body, "row"), body.value);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "save entry");
  }
}
