import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addCandidate, candidateImage, candidates } from "./candidates.ts";
import { takeForm } from "./http.ts";
import { checkOrigin, connection, createLink, workRoot } from "./pair.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "workbench-"));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});
const origin = "http://localhost:4799";
const target = { pack: "ruined-keep", row: "assets:watching" };
async function ticket() {
  const link = await createLink(root, "thread-A", target.pack, target.row, origin);
  return link.split("#pair=")[1] ?? "";
}
const pair = (key: string, row = target.row) =>
  connection(root, "pair", key, origin, target.pack, row);
it("rejects foreign requests, mismatched rows, concurrent replay and disconnected sessions", async () => {
  const token = await ticket();
  expect(() => checkOrigin("https://foreign.test", "localhost:4799")).toThrow();
  expect(() => checkOrigin(origin, "localhost:4800")).toThrow();
  await expect(pair(token, "assets:herald")).rejects.toThrow();
  await expect(
    connection(root, "pair", token, "http://localhost:4800", target.pack, target.row),
  ).rejects.toThrow();
  const results = await Promise.allSettled([pair(token), pair(token)]);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  const session = results.find((r) => r.status === "fulfilled")?.value?.session ?? "";
  expect((await connection(root, "resume", session, origin, "", ""))?.thread).toBe("thread-A");
  await connection(root, "disconnect", session, origin, "", "");
  await expect(connection(root, "resume", session, origin, "", "")).rejects.toThrow();
});
it("expires a link after five minutes", async () => {
  vi.useFakeTimers();
  const token = await ticket();
  vi.advanceTimersByTime(300001);
  await expect(pair(token)).rejects.toThrow();
});
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
it("keeps duplicate names independent across restarts and rows, reports missing images", async () => {
  const a = await addCandidate(root, target, "study.png", "v1", image);
  const b = await addCandidate(root, target, "study.png", "v2", image);
  expect(a.id).not.toBe(b.id);
  expect(await candidates(root, { ...target, pack: "base" })).toEqual([]);
  expect(await candidates(root, { ...target, row: "assets:herald" })).toEqual([]);
  const dir = join(root, "candidates");
  rmSync(join(dir, readdirSync(dir)[0] ?? "", a.id, "image"));
  expect(await candidates(root, target)).toEqual(
    expect.arrayContaining([
      { ...a, missing: true },
      { ...b, missing: false },
    ]),
  );
});
it("rejects traversal and invalid pixels and recovers after a failed write", async () => {
  await expect(addCandidate(root, target, "../final.png", null, image)).rejects.toThrow();
  await expect(
    addCandidate(root, target, "image.png", null, image.subarray(0, 40)),
  ).rejects.toThrow();
  const path = join(root, "candidates");
  writeFileSync(path, "blocked");
  await expect(addCandidate(root, target, "image.png", null, image)).rejects.toThrow();
  rmSync(path);
  await addCandidate(root, target, "image.png", null, image);
  expect(await candidates(root, target)).toHaveLength(1);
});

it("disconnects cleanly after expiry", async () => {
  vi.useFakeTimers();
  const tab = await pair(await ticket());
  vi.advanceTimersByTime(8 * 3600000 + 1);
  expect(await connection(root, "disconnect", tab?.session ?? "", origin, "", "")).toBeNull();
});
it("reads persisted records in a fresh process and isolates corrupt metadata", async () => {
  const good = await addCandidate(root, target, "good.png", null, image);
  const bad = await addCandidate(root, target, "bad.png", null, image);
  const dir = join(root, "candidates");
  writeFileSync(join(dir, readdirSync(dir)[0] ?? "", bad.id, "info.json"), "{");
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {candidates} from "./candidates.ts"; console.log(JSON.stringify(await candidates(process.argv[1],JSON.parse(process.argv[2]))))',
      root,
      JSON.stringify(target),
    ],
    { cwd: new URL(".", import.meta.url), encoding: "utf8", stdio: "pipe" },
  );
  expect(JSON.parse(output)).toEqual([
    { ...good, missing: false },
    expect.objectContaining({ id: bad.id, unreadable: true }),
  ]);
});

it("uses the same home for tilde and blank settings", () => {
  expect(workRoot(" ~/art ", "/home/test")).toBe("/home/test/art/.artdesign");
  expect(workRoot("  ", "/home/test")).toBe("/home/test/.artdesign");
});
it("disconnects a missing tab without leaving it stuck", async () => {
  expect(await connection(root, "disconnect", "gone", origin, "", "")).toBeNull();
});
it("reads multipart without content length but caps actual bytes", async () => {
  const form = new FormData();
  form.set("file", new Blob(["valid"]), "image.png");
  const request = new Request(origin, { method: "POST", body: form });
  request.headers.delete("content-length");
  const result = await takeForm(request);
  expect(await (result.file as File).text()).toBe("valid");
  const large = new FormData();
  large.set("file", new Blob([new Uint8Array(51 * 1024 * 1024)]), "huge.png");
  await expect(takeForm(new Request(origin, { method: "POST", body: large }))).rejects.toThrow(
    /16 MiB/,
  );
});
it("preserves the original brief and isolates candidate bytes by pack and row", async () => {
  const item = await addCandidate(root, target, "study.png", "v1", image, "Original brief");
  expect(await candidates(root, target)).toContainEqual(
    expect.objectContaining({ brief: "Original brief", revision: "v1" }),
  );
  const response = await candidateImage(root, target, item.id);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
  await expect(candidateImage(root, { ...target, pack: "base" }, item.id)).rejects.toThrow();
  await expect(candidateImage(root, { ...target, row: "assets:other" }, item.id)).rejects.toThrow();
  await expect(candidateImage(root, target, `../${item.id}`)).rejects.toThrow();
});
