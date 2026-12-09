import { compileOpenPack } from "../../../lib/server/compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";

/** POST { pack }: compile the open pack into PACKS_DIR. Compiler issues come back in the report. */
export async function POST(request: Request): Promise<Response> {
  try {
    const pack = stringField(await jsonBody(request), "pack");
    return Response.json(await compileOpenPack(loadConfig(), pack));
  } catch (error) {
    return errorResponse(error, "compile");
  }
}
