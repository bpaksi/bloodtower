// A SIMULATED GameFoundry for the tests, never used by the app. It answers in the shapes recorded in
// `fixtures/`, and follows the published 0.4.0 contract for the requests that change something. Its
// pictures are drawn here: nothing in it comes from the real catalog or library.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";

// biome-ignore lint/suspicious/noExplicitAny: recorded JSON, reshaped freely
type Json = Record<string, any>;

const recorded = (name: string): Json =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));

/** A picture with enough in it to be told from any other. */
export function drawn(seed: number, width = 640, height = 360): Promise<Buffer> {
  const hue = (n: number) => `hsl(${(seed * 97 + n * 60) % 360} 60% ${25 + n * 12}%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 640 360"><rect width="640" height="360" fill="${hue(0)}"/><circle cx="${(seed * 131) % 640}" cy="120" r="90" fill="${hue(3)}"/><rect x="${(seed * 53) % 500}" y="190" width="150" height="170" fill="${hue(1)}"/></svg>`;
  return getSharp(undefined, undefined)(Buffer.from(svg)).png().toBuffer();
}

/** A short recording, told from the others by its samples. */
export function played(seed: number): Buffer {
  const bytes = Buffer.alloc(44 + 16_000);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(16_000, 40);
  for (let i = 0; i < 8000; i++)
    bytes.writeInt16LE(Math.round(Math.sin(i * seed * 0.01) * 9000), 44 + i * 2);
  return bytes;
}

export type Simulated = {
  handle: (request: Request) => Promise<Response>;
  /** Every request, as "METHOD /path". */
  asked: string[];
  /** Whether a language model is installed. */
  model: boolean;
  /** Why the installed model gives no answer: too slow for GameFoundry, or not to be reached. */
  fails: "slow" | "unreachable" | null;
  /** Lose the answer to the next request that changes something, after it was carried out. */
  dropNext: boolean;
  /** How long the first play of a sound takes. */
  fetchMs: number;
  /** The museum answers. */
  museum: boolean;
  /** Mouth maps: made, behind another one, or switched off. */
  mouths: "ready" | "busy" | "off";
  /** The words that came with each recording. */
  spoken: string[];
  sessions: Map<string, Json>;
};

export function simulated(): Simulated {
  const downloaded = new Set<number>();
  const sim: Simulated = {
    handle,
    asked: [],
    model: false,
    fails: null,
    dropNext: false,
    fetchMs: 0,
    museum: true,
    mouths: "ready",
    spoken: [],
    sessions: new Map(),
  };
  const art = (id: number): Json => {
    const item = structuredClone(recorded("art-item"));
    item.id = id;
    item.title = `Open piece ${id}`;
    item.attribution.creditLine = `"Open piece ${id}" by A. Maker (CC-BY 3.0)`;
    item.files[0].name = `piece-${id}.${id === 4 ? "wav" : "png"}`;
    item.files[0].cached = downloaded.has(id);
    item.previewUrls = id === 3 ? [] : item.previewUrls;
    return item;
  };
  /** Open sounds: 21 is one file, 22 is a zip, 23 is share-alike, 24 is one ArtDesign cannot play. */
  const opened = new Set<number>();
  const heard = new Set<string>();
  const sound = (id: number): Json => {
    const item = art(id);
    const packed = id === 22;
    return {
      ...item,
      title: { 21: "Mild wind", 22: "Footsteps", 23: "Church bell" }[id] ?? `Open sound ${id}`,
      modality: "sfx",
      previewUrls: [],
      licenses: id === 23 ? ["CC-BY-SA 3.0"] : ["CC0"],
      attribution: {
        ...item.attribution,
        required: id === 23,
        creditLine: `"Sound ${id}" by B. Maker`,
        author: "B. Maker",
        licenses: id === 23 ? ["CC-BY-SA 3.0"] : ["CC0"],
      },
      files: [
        {
          ...item.files[0],
          name: packed ? "steps.zip" : `sound-${id}.${id === 24 ? "flac" : "wav"}`,
          mediaType: packed ? "application/zip" : "audio/wav",
          cached: heard.has(String(id)),
        },
      ],
      sound: {
        playable: true,
        packed,
        loop: false,
        category: id === 21 ? "ambience" : "effects",
        size: id === 21 ? "15.7 Mb" : "71 Kb",
        seconds: null,
        licence: { shareAlike: id === 23, gplOnly: false },
      },
    };
  };
  const inZip = ["boots/0.wav", "gravel/1.wav"];
  const work = (id: string): Json => {
    const pictureUrl = `https://www.artic.edu/iiif/2/fa81bfb9-5a07-5e3c-33b4-${id.padStart(12, "0")}/full/843,/0/default.jpg`;
    return {
      id,
      museum: "artic",
      title: `Museum piece ${id}`,
      artist: "C. Painter",
      date: "1883",
      credit: "Art Institute of Chicago",
      modality: "image",
      url: `https://www.artic.edu/artworks/${id}`,
      licenses: ["CC0"],
      attribution: { creditLine: "" },
      previewUrls: [pictureUrl],
      pictureUrl,
      files: [],
    };
  };
  const kinds: [string, string][] = [
    ["png", "image"],
    ["md", "document"],
    ["psd", "image"],
    ["wav", "audio"],
  ];
  const reference = (id: number): Json => {
    const [ext, modality] = kinds[id - 1] ?? ["png", "image"];
    return {
      ...structuredClone(recorded("reference-item")),
      id,
      title: `Library page ${id}`,
      path: `study-a/items/page-${id}.${ext}`,
      modality,
      summary: `What library page ${id} is about.`,
      content: `The opening of library page ${id}.`,
    };
  };
  const thinks = () => sim.model && sim.fails === null;
  // Both reasons as the real 0.2.0 words them.
  const why = (none: string) =>
    thinks()
      ? null
      : sim.model && sim.fails === "slow"
        ? "Timed out waiting for model host at http://models.example/v1"
        : none;
  const page = (items: Json[]) => ({ total: items.length, hasMore: false, items });
  const turn = (session: Json, input: string) => {
    session.turns.push({
      turn: session.turns.length + 1,
      kind: session.turns.length === 0 ? "initial" : "refinement",
      input,
      modelUsed: thinks(),
      fallbackReason: why("Unable to reach model host"),
      timestamp: new Date(0).toISOString(),
    });
    session.modelUsed = thinks();
    session.fallbackReason = why("Unable to reach model host");
    session.brief.traits.push(input);
    session.brief.mood = ["quiet dread"];
    session.brief.negativeNotes = ["lettering"];
    session.candidates = [art(1), art(2)];
    return session;
  };

  async function handle(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const path = decodeURIComponent(pathname);
    sim.asked.push(`${request.method} ${path}`);
    const missing = () => Response.json({ detail: "not found" }, { status: 404 });
    const png = async (bytes: Promise<Buffer>) =>
      new Response(new Uint8Array(await bytes), { headers: { "content-type": "image/png" } });
    const wav = (seed: number) =>
      new Response(new Uint8Array(played(seed)), { headers: { "content-type": "audio/wav" } });
    if (path === "/api/mouth-map" && request.method === "POST") return mouths(request);
    const body: Json = request.method === "GET" ? {} : ((await request.json()) as Json);
    if (path === "/health") {
      const health = recorded("health");
      health.modelHost = sim.model
        ? { available: true, url: "http://models.example/v1", models: ["example"] }
        : { available: true, url: "http://models.example/v1", models: [] };
      health.mouthMap =
        sim.mouths === "off"
          ? { available: false, reason: "No Rhubarb at /opt/rhubarb" }
          : { available: true, rhubarb: "1.14.0" };
      return Response.json(health);
    }
    if (path === "/api/references/search") {
      const q = searchParams.get("q") ?? "";
      const kind = searchParams.get("modality");
      const found = [1, 2, 3, 4]
        .map(reference)
        .filter(({ modality }) => !kind || modality === kind);
      return Response.json(page(q === "nothing" ? [] : found));
    }
    if (path === "/api/art/search") {
      const type = searchParams.get("type");
      if (type === "ambience" || type === "effects" || type === "music") {
        const ids = type === "ambience" ? [21] : type === "effects" ? [22, 23] : [];
        return Response.json(page(ids.map(sound)));
      }
      return Response.json(page((type === "audio" ? [4] : [1, 2, 3]).map(art)));
    }
    if (path === "/api/museums/search")
      return Response.json({
        ...page(sim.museum ? [work("501")] : []),
        errors: sim.museum ? [] : [{ museum: "artic", reason: "no answer from http://10.0.0.1" }],
      });
    let match = path.match(/^\/api\/museums\/artic\/works\/(\d+)$/);
    if (match) return match[1] === "501" ? Response.json(work("501")) : missing();
    match = path.match(/^\/api\/references\/items\/(\d+)$/);
    if (match) return Response.json(reference(Number(match[1])));
    match = path.match(/^\/api\/references\/files\/study-a\/items\/page-(\d+)\.png$/);
    if (match) return png(drawn(100 + Number(match[1])));
    if (path === "/api/references/files/study-a/items/page-4.wav") return wav(104);
    match = path.match(/^\/api\/art\/assets\/(\d+)(\/.*)?$/);
    if (match) {
      const id = Number(match[1]);
      if (id > 90) return missing();
      if (id > 20) {
        if (!match[2]) return Response.json(sound(id));
        if (match[2] === "/sounds") {
          if (searchParams.get("open")) opened.add(id);
          const open = opened.has(id);
          return Response.json({
            assetId: id,
            sounds: open
              ? inZip.map((name) => ({
                  name,
                  archive: "steps.zip",
                  size: "9 Kb",
                  mediaType: "audio/wav",
                  cached: true,
                  seconds: 1,
                  streamUrl: "http://elsewhere.example/never-follow-this",
                }))
              : [],
            archives: [
              { name: "steps.zip", size: "71 Kb", state: open ? "open" : "closed", reason: null },
            ],
          });
        }
        if (id === 23)
          return Response.json({ detail: "The site did not give the file." }, { status: 502 });
        if (searchParams.get("fetch") !== "true") return missing();
        const member = searchParams.get("member");
        if (id === 22 && !inZip.includes(member ?? "")) return missing();
        if (!heard.has(String(id)))
          await new Promise((resolve) => setTimeout(resolve, sim.fetchMs));
        heard.add(String(id));
        return wav(id + (member ? inZip.indexOf(member) + 1 : 0));
      }
      if (!match[2]) return Response.json(art(id));
      if (match[2] === "/cache" && request.method === "POST") {
        // Piece 3 stands for one whose site no longer has the file.
        if (id !== 3) downloaded.add(id);
        return Response.json({ assetId: id, cachedFilesCount: id === 3 ? 0 : 1 });
      }
      if (!downloaded.has(id)) return missing();
      return id === 4 ? wav(id) : png(drawn(id));
    }
    if (path.startsWith("/api/concepts")) {
      const answer = concepts(path, body, request.method);
      if (request.method === "GET" || !sim.dropNext) return answer;
      sim.dropNext = false;
      return Response.json({ detail: "interrupted" }, { status: 503 });
    }
    return missing();
  }

  /** A map as long as the recording, one shape for every fifth of a second. */
  async function mouths(request: Request): Promise<Response> {
    const no = (status: number, detail: string) => Response.json({ detail }, { status });
    const type = request.headers.get("content-type") ?? "";
    if (!["audio/wav", "audio/ogg", "audio/mp4"].includes(type))
      return no(415, "Send a WAV, OGG or M4A recording.");
    if (sim.mouths === "off") return no(503, "Mouth maps are off.");
    if (sim.mouths === "busy") return no(429, "Another mouth map is being made. Try again.");
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length === 0) return no(400, "There is no recording.");
    sim.spoken.push(decodeURIComponent(request.headers.get("mouth-map-words") ?? ""));
    const seconds =
      bytes.toString("latin1", 0, 4) === "RIFF"
        ? Math.round(((bytes.length - 44) / bytes.readUInt32LE(28)) * 100) / 100
        : 1;
    const shapes = [];
    for (let at = 0; at < seconds; at = Math.round((at + 0.2) * 100) / 100)
      shapes.push({
        shape: "XABCDEFGH"[shapes.length % 9],
        start: at,
        end: Math.min(seconds, Math.round((at + 0.2) * 100) / 100),
      });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return Response.json({ shapes, seconds, sha256, rhubarb: "1.14.0" });
  }

  function concepts(path: string, body: Json, method: string): Response {
    if (path === "/api/concepts") {
      if (method === "GET") {
        const items = [...sim.sessions.values()].reverse().map((session) => ({
          id: session.id,
          subject: session.brief.subject,
          turnCount: session.turns.length,
          updatedAt: session.updatedAt,
        }));
        return Response.json({ items, total: items.length });
      }
      const session = structuredClone(recorded("concept"));
      session.id = `concept-${sim.sessions.size + 1}`;
      session.initialPrompt = body.prompt;
      session.brief = { ...session.brief, subject: body.prompt, traits: [], styleNotes: [] };
      session.turns = [];
      sim.sessions.set(session.id, turn(session, body.prompt));
      return Response.json(session, { status: 201 });
    }
    const [, id = "", rest] = path.match(/^\/api\/concepts\/([^/]+)(?:\/(.+))?$/) ?? [];
    const session = sim.sessions.get(id);
    if (!session) return Response.json({ detail: "not found" }, { status: 404 });
    if (rest === "refine") turn(session, body.feedback);
    return Response.json(session);
  }

  return sim;
}

/** The same over HTTP, for the browser specs. Resolves to a way to stop it. */
export async function serveSimulated(sim: Simulated, port: number): Promise<() => Promise<void>> {
  const server: Server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      const answer = await sim.handle(
        new Request(`http://127.0.0.1:${port}${incoming.url}`, {
          method: incoming.method ?? "GET",
          headers: Object.entries(incoming.headersDistinct).map(([name, all]): [string, string] => [
            name,
            (all ?? []).join(", "),
          ]),
          ...(incoming.method !== "GET" ? { body: Buffer.concat(chunks) } : {}),
        }),
      );
      outgoing.writeHead(answer.status, Object.fromEntries(answer.headers));
      outgoing.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) {
      console.error("[simulated GameFoundry]", error);
      outgoing.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return () =>
    new Promise((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
}
