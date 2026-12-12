import { errorText, GfError } from "../../../../lib/errors.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { DROP_MAX_BYTES } from "../../../../lib/server/draft.ts";
import { errorResponse, saved } from "../../../../lib/server/http.ts";
import { studioAttachGlow } from "../../../../lib/server/studio.ts";

/**
 * POST multipart { pack, id, file, final? }: put the author's own glow mask on a picture. The mask
 * is a draft (DEC-384).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      throw new GfError("GF_BAD_REQUEST", `the body is not a form: ${errorText(error)}`);
    }
    const pack = form.get("pack");
    const id = form.get("id");
    const file = form.get("file");
    if (typeof pack !== "string" || typeof id !== "string" || !(file instanceof File)) {
      throw new GfError("GF_BAD_REQUEST", '"pack", "id" and "file" are required.');
    }
    if (file.size > DROP_MAX_BYTES) {
      throw new GfError("GF_DROP_INVALID", "the mask is too large.");
    }
    const config = loadConfig();
    const glow = await studioAttachGlow(
      config,
      pack,
      id,
      new Uint8Array(await file.arrayBuffer()),
      { final: form.get("final") === "true" },
    );
    return Response.json({ ...(await saved(config, pack)), glow });
  } catch (error) {
    return errorResponse(error, "glow mask");
  }
}
