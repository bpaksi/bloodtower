import { GfError } from "../../../lib/errors.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { checkOrigin } from "../../../lib/server/pair.ts";
import { towerDesk } from "../../../lib/server/tower.ts";
import type { TowerSettings } from "../../../lib/tower-view.ts";

export const dynamic = "force-dynamic";

/** GET: the Tower's state, and every change of it, for as long as the window listens. */
export async function GET(request: Request): Promise<Response> {
  try {
    const desk = await towerDesk();
    let stop = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const text = new TextEncoder();
        const leave = desk.watch(
          (view) => controller.enqueue(text.encode(`data: ${JSON.stringify(view)}\n\n`)),
          () => {
            stop = () => {};
            controller.close();
          },
        );
        stop = leave;
        request.signal.addEventListener("abort", () => stop(), { once: true });
      },
      cancel: () => stop(),
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, "Tower state");
  }
}

/** POST { action }: "connect", "calibrate", "disconnect", or "set" with a delayMs or a volume. */
export async function POST(request: Request): Promise<Response> {
  try {
    checkOrigin(request.headers.get("origin"), request.headers.get("host"));
    const body = await jsonBody(request);
    const desk = await towerDesk();
    const action = stringField(body, "action");
    if (action === "connect") await desk.connect();
    else if (action === "calibrate") await desk.calibrate();
    else if (action === "disconnect") await desk.disconnect();
    else if (action === "set")
      await desk.set({
        ...(body.delayMs === undefined ? {} : { delayMs: body.delayMs }),
        ...(body.volume === undefined ? {} : { volume: body.volume }),
      } as Partial<TowerSettings>);
    else throw new GfError("GF_BAD_REQUEST", `"${action}" is not something the Tower is asked.`);
    return Response.json(desk.view());
  } catch (error) {
    return errorResponse(error, "Tower");
  }
}
