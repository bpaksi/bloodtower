import { GfError } from "../../../lib/errors.ts";
import { autoCompile } from "../../../lib/server/auto-compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import {
  studioAdoptGlow,
  studioGlow,
  studioLineTiming,
  studioNeeds,
  studioRedo,
} from "../../../lib/server/studio.ts";

/**
 * POST { pack, action, ... }: a studio action on the open pack.
 * - `needs`: what the pack still lacks.
 * - `redo` { id, note, final? }: move the take to `rejects` and mark the asset a draft.
 * - `glow` { id }: a picture's glow mask.
 * - `adoptGlow` { id, final? }: use the mask the author has already put in the pack's `masters/`.
 * - `timing` { file }: the lip-sync `line.json` beside a voice take, or `null`.
 * A new take is a file, so it has its own route, `take`. None of them approves anything (DEC-384);
 * what they write compiles on save.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const runAction = async () => {
      switch (body.action) {
        case "needs":
          return Response.json({ needs: await studioNeeds(config, pack) });
        case "redo": {
          if (body.final !== undefined && typeof body.final !== "boolean") {
            throw new GfError("GF_BAD_REQUEST", '"final" must be true or false.');
          }
          const result = await studioRedo(
            config,
            pack,
            stringField(body, "id"),
            stringField(body, "note"),
            { final: body.final === true },
          );
          return Response.json({ result, compile: await autoCompile(config, pack) });
        }
        case "adoptGlow": {
          if (body.final !== undefined && typeof body.final !== "boolean") {
            throw new GfError("GF_BAD_REQUEST", '"final" must be true or false.');
          }
          const glow = await studioAdoptGlow(config, pack, stringField(body, "id"), {
            final: body.final === true,
          });
          return Response.json({ glow, compile: await autoCompile(config, pack) });
        }
        case "glow":
          return Response.json({ glow: await studioGlow(config, pack, stringField(body, "id")) });
        case "timing":
          return Response.json(await studioLineTiming(config, pack, stringField(body, "file")));
        default:
          throw new GfError(
            "GF_BAD_REQUEST",
            '"action" must be needs, redo, glow, adoptGlow or timing.',
          );
      }
    };
    return await (["redo", "adoptGlow"].includes(String(body.action))
      ? serialize(runAction)
      : runAction());
  } catch (error) {
    return errorResponse(error, "studio");
  }
}
