import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { settleT3Worktree } from "./t3-worktree-settle.mjs";

let base;
let worktree;
const children = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "dark-tower-settle-")));
  worktree = join(base, "wt");
  mkdirSync(join(worktree, "apps"), { recursive: true });
});
afterEach(() => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  children.length = 0;
  rmSync(base, { recursive: true, force: true });
});

const writeConfig = (ports) =>
  writeFileSync(join(worktree, ".wt.json"), JSON.stringify({ offset: 1, ports }));

/** Fake probes: `listeners` maps a port to its listening PIDs, `cwds` a PID to its cwd. */
const fakes = ({ listeners = {}, cwds = {} }) => {
  const killed = [];
  const logs = [];
  return {
    killed,
    logs,
    probe: {
      listenersOn: (port) => listeners[port] ?? [],
      cwdOf: (pid) => cwds[pid],
      kill: (pid) => killed.push(pid),
      log: (line) => logs.push(line),
    },
  };
};

describe("t3-worktree-settle", () => {
  it("does nothing and succeeds without a .wt.json", () => {
    const { killed, probe } = fakes({ listeners: { 4757: [11] }, cwds: { 11: worktree } });
    assert.deepEqual(settleT3Worktree({ dir: worktree, ...probe }), { stopped: [], failed: [] });
    assert.deepEqual(killed, []);
  });

  it("stops a listener on its ports only when the listener runs inside the worktree", () => {
    writeConfig({ dev: 4757, e2e: 4758, workbench: 4907 });
    const { killed, probe } = fakes({
      listeners: { 4757: [11], 4758: [22], 4907: [33, 11] },
      cwds: { 11: join(worktree, "apps"), 22: join(base, "other"), 33: `${worktree}-two` },
    });
    const result = settleT3Worktree({ dir: worktree, ...probe });
    assert.deepEqual(killed, [11]);
    assert.deepEqual(result.stopped, [11]);
  });

  it("leaves a listener whose cwd it cannot read, and one on a port not in .wt.json", () => {
    writeConfig({ dev: 4757 });
    const { killed, probe } = fakes({
      listeners: { 4757: [11], 4999: [44] },
      cwds: { 44: worktree },
    });
    settleT3Worktree({ dir: worktree, ...probe });
    assert.deepEqual(killed, []);
  });

  it("logs and reports a stop that fails, and goes on with the rest", () => {
    writeConfig({ dev: 4757, e2e: 4758 });
    const { logs, probe } = fakes({
      listeners: { 4757: [11], 4758: [12] },
      cwds: { 11: worktree, 12: worktree },
    });
    const kill = (pid) => {
      if (pid === 11) throw new Error("EPERM");
    };
    const result = settleT3Worktree({ dir: worktree, ...probe, kill });
    assert.deepEqual(result, { stopped: [12], failed: [11] });
    assert.match(logs.join("\n"), /11.*EPERM/);
  });
});

const hasLsof = (() => {
  try {
    execFileSync("lsof", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** A free port, found by binding port 0 and letting it go. */
const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

/** A child process listening on `port` with `cwd` as its folder; resolves once it listens. */
const listener = (port, cwd) =>
  new Promise((done, fail) => {
    const code = `require("node:net").createServer().listen(${port}, "127.0.0.1", () => console.log("up"));`;
    const child = spawn(process.execPath, ["-e", code], {
      cwd,
      stdio: ["ignore", "pipe", "inherit"],
    });
    children.push(child);
    child.on("error", fail);
    child.stdout.once("data", () => done(child));
  });

const exited = (child) =>
  new Promise((done) => (child.exitCode !== null ? done() : child.once("exit", done)));

describe("t3-worktree-settle with the real probes", {
  skip: !hasLsof && "lsof is not installed",
}, () => {
  it("stops the worktree's own server and leaves another on its other port", async () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    // The second port is picked while the first is held, so the two always differ.
    const mine = await freePort();
    const own = await listener(mine, join(worktree, "apps"));
    const theirs = await freePort();
    const other = await listener(theirs, outside);
    assert.notEqual(mine, theirs);
    writeConfig({ dev: mine, e2e: theirs });

    const result = settleT3Worktree({ dir: worktree, log: () => {} });
    await exited(own);
    assert.deepEqual(result.stopped, [own.pid]);
    assert.equal(other.exitCode, null);
    assert.ok(other.kill(0), "the other server still runs");
  });
});
