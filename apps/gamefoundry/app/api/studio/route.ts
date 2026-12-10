import { GfError } from "../../../lib/errors.ts";
import { autoCompile } from "../../../lib/server/auto-compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { isOnly, studioNeeds, studioRedo, studioRender } from "../../../lib/server/studio.ts";

/**
 * POST { pack, action, ... }: an asset-studio action on the open pack.
 * - `needs`: what the pack still lacks.
 * - `render` { only?, dryRun? }: render missing media as drafts with PACK_STUDIO_RENDERER.
 * - `redo` { id, note, final? }: move the take to `rejects` and mark the asset a draft.
 * None of them approves anything (DEC-384); render and redo compile on save.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    switch (body.action) {
      case "needs":
        return Response.json({ needs: await studioNeeds(config, pack) });
      case "render": {
        if (body.only !== undefined && !isOnly(body.only)) {
          throw new GfError("GF_BAD_REQUEST", '"only" must be "voice" or "picture".');
        }
        const dryRun = body.dryRun === true;
        const result = await studioRender(config, pack, { only: body.only, dryRun });
        const compile =
          !dryRun && result.made.length > 0
            ? await autoCompile(config, pack)
            : ({ status: "off" } as const);
        return Response.json({ result, compile });
      }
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
      default:
        throw new GfError("GF_BAD_REQUEST", '"action" must be needs, render or redo.');
    }
  } catch (error) {
    return errorResponse(error, "studio");
  }
}
