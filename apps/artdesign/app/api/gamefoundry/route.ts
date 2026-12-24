import { foundryStatus } from "../../../lib/gamefoundry-status.ts";
import { gamefoundryStatus } from "../../../lib/server/gamefoundry/health.ts";
import { DEFAULT_URL } from "../../../lib/server/gamefoundry/request.ts";
import { errorResponse } from "../../../lib/server/http.ts";

export const dynamic = "force-dynamic";

/** The computer GameFoundry is on, by name. Never its whole address. */
function host(): string {
  const url = process.env.GAMEFOUNDRY_URL || DEFAULT_URL;
  if (!URL.canParse(url)) return "An address that cannot be read";
  const { hostname } = new URL(url);
  return /^(localhost|127\.|\[::1\])/.test(hostname) ? "This computer" : hostname;
}

/** GET: whether GameFoundry answers, and each part of it. A stopped one is an answer, not an error. */
export async function GET(): Promise<Response> {
  try {
    return Response.json(foundryStatus(await gamefoundryStatus(), host()));
  } catch (error) {
    return errorResponse(error, "GameFoundry status");
  }
}
