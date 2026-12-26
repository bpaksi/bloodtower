import { checkRun } from "../../../../lib/server/check-run.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse } from "../../../../lib/server/http.ts";

/** GET ?pack=: what GitHub's check says about the published version. */
export async function GET(request: Request): Promise<Response> {
  try {
    const pack = new URL(request.url).searchParams.get("pack") ?? "";
    return Response.json(await checkRun(loadConfig(), pack));
  } catch (error) {
    return errorResponse(error, "check run");
  }
}
