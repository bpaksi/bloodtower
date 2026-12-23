import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { saveEntry } from "../../../lib/server/edit.ts";
import { errorResponse, jsonBody, saved, stringField } from "../../../lib/server/http.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/** PUT { pack, row, value }: save one row's value. Base rows are refused in story mode. */
export async function PUT(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    if (!Object.hasOwn(body, "value")) throw new GfError("GF_BAD_REQUEST", '"value" is missing.');
    const config = loadConfig();
    const pack = stringField(body, "pack");
    await serialize(() => saveEntry(config, pack, stringField(body, "row"), body.value));
    return Response.json(await saved(config, pack));
  } catch (error) {
    return errorResponse(error, "save entry");
  }
}
