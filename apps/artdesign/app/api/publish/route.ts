import { GfError } from "../../../lib/errors.ts";
import { isObject } from "../../../lib/objects.ts";
import { autoCompile } from "../../../lib/server/auto-compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { publishPack } from "../../../lib/server/publish.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import type { Choices } from "../../../lib/sync-state.ts";

function choicesIn(value: unknown): Choices {
  if (value === undefined) return {};
  const wrong = () => new GfError("GF_BAD_REQUEST", '"choices" is not a list of answers.');
  if (!isObject(value)) throw wrong();
  const choices: Choices = {};
  for (const [key, choice] of Object.entries(value)) {
    if (!isObject(choice)) throw wrong();
    const { keep, mine, theirs } = choice;
    if (keep !== "mine" && keep !== "theirs") throw wrong();
    if (typeof mine !== "string" || typeof theirs !== "string") throw wrong();
    choices[key] = { keep, mine, theirs };
  }
  return choices;
}

/**
 * POST { pack, confirm: "publish", seen, choices? }: put the author's changes on GitHub's `main`. Only
 * the Publish button calls this, with the list it showed (`seen`).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const body = await jsonBody(request);
    if (body.confirm !== "publish")
      throw new GfError("GF_BAD_REQUEST", "Only the author publishes, with the Publish button.");
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const result = await publishPack(
      config,
      pack,
      stringField(body, "seen"),
      choicesIn(body.choices),
    );
    // What came from GitHub is in the folder now.
    if (result.outcome === "published") await serialize(() => autoCompile(config, pack));
    return Response.json(result);
  } catch (error) {
    return errorResponse(error, "publish");
  }
}
