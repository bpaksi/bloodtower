import type { AtomicKind } from "@dark-tower/pack-core";
import type { AssetTags } from "../../../../lib/authoring.ts";
import { errorText, GfError } from "../../../../lib/errors.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { addDraftAsset } from "../../../../lib/server/draft.ts";
import { errorResponse, saved } from "../../../../lib/server/http.ts";
import { serialize } from "../../../../lib/server/serialize.ts";

const text = (form: FormData, name: string): string | undefined => {
  const value = form.get(name);
  return typeof value === "string" && value !== "" ? value : undefined;
};

/** The `tags` field: JSON `{ tags: string[], character?, mood?, caption? }`. */
function tagsOf(form: FormData): AssetTags | undefined {
  const raw = text(form, "tags");
  if (raw === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new GfError("GF_BAD_REQUEST", `"tags" is not JSON: ${errorText(error)}`);
  }
  const ok = (v: unknown) => v === undefined || typeof v === "string";
  if (
    typeof value !== "object" ||
    value === null ||
    !Array.isArray((value as AssetTags).tags) ||
    (value as AssetTags).tags.some((tag) => typeof tag !== "string") ||
    !ok((value as AssetTags).character) ||
    !ok((value as AssetTags).mood) ||
    !ok((value as AssetTags).caption)
  ) {
    throw new GfError(
      "GF_BAD_REQUEST",
      '"tags" must be { tags: string[], character?, mood?, caption? }.',
    );
  }
  const { tags, character, mood, caption } = value as AssetTags;
  return { tags, character, mood, caption };
}

/**
 * POST multipart { pack, id, kind, file?, text?, prompt?, pool?, tags? }: add a draft asset from a
 * dropped file or a brainstormed variant. It is always a draft (DEC-384).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      throw new GfError("GF_BAD_REQUEST", `the body is not a form: ${errorText(error)}`);
    }
    const pack = text(form, "pack");
    const id = text(form, "id");
    const kind = text(form, "kind");
    if (pack === undefined || id === undefined || kind === undefined) {
      throw new GfError("GF_BAD_REQUEST", '"pack", "id" and "kind" are required.');
    }
    const upload = form.get("file");
    const file =
      upload instanceof File
        ? { name: upload.name, bytes: new Uint8Array(await upload.arrayBuffer()) }
        : undefined;
    const config = loadConfig();
    // One write of the pack at a time, so a save of the open beat is never lost under this one.
    const result = await serialize(() =>
      addDraftAsset(config, pack, {
        id,
        kind: kind as AtomicKind,
        file,
        text: text(form, "text"),
        prompt: text(form, "prompt"),
        pool: text(form, "pool"),
        tags: tagsOf(form),
      }),
    );
    return Response.json({ ...(await saved(config, pack)), asset: result });
  } catch (error) {
    return errorResponse(error, "draft asset");
  }
}
