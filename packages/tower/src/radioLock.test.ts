// The lock around the Tower (#1339), between real programs on this computer.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMockTower } from "./adapters/mockTower.ts";
import { createRadioLock, RadioHeldError } from "./radioLock.ts";
import { createTowerSession } from "./session.ts";

let port: number;
const children: ChildProcess[] = [];
beforeEach(async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
  server.close();
  await once(server, "close");
});
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const gone = once(child, "exit");
    child.kill("SIGKILL");
    await gone;
  }
});

/** Another program that takes the lock and says how it went. */
const program = async (name: string) => {
  const code = `
    const { createRadioLock } = await import(${JSON.stringify(new URL("./radioLock.ts", import.meta.url).href)});
    try { await createRadioLock({ program: ${JSON.stringify(name)}, port: ${port} }).take(); console.log("has it"); }
    catch (error) { console.log(error.message); }
    setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  const [said] = await once(child.stdout, "data");
  return { child, said: String(said).trim() };
};
const lock = (name = "ArtDesign") => createRadioLock({ program: name, port });

it("goes to one of two programs that want it at once, and the other hears who has it", async () => {
  const [a, b] = await Promise.all([program("Bloodtower"), program("ArtDesign")]);
  const said = [a.said, b.said];
  expect(said.filter((text) => text === "has it")).toHaveLength(1);
  const winner = a.said === "has it" ? "Bloodtower" : "ArtDesign";
  expect(said).toContain(`${winner} has the Tower.`);
});

it("is free again the moment its program is killed", async () => {
  const { child, said } = await program("Bloodtower");
  expect(said).toBe("has it");
  await expect(lock().take()).rejects.toMatchObject({ holder: "Bloodtower" });
  const gone = once(child, "exit");
  child.kill("SIGKILL");
  await gone;
  const held = await lock().take();
  await held.release();
  await held.release();
  await (await lock().take()).release();
});

it.each([
  ["says something else", (text: string) => text],
  ["says nothing", () => ""],
])("is refused when a program that %s has the port", async (_, says) => {
  const sockets: { destroy: () => void }[] = [];
  const stranger = createServer((socket) => {
    sockets.push(socket);
    if (says("x")) socket.end("HTTP/1.1 400 Bad Request\n");
  }).listen(port, "127.0.0.1");
  await once(stranger, "listening");
  try {
    const error = await lock()
      .take()
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RadioHeldError);
    expect(error).toMatchObject({ holder: undefined, message: expect.stringContaining(`${port}`) });
  } finally {
    for (const socket of sockets) socket.destroy();
    stranger.close();
  }
});

it("takes only a name that can be read back", () => {
  expect(() => createRadioLock({ program: "two\nlines", port })).toThrow("not a name");
});

const FAST = { timings: { connectMs: 5, calibrationMs: 5, echoMs: 1 } };
const session = (createAdapter = vi.fn(() => createMockTower(FAST).adapter)) => ({
  createAdapter,
  tower: createTowerSession({ createAdapter, lock: lock() }),
});

it("makes no adapter while another program has the Tower, and says which", async () => {
  await program("Bloodtower");
  const { tower, createAdapter } = session();
  await tower.connect();
  expect(tower.status()).toMatchObject({
    state: "disconnected",
    error: { code: "tower-held", message: "Bloodtower has the Tower." },
  });
  expect(createAdapter).not.toHaveBeenCalled();
});

it("holds it for as long as the connection, and lets go after each way it can end", async () => {
  const { tower } = session();
  for (const end of ["disconnect", "close"] as const) {
    await tower.connect();
    expect(tower.status().state).toBe("connected");
    await expect(lock("Bloodtower").take()).rejects.toMatchObject({ holder: "ArtDesign" });
    await tower[end]();
    await (await lock("Bloodtower").take()).release();
  }
});

it("lets go when the Tower is lost, and when it was never found", async () => {
  const mock = createMockTower(FAST);
  const { tower } = session(vi.fn(() => mock.adapter));
  await tower.connect();
  mock.dropConnection();
  expect(tower.status()).toMatchObject({ error: { code: "unexpected-disconnect" } });
  await vi.waitFor(async () => (await lock("Bloodtower").take()).release());

  const lost = session(
    vi.fn(() => createMockTower({ ...FAST, failConnect: "not-found" }).adapter),
  ).tower;
  await lost.connect();
  expect(lost.status()).toMatchObject({ error: { code: "tower-not-found" } });
  await (await lock("Bloodtower").take()).release();
});

it("lets go when Disconnect comes while it is being taken, and can connect again at once", async () => {
  const { tower, createAdapter } = session();
  const first = tower.connect();
  const off = tower.disconnect();
  await Promise.all([first, off]);
  expect(tower.status()).toEqual({ state: "disconnected", calibration: "uncalibrated" });
  expect(createAdapter).not.toHaveBeenCalled();
  const second = tower.connect();
  await second;
  expect(tower.status().state).toBe("connected");
  await tower.close();
  await (await lock("Bloodtower").take()).release();
});
