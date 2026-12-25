import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, saved, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import { mapMouth, mouthPrompt, placeMouth } from "../../../lib/server/talking.ts";

/**
 * One of: `place` { pack, row, who, talk, expected } puts a character's mouth on a picture; `map`
 * { pack, row, words, parts?, expected } has GameFoundry follow a recording; `prompt` { pack, row, who }
 * gives the words to make its mouth pictures with.
 */
export async function POST(request: Request) {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const config = loadConfig();
    const body = await jsonBody(request);
    const pack = stringField(body, "pack");
    const target = { pack, row: stringField(body, "row") };
    switch (stringField(body, "action")) {
      case "place":
        return await serialize(async () => {
          await placeMouth(config, target, stringField(body, "who"), body.talk, body.expected);
          return Response.json(await saved(config, pack));
        });
      case "map": {
        const { words, parts, expected } = body;
        if (typeof words !== "string" || words.length > 5000)
          throw new GfError("GF_BAD_REQUEST", '"words" is missing or too long.');
        // Not in the queue while GameFoundry works, or every other save would wait for it.
        await mapMouth(config, target, { expected, words, parts });
        return await serialize(async () => Response.json(await saved(config, pack)));
      }
      case "prompt":
        return Response.json(await mouthPrompt(config, target, stringField(body, "who")));
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, "talking");
  }
}
