// Research for one piece (#1305). Everything here reads, except `place`, which keeps a take on this
// computer. Nothing writes to a pack.
import { GfError } from "../../../lib/errors.ts";
import { KINDS, type Kind, PLACES, type Place } from "../../../lib/server/board.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { soundFile } from "../../../lib/server/gamefoundry/contract.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin, workRoot } from "../../../lib/server/pair.ts";
import {
  pastePicks,
  placeSound,
  promptFor,
  searchFor,
  soundsOf,
} from "../../../lib/server/research.ts";
import { voicesFor } from "../../../lib/server/voices.ts";

const maybe = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/**
 * One of: `prompt` { pack, beat, clip }; `paste` { pack, beat, clip, text } reads a block of picks;
 * `search` { place, kind, q, offset }; `sounds` { art, zip } lists what is in a piece; `place`
 * { pack, id, art, file, member } keeps a sound as a take of the new piece `id`,
 * or with `take` of one the pack has.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const config = loadConfig();
    const body = await jsonBody(request);
    const text = (name: string) => stringField(body, name);
    const source = { signal: request.signal };
    switch (text("action")) {
      case "prompt": {
        const ask = { pack: text("pack"), beat: text("beat"), clip: text("clip") };
        return Response.json({ prompt: await promptFor(workRoot(), config, ask) });
      }
      case "paste": {
        const ask = { pack: text("pack"), beat: text("beat"), clip: text("clip") };
        return Response.json(await pastePicks(config, { ...ask, text: text("text") }));
      }
      case "search": {
        const place = body.place as Place;
        const kind = body.kind as Kind;
        if (!PLACES.includes(place) || !KINDS.includes(kind))
          throw new GfError("GF_BAD_REQUEST", "Choose where to look, and for what.");
        const offset = Number.isSafeInteger(body.offset) ? Math.max(0, body.offset as number) : 0;
        const q = typeof body.q === "string" ? body.q.trim().slice(0, 200) : "";
        return Response.json(await searchFor(config, { place, kind, q, offset }));
      }
      case "voices":
        return Response.json(await voicesFor(config, text("pack")));
      case "sounds":
        return Response.json(await soundsOf(Number(body.art), maybe(body.zip), source));
      case "place":
        return Response.json(
          await placeSound(workRoot(), config, {
            pack: text("pack"),
            id: text("id"),
            art: Number(body.art),
            file: text("file"),
            member: maybe(body.member),
            take: body.take === true,
          }),
        );
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, "research");
  }
}

/** GET ?art&file&member: one open sound, to hear. Stopping the request stops the wait. */
export async function GET(request: Request): Promise<Response> {
  try {
    if (request.headers.get("sec-fetch-site") !== "same-origin")
      throw new GfError("GF_BAD_REQUEST", "Open the sound in ArtDesign.");
    const query = new URL(request.url).searchParams;
    const { bytes, type } = await soundFile(
      Number(query.get("art")),
      query.get("file") ?? "",
      maybe(query.get("member")),
      { signal: request.signal },
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": type,
        "cache-control": "private, max-age=600",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
      },
    });
  } catch (error) {
    if (request.signal.aborted) {
      console.debug("[research] the author stopped a sound that was being fetched");
      return new Response(null, { status: 499 });
    }
    return errorResponse(error, "research sound");
  }
}
