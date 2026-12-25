import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURE_PACKS_DIR } from "./fixture.ts";
import { MEDIA_CACHE_CONTROL, tryServePackMedia } from "./media.ts";
import { type CompiledPack, scanPacks } from "./runtime.ts";

/*
 * #952: compiled pack media over HTTP, with Range (206, Content-Range, Accept-Ranges), caching
 * headers, traversal refused, and every 404 logged.
 */

const LINE = "seal-break.01~vo-01";
let server: Server;
let base = "";
let packs: CompiledPack[] = [];
const logged: { level: string; code: string; message: string }[] = [];

beforeAll(async () => {
  const scan = scanPacks(FIXTURE_PACKS_DIR);
  expect(scan.issues).toEqual([]);
  packs = scan.packs;
  server = createServer((req, res) => {
    void tryServePackMedia(() => packs, req, res, {
      error: (code, message) => logged.push({ level: "error", code, message }),
      debug: (code, message) => logged.push({ level: "debug", code, message }),
    })
      .then((served) => {
        if (!served) {
          res.writeHead(418);
          res.end();
        }
      })
      .catch((error: unknown) => {
        logged.push({ level: "error", code: "test-server", message: String(error) });
        res.writeHead(500);
        res.end();
      });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const story = () => {
  const pack = packs.find((item) => item.id === "test");
  if (!pack) throw new Error("the fixture story did not load");
  return pack;
};

const lineFile = () => {
  const asset = story().manifest.assets[LINE];
  if (asset?.type !== "atomic" || !asset.file) throw new Error(`${LINE} has no file`);
  return { rel: asset.file, bytes: readFileSync(story().files.get(LINE) as string) };
};

describe("pack media routes (#952)", () => {
  it("serves the manifest as JSON", async () => {
    const response = await fetch(`${base}/packs/test/manifest.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(((await response.json()) as { id: string }).id).toBe("test");
  });

  it("serves a media file whole, with Accept-Ranges and caching headers", async () => {
    const { rel, bytes } = lineFile();
    const response = await fetch(`${base}/packs/test/media/${rel}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toBe(MEDIA_CACHE_CONTROL);
    expect(response.headers.get("etag")).toBeTruthy();
    expect(response.headers.get("last-modified")).toBeTruthy();
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it("answers a Range with 206 and Content-Range, and an unsatisfiable one with 416", async () => {
    const { rel, bytes } = lineFile();
    const response = await fetch(`${base}/packs/test/media/${rel}`, {
      headers: { range: "bytes=2-9" },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 2-9/${bytes.length}`);
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes.subarray(2, 10))).toBe(true);

    const past = await fetch(`${base}/packs/test/media/${rel}`, {
      headers: { range: `bytes=${bytes.length + 10}-` },
    });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe(`bytes */${bytes.length}`);
  });

  it("answers a matching If-None-Match with 304", async () => {
    const { rel } = lineFile();
    const first = await fetch(`${base}/packs/test/media/${rel}`);
    await first.arrayBuffer();
    const etag = first.headers.get("etag") ?? "";
    const again = await fetch(`${base}/packs/test/media/${rel}`, {
      headers: { "if-none-match": etag },
    });
    expect(again.status).toBe(304);
  });

  it("serves an asset by id and by its file name", async () => {
    const { bytes } = lineFile();
    for (const path of [`by-id/${LINE}`, `assets/${LINE}.m4a`]) {
      const response = await fetch(`${base}/packs/test/${path}`);
      expect(response.status, path).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
    }
  });

  it("refuses traversal and logs every 404", async () => {
    logged.length = 0;
    const traversal = await fetch(`${base}/packs/test/media/..%2F..%2Fmanifest.json`);
    expect([400, 404]).toContain(traversal.status);
    const dotted = await fetch(`${base}/packs/test/media/%2E%2E/secret`);
    expect([400, 404]).toContain(dotted.status);
    const missing = await fetch(`${base}/packs/test/media/nope.m4a`);
    expect(missing.status).toBe(404);
    const noPack = await fetch(`${base}/packs/nobody/manifest.json`);
    expect(noPack.status).toBe(404);
    expect(logged.filter((entry) => entry.code === "pack-media-404").length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("refuses a write method and leaves other paths to the host", async () => {
    const post = await fetch(`${base}/packs/test/manifest.json`, { method: "POST" });
    expect(post.status).toBe(405);
    const other = await fetch(`${base}/health`);
    expect(other.status).toBe(418);
  });

  it("serves everything a talking picture needs: the voice, its mouth map and the mouths (#1279)", async () => {
    const work = mkdtempSync(join(tmpdir(), "talking-"));
    const before = packs;
    try {
      cpSync(FIXTURE_PACKS_DIR, work, { recursive: true });
      const path = join(work, "test/manifest.json");
      const manifest = JSON.parse(readFileSync(path, "utf8"));
      const { file } = manifest.assets[LINE];
      const map = file.replace(/[^/]+$/, "mouth.json");
      manifest.assets[LINE].mouth_map = map;
      const image = manifest.assets["painting.crossroads"].file;
      manifest.assets.mouths = { type: "atomic", kind: "mouth_set", file: image, frames: 8 };
      const shapes = [{ shape: "X", start: 0, end: 1 }];
      const saved = { sha256: "0".repeat(64), seconds: 1, shapes };
      writeFileSync(join(work, "test", map), JSON.stringify(saved));
      writeFileSync(path, JSON.stringify(manifest));
      const scan = scanPacks(work);
      expect(scan.issues).toEqual([]);
      packs = scan.packs;
      const get = (rel: string) => fetch(`${base}/packs/test/media/${rel}`);
      const answer = await get(map);
      expect(answer.headers.get("content-type")).toContain("application/json");
      expect(await answer.json()).toEqual(saved);
      expect((await get(file)).status).toBe(200);
      expect((await get(image)).status).toBe(200);
      // A map that is gone is reported when the pack loads, and the voice still plays.
      rmSync(join(work, "test", map));
      expect(scanPacks(work).issues.map((item) => item.path)).toEqual([`assets.${LINE}.mouth_map`]);
    } finally {
      packs = before;
      rmSync(work, { recursive: true, force: true });
    }
  });
});
