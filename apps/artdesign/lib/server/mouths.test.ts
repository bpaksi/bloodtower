import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addMouths, candidates, readCandidate } from "./candidates.ts";

const target = { pack: "p", row: "mouth.a" };
const solid = (width: number, height: number, r: number) =>
  getSharp(
    undefined,
    undefined,
  )({
    create: { width, height, channels: 4, background: { r, g: 0, b: 0, alpha: 1 } },
  })
    .png()
    .toBuffer();
const eight = (width = 10) =>
  Promise.all(
    Array.from({ length: 8 }, async (_, at) => ({
      file: `m${at}.png`,
      bytes: await solid(width, 6, at * 30),
    })),
  );
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mouths-"));
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("joins eight pictures into one strip, in the order they came", async () => {
  const take = await addMouths(root, target, await eight());
  expect(take).toMatchObject({ frames: 8, width: 80, height: 6, source: "Mouths" });
  const { image } = await readCandidate(root, target, take.id);
  const { data, info } = (await image?.raw().toBuffer({ resolveWithObject: true })) ?? {};
  const red = Array.from({ length: 8 }, (_, at) => data?.[(at * 10 + 5) * (info?.channels ?? 0)]);
  expect(red).toEqual([0, 30, 60, 90, 120, 150, 180, 210]);
});

it("keeps a strip of eight exactly as it came", async () => {
  const bytes = await solid(160, 20, 9);
  const take = await addMouths(root, target, [{ file: "strip.png", bytes }]);
  expect(take).toMatchObject({ frames: 8, width: 160, height: 20, source: "strip.png" });
  expect((await readCandidate(root, target, take.id)).bytes.equals(bytes)).toBe(true);
});

it("refuses anything that is not eight mouths of one size, and keeps nothing", async () => {
  const files = await eight();
  await expect(addMouths(root, target, files.slice(0, 5))).rejects.toThrow("This is 5.");
  await expect(addMouths(root, target, [])).rejects.toThrow("This is 0.");
  const odd = { file: "odd.png", bytes: await solid(11, 6, 1) };
  await expect(addMouths(root, target, [...files.slice(0, 7), odd])).rejects.toThrow(
    "odd.png is 11 × 6, and m0.png is 10 × 6.",
  );
  await expect(
    addMouths(root, target, [{ file: "s.png", bytes: await solid(81, 6, 1) }]),
  ).rejects.toThrow("not 8 mouths of one width");
  const broken = { file: "broken.png", bytes: Buffer.from("no picture") };
  await expect(addMouths(root, target, [...files.slice(0, 7), broken])).rejects.toThrow(
    "broken.png cannot be opened",
  );
  expect(await candidates(root, target)).toEqual([]);
});
