// A folder for each picture made by hand (#1301). It writes only new files in the pictures folder, and
// nothing in a pack.
import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin, workRoot } from "../../../lib/server/pair.ts";
import {
  choosePictures,
  linkPictures,
  lookForPictures,
  pictureFolders,
  typedOf,
  unlinkPictures,
  writeMissing,
  writePictures,
} from "../../../lib/server/pictures.ts";
import { serialize } from "../../../lib/server/serialize.ts";

const texts = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    throw new GfError("GF_BAD_REQUEST", `"${name}" must be a list of names.`);
  return value;
};
const maybe = (body: Record<string, unknown>, name: string): string | undefined =>
  body[name] === undefined ? undefined : stringField(body, name);

/**
 * One of: `state` { pack, row? } says which folders there are; `folder` { path } chooses the pictures
 * folder; `write` writes one piece's folder, and `missing` { pack, beat? } one for each picture that is
 * not there yet; `look` { pack, rows } takes what was saved; `link` and `unlink` say whose a folder is.
 */
export async function POST(request: Request) {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const root = workRoot();
    const config = loadConfig();
    const body = await jsonBody(request);
    const action = stringField(body, "action");
    if (action === "folder") {
      const path = stringField(body, "path");
      await serialize(() => choosePictures(root, config, path));
      return Response.json({ ok: true });
    }
    const pack = stringField(body, "pack");
    const piece = () => ({
      pack,
      beat: stringField(body, "beat"),
      clip: stringField(body, "clip"),
    });
    switch (action) {
      case "state":
        return Response.json(await pictureFolders(root, pack, maybe(body, "row")));
      case "write": {
        const { want } = body;
        if (typeof want !== "string" || want.length > 5000)
          throw new GfError("GF_BAD_REQUEST", '"want" is missing or wrong.');
        const ask = {
          ...piece(),
          want,
          moods: body.moods === true,
          files: texts(body.files, "files"),
        };
        return Response.json(await serialize(() => writePictures(root, config, ask)));
      }
      case "missing": {
        const ask = {
          pack,
          beat: maybe(body, "beat"),
          typed: typedOf(body.typed),
          sure: body.sure === true,
        };
        return Response.json(await serialize(() => writeMissing(root, config, ask)));
      }
      case "look":
        // It waits its turn only to keep a take, not while a picture is read.
        return Response.json(await lookForPictures(root, pack, texts(body.rows, "rows")));
      case "link": {
        const ask = { ...piece(), path: stringField(body, "path") };
        await serialize(() => linkPictures(root, config, ask));
        return Response.json({ ok: true });
      }
      case "unlink": {
        const row = stringField(body, "row");
        await serialize(() => unlinkPictures(root, pack, row));
        return Response.json({ ok: true });
      }
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, "pictures");
  }
}
