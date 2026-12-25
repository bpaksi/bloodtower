// Making a piece outside ArtDesign (#1301): the prompt to copy, and the takes that come back. Nothing
// here asks a provider or writes to a pack.
import { isEffectPart } from "../../../lib/beat-timeline.ts";
import { GfError } from "../../../lib/errors.ts";
import { markParts } from "../../../lib/server/candidates.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField, takeForm } from "../../../lib/server/http.ts";
import {
  askOf,
  bringTake,
  clearOldResults,
  offered,
  pasteTakes,
  readPrompt,
  startRun,
} from "../../../lib/server/making.ts";
import { checkOrigin, workRoot } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/**
 * One of: `offer` { pack, beat, clip, stack, part } lists the pictures that could go with a prompt; `read`
 * gives the prompt as it stands; `copy` gives it a run and a results folder; `paste` { pack, beat, text }
 * turns a block into takes; `mark`
 * { pack, row, id, ends } says where each part of a recorded line ends; `old` clears old results; `bring` (a form) keeps the author's own files.
 */
export async function POST(request: Request) {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const root = workRoot();
    const config = loadConfig();
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await takeForm(request, "Choose files up to 51 MiB together.");
      return Response.json(await serialize(() => bringTake(root, config, form)));
    }
    const body = await jsonBody(request);
    switch (stringField(body, "action")) {
      case "offer":
        return Response.json(
          await offered(root, config, {
            pack: stringField(body, "pack"),
            beat: stringField(body, "beat"),
            clip: stringField(body, "clip"),
            stack: body.stack === true,
            again: body.again === true,
            part: isEffectPart(body.part) ? body.part : undefined,
          }),
        );
      case "read":
        return Response.json({ prompt: await readPrompt(root, config, askOf(body)) });
      case "copy":
        return Response.json(await serialize(() => startRun(root, config, askOf(body))));
      case "paste":
        return Response.json(
          await serialize(() =>
            pasteTakes(root, config, {
              pack: stringField(body, "pack"),
              beat: stringField(body, "beat"),
              text: stringField(body, "text"),
            }),
          ),
        );
      case "mark": {
        const { ends } = body;
        if (!Array.isArray(ends) || !ends.every((end) => typeof end === "number"))
          throw new GfError("GF_BAD_REQUEST", "Say where each part ends.");
        return Response.json(
          await serialize(() =>
            markParts(
              root,
              { pack: stringField(body, "pack"), row: stringField(body, "row") },
              stringField(body, "id"),
              ends,
            ),
          ),
        );
      }
      case "old":
        return Response.json(await serialize(() => clearOldResults(root)));
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, "making");
  }
}
