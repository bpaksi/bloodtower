import { errorResponse, jsonBody } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { noteSound, towerSounds } from "../../../lib/server/tower-sounds.ts";

export const dynamic = "force-dynamic";

/** GET: the Tower's own sounds, from their cards. */
export async function GET(): Promise<Response> {
  try {
    return Response.json({ sounds: await towerSounds() });
  } catch (error) {
    return errorResponse(error, "Tower sounds");
  }
}

/** POST { number, note, lengthMs }: what the author adds to a sound, kept on this Mac. */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const { number, note, lengthMs } = await jsonBody(request);
    await noteSound({ number, note, lengthMs });
    return Response.json({ sounds: await towerSounds() });
  } catch (error) {
    return errorResponse(error, "Tower sounds");
  }
}
