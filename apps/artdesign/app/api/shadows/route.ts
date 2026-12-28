import { errorResponse } from "../../../lib/server/http.ts";
import { localPiece } from "../../../lib/server/local.ts";
import { openShadows } from "../../../lib/server/shadows.ts";

/** POST { pack, row }: a painting and the shadows saved for it. Saving goes through /api/authoring. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { config, piece } = await localPiece(request);
    return Response.json(await openShadows(config, piece.pack, piece.row));
  } catch (error) {
    return errorResponse(error, "shadows");
  }
}
