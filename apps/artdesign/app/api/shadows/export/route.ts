import { GfError } from "../../../../lib/errors.ts";
import { errorResponse } from "../../../../lib/server/http.ts";
import { localPiece } from "../../../../lib/server/local.ts";
import { workRoot } from "../../../../lib/server/pair.ts";
import { serialize } from "../../../../lib/server/serialize.ts";
import { exportedImage, exportShadows, lastExport } from "../../../../lib/server/shadow-export.ts";
import { isView } from "../../../../lib/shadow.ts";

/** POST { pack, row, make? }: the last export of a painting's three backdrops, or a new one. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { root, config, piece, body } = await localPiece(request);
    const set = await serialize(() =>
      body.make === true
        ? exportShadows(root, config, piece.pack, piece.row)
        : lastExport(root, config, piece.pack, piece.row),
    );
    return Response.json({ set }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, "shadow export");
  }
}

/** GET ?pack&row&view: one exported picture, to this app's own page only. */
export async function GET(request: Request): Promise<Response> {
  try {
    if (request.headers.get("sec-fetch-site") !== "same-origin") {
      throw new GfError("GF_BAD_REQUEST", "Open the export in ArtDesign.");
    }
    const query = new URL(request.url).searchParams;
    const view = query.get("view");
    if (!isView(view)) throw new GfError("GF_BAD_REQUEST", "Choose a view.");
    // The folder's name is a hash of these, so nothing here can name another file.
    const pack = query.get("pack") ?? "";
    // In turn with exports, which swap the folder these are read from.
    const data = await serialize(() =>
      exportedImage(workRoot(), pack, query.get("row") ?? "", view, query.get("v")),
    );
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (error) {
    return errorResponse(error, "shadow export image");
  }
}
