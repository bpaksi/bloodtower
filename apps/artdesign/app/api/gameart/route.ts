import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { importGameArt, searchGameArt } from "../../../lib/server/gameart.ts";
import { errorResponse, jsonBody, saved, stringField } from "../../../lib/server/http.ts";

/**
 * GET ?modality=image|audio&q=&tags=&offset=: search GameArt. `{ available: false }` when
 * Gamefoundry is stopped.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const modality = params.get("modality");
    if (modality !== "image" && modality !== "audio") {
      throw new GfError("GF_BAD_REQUEST", '"modality" must be image or audio.');
    }
    const offset = Number(params.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new GfError("GF_BAD_REQUEST", '"offset" must be 0 or more.');
    }
    return Response.json(
      await searchGameArt({
        modality,
        offset,
        q: params.get("q") ?? undefined,
        tags: params.get("tags") ?? undefined,
      }),
    );
  } catch (error) {
    return errorResponse(error, "GameArt search");
  }
}

/** POST { pack, gameartId, file, id, kind, pool? }: import as a draft (DEC-384). */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    if (typeof body.gameartId !== "number") {
      throw new GfError("GF_BAD_REQUEST", '"gameartId" must be a number.');
    }
    if (body.pool !== undefined && typeof body.pool !== "string") {
      throw new GfError("GF_BAD_REQUEST", '"pool" must be a row key.');
    }
    const asset = await importGameArt(config, pack, {
      gameartId: body.gameartId,
      file: stringField(body, "file"),
      id: stringField(body, "id"),
      kind: stringField(body, "kind"),
      pool: body.pool,
    });
    return Response.json({ ...(await saved(config, pack)), asset });
  } catch (error) {
    return errorResponse(error, "GameArt import");
  }
}
