// The mouth map of a recorded line (#1279), against the simulated GameFoundry and against answers
// that break its contract. No real map was made for these.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mouthMap } from "./contract.ts";
import { gamefoundryStatus } from "./health.ts";
import { played, serveSimulated, simulated } from "./simulated.ts";

const bytes = played(3);
const line = { bytes, type: "wav", words: "The road\n is closed — go.", seconds: 1 };
const url = "http://gamefoundry.test:8000";
const from = (sim: ReturnType<typeof simulated>) => ({
  url,
  fetch: ((input: URL, init: RequestInit) => sim.handle(new Request(input, init))) as typeof fetch,
});
const answer = (change: object = {}) => ({
  url,
  fetch: (async () =>
    Response.json({
      shapes: [
        { shape: "X", start: 0, end: 0.4 },
        { shape: "F", start: 0.4, end: 1 },
      ],
      seconds: 1,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      rhubarb: "1.14.0",
      ...change,
    })) as typeof fetch,
});

beforeEach(() => {
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it("sends the recording as it is, with its words in a header, and waits past GameFoundry's own limit", async () => {
  const limits = vi.spyOn(AbortSignal, "timeout");
  const sim = simulated();
  const map = await mouthMap(line, from(sim));
  expect(sim.asked).toEqual(["POST /api/mouth-map"]);
  expect(sim.spoken).toEqual(["The road is closed — go."]);
  expect(limits.mock.calls.flat()).toEqual([200_000]);
  expect(map.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  expect(map.seconds).toBe(1);
  expect(map.shapes[0]).toEqual({ shape: "X", start: 0, end: 0.2 });
  expect(map.shapes.at(-1)?.end).toBe(1);
});

it("gets the same map over real HTTP", async () => {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  const sim = simulated();
  const stop = await serveSimulated(sim, port);
  try {
    const map = await mouthMap(line, { url: `http://127.0.0.1:${port}` });
    expect(map.shapes).toHaveLength(5);
    expect(sim.spoken).toEqual(["The road is closed — go."]);
  } finally {
    await stop();
  }
});

it("can be asked again later when GameFoundry is stopped, busy or has maps switched off", async () => {
  const sim = simulated();
  const refuse = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await expect(mouthMap(line, { url, fetch: refuse })).rejects.toMatchObject({
    code: "GF_AI_OFFLINE",
  });
  sim.mouths = "busy";
  await expect(mouthMap(line, from(sim))).rejects.toMatchObject({
    code: "GF_AI_OFFLINE",
    message: "GameFoundry: Another mouth map is being made. Try again.",
  });
  expect(await gamefoundryStatus(from(sim))).toMatchObject({
    capabilities: { mouths: { state: "ready" } },
  });
  sim.mouths = "off";
  await expect(mouthMap(line, from(sim))).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
  expect(await gamefoundryStatus(from(sim))).toMatchObject({
    capabilities: { mouths: { state: "off", why: "Mouth maps are switched off." } },
  });
});

it.each([
  [400, "GF_AI_RESPONSE"],
  [408, "GF_AI_OFFLINE"],
  [413, "GF_AI_RESPONSE"],
  [422, "GF_AI_RESPONSE"],
  [502, "GF_AI_RESPONSE"],
  [504, "GF_AI_OFFLINE"],
])("gives GameFoundry's own reason for a %i", async (status, code) => {
  const says = (async () =>
    Response.json({ detail: "The recording is silent." }, { status })) as typeof fetch;
  await expect(mouthMap(line, { url, fetch: says })).rejects.toMatchObject({
    code,
    message: "GameFoundry: The recording is silent.",
  });
});

it("never sends an MP3", async () => {
  const sim = simulated();
  await expect(mouthMap({ ...line, type: "mp3" }, from(sim))).rejects.toThrow("WAV, Ogg or M4A");
  expect(sim.asked).toEqual([]);
});

it.each([
  ["another recording", { sha256: "0".repeat(64) }, "for another recording"],
  ["an unknown shape", { shapes: [{ shape: "Q", start: 0, end: 1 }] }, "shape called Q"],
  ["no shapes", { shapes: [] }, "does not cover"],
  ["a late start", { shapes: [{ shape: "X", start: 0.3, end: 1 }] }, "gap"],
  [
    "a gap",
    {
      shapes: [
        { shape: "X", start: 0, end: 0.4 },
        { shape: "B", start: 0.6, end: 1 },
      ],
    },
    "gap",
  ],
  ["an early end", { shapes: [{ shape: "X", start: 0, end: 0.5 }] }, "does not cover"],
  ["half the line", { shapes: [{ shape: "X", start: 0, end: 0.5 }], seconds: 0.5 }, "0.5 s long"],
])("refuses a map with %s", async (_, change, why) => {
  await expect(mouthMap(line, answer())).resolves.toMatchObject({ seconds: 1 });
  await expect(mouthMap(line, answer(change))).rejects.toThrow(why);
});
