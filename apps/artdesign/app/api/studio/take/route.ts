import { GfError } from "../../../../lib/errors.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse, saved, takeForm } from "../../../../lib/server/http.ts";
import { serialize } from "../../../../lib/server/serialize.ts";
import { studioAddTake } from "../../../../lib/server/studio.ts";

/**
 * POST multipart { pack, id, file, timing?, final? }: give one asset a new take from the author's
 * own file. `timing` is a voice line's `line.json`. The take is a draft (DEC-384), and a final asset
 * is replaced only with `final` set to `true`.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { pack, id, file, timing, final } = await takeForm(
      request,
      "Choose one file up to 50 MiB.",
    );
    if (typeof pack !== "string" || typeof id !== "string" || !(file instanceof File)) {
      throw new GfError("GF_BAD_REQUEST", '"pack", "id" and "file" are required.');
    }
    if (timing !== undefined && !(timing instanceof File)) {
      throw new GfError("GF_BAD_REQUEST", '"timing" must be a file.');
    }
    if (final !== undefined && final !== "true" && final !== "false") {
      throw new GfError("GF_BAD_REQUEST", '"final" must be true or false.');
    }
    const bytes = async (part: File) => new Uint8Array(await part.arrayBuffer());
    const input = {
      id,
      file: { name: file.name, bytes: await bytes(file) },
      timing: timing === undefined ? undefined : await bytes(timing),
      final: final === "true",
    };
    const config = loadConfig();
    return await serialize(async () => {
      const take = await studioAddTake(config, pack, input);
      return Response.json({ ...(await saved(config, pack)), take });
    });
  } catch (error) {
    return errorResponse(error, "add a take");
  }
}
