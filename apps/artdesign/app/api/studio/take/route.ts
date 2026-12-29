import { GfError } from "../../../../lib/errors.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse, saved, takeForm } from "../../../../lib/server/http.ts";
import { serialize } from "../../../../lib/server/serialize.ts";
import { studioAddTake } from "../../../../lib/server/studio.ts";

/**
 * POST multipart { pack, id, file, timing? }: give one asset a new take from the author's
 * own file. `timing` is a voice line's `line.json`.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { pack, id, file, timing } = await takeForm(request, "Choose one file up to 50 MiB.");
    if (typeof pack !== "string" || typeof id !== "string" || !(file instanceof File)) {
      throw new GfError("GF_BAD_REQUEST", '"pack", "id" and "file" are required.');
    }
    if (timing !== undefined && !(timing instanceof File)) {
      throw new GfError("GF_BAD_REQUEST", '"timing" must be a file.');
    }
    const bytes = async (part: File) => new Uint8Array(await part.arrayBuffer());
    const input = {
      id,
      file: { name: file.name, bytes: await bytes(file) },
      timing: timing === undefined ? undefined : await bytes(timing),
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
