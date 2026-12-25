import { applyAuthoring, parseOp } from "../../../lib/server/authoring.ts";
import { recoverBrief } from "../../../lib/server/brief.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { keepPlaces } from "../../../lib/server/flags.ts";
import {
  errorResponse,
  jsonBody,
  openedWith,
  saved,
  stringField,
} from "../../../lib/server/http.ts";
import { workRoot } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/**
 * POST { pack, op, opened, over?, ... }: an edit of the open pack's gamefoundry.json (mouth anchor, prompt and
 * seed history, variant on/off, beat bindings). Base rows are refused in story mode.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const op = parseOp(body);
    const seen = openedWith(body);
    const done = await serialize(async () => {
      if (op.op === "prompt") await recoverBrief(workRoot(), config, { pack, row: op.row });
      // A beat may get other assets, and the game's flags name the ones it had.
      const flags = ["beat.timeline", "variant", "binding.put"].includes(op.op)
        ? await keepPlaces(config, pack)
        : undefined;
      return { ...(await applyAuthoring(config, pack, op, seen)), ...(flags ? { flags } : {}) };
    });
    return Response.json({ ...(await saved(config, pack)), ...done });
  } catch (error) {
    return errorResponse(error, "authoring");
  }
}
