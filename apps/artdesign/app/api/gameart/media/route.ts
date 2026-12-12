import { gameArtMedia } from "../../../../lib/server/gameart.ts";
import { errorResponse } from "../../../../lib/server/http.ts";

/** GET ?id=<catalog id>&file=<name>: one catalog file, for the search panel's previews. */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const { bytes, type } = await gameArtMedia(
      Number(params.get("id") ?? Number.NaN),
      params.get("file") ?? "",
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error, "GameArt media");
  }
}
