import { GfError } from "../../../lib/errors.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { towerDesk } from "../../../lib/server/tower.ts";
import type { TowerSettings } from "../../../lib/tower-view.ts";

export const dynamic = "force-dynamic";

/** A window names itself, so its beat ends when it goes. */
function windowName(value: unknown): string {
  if (typeof value !== "string" || !/^[\w-]{1,64}$/.test(value))
    throw new GfError("GF_BAD_REQUEST", '"window" must name the window that asks.');
  return value;
}
function numberField(body: Record<string, unknown>, name: string): number {
  const value = body[name];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new GfError("GF_BAD_REQUEST", `"${name}" must be a number, 0 or more.`);
  return value;
}

/** GET ?window=: the Tower's state, and every change of it, for as long as the window listens. */
export async function GET(request: Request): Promise<Response> {
  try {
    const window = windowName(new URL(request.url).searchParams.get("window"));
    const desk = await towerDesk();
    let stop = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const text = new TextEncoder();
        stop = desk.watch(
          window,
          (view) => controller.enqueue(text.encode(`data: ${JSON.stringify(view)}\n\n`)),
          () => controller.close(),
        );
        request.signal.addEventListener("abort", () => stop(), { once: true });
      },
      cancel: () => stop(),
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        // Kept for the window's next try, the connection would hold Next back when ArtDesign closes.
        connection: "close",
      },
    });
  } catch (error) {
    return errorResponse(error, "Tower state");
  }
}

/**
 * POST { action }. For the Tower itself: "connect", "calibrate", "disconnect", or "set" with a
 * delayMs or a volume. For a beat, with { window, run }: "play", "send", "restore", "flash",
 * "alive", "missed", "finish" and "rest", and "try" for one light or sound, whose answer says in
 * `outcome` whether the Tower took it. And "stage", a problem in the full-screen window.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const body = await jsonBody(request);
    const desk = await towerDesk();
    const action = stringField(body, "action");
    const from = (): [string, number] => [windowName(body.window), numberField(body, "run")];
    switch (action) {
      case "connect":
        await desk.connect();
        break;
      case "calibrate":
        await desk.calibrate();
        break;
      case "disconnect":
        await desk.disconnect();
        break;
      case "set":
        await desk.set({
          ...(body.delayMs === undefined ? {} : { delayMs: body.delayMs }),
          ...(body.volume === undefined ? {} : { volume: body.volume }),
        } as Partial<TowerSettings>);
        break;
      case "play":
        desk.runs.play(...from());
        break;
      case "send":
        desk.runs.send(
          ...from(),
          stringField(body, "clip").slice(0, 120),
          body.command,
          numberField(body, "dueAt"),
        );
        break;
      case "try": {
        const clip = stringField(body, "clip").slice(0, 120);
        const outcome = await desk.runs.tryOut(...from(), clip, body.command);
        return Response.json({ ...desk.view(), outcome });
      }
      case "restore":
        desk.runs.restore(...from());
        break;
      case "flash":
        desk.runs.flash(...from(), numberField(body, "dueAt"));
        break;
      case "alive":
        desk.runs.alive(...from());
        break;
      case "missed":
        desk.runs.missed(...from(), stringField(body, "clip").slice(0, 120));
        break;
      case "rest":
        desk.runs.rest(...from());
        break;
      case "finish":
        desk.runs.finish(...from());
        break;
      case "stage":
        desk.stage(
          windowName(body.window),
          stringField(body, "code").slice(0, 40),
          stringField(body, "message").slice(0, 500),
        );
        break;
      default:
        throw new GfError("GF_BAD_REQUEST", `"${action}" is not something the Tower is asked.`);
    }
    return Response.json(desk.view());
  } catch (error) {
    return errorResponse(error, "Tower");
  }
}
