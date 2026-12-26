// Getting the newest version of a pack, with real git and Git LFS (#1358).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveTo, NOTE } from "./pack-folder.ts";
import { serialize } from "./serialize.ts";
import { lookPack, openPack } from "./sync.ts";
import { type Clones, image, makeClones, picture } from "./test-clones.ts";

vi.setConfig({ testTimeout: 60_000 });

let at: Clones;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  at = makeClones();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  at.cleanup();
  vi.restoreAllMocks();
});

const open = (keep?: boolean) => openPack(at.config, "base", keep);
const look = () => lookPack(at.config, "base");
/** Somebody else changes one picture, adds one and removes one. */
const newer = () => {
  at.other.write("img/door.png", picture("a better door"));
  at.other.write("img/new.png", picture("new"));
  rmSync(join(at.other.dir, "img/hall.png"));
  at.other.edit((pack) => {
    pack.assets.fresh = image("img/new.png", "draft");
    delete pack.assets.hall;
  });
  return at.other.push();
};

describe("opening a pack", () => {
  it("brings a folder with nothing unpublished to the newest version", async () => {
    const commit = newer();
    const state = await open();
    expect(state).toMatchObject({ moved: true, changes: [], waiting: 0, trouble: null });
    expect(at.author.git("rev-parse", "HEAD")).toBe(commit);
    expect(at.author.files()).toEqual(at.other.files());
    expect(at.author.git("status", "--short")).toBe("");
    expect(await open()).toMatchObject({ moved: false, trouble: null });
  });

  it("leaves unpublished work alone, and says how much waits", async () => {
    at.author.edit((pack) => {
      pack.assets.welcome.text = "Come in.";
    });
    const before = at.author.files();
    newer();
    const state = await open();
    expect(state).toMatchObject({ moved: false, waiting: 1, trouble: null });
    expect(state.changes).toEqual([{ key: "assets:welcome", what: "changed" }]);
    expect(at.author.files()).toEqual(before);
  });

  it("does not take a .DS_Store or another stray file for work", async () => {
    at.author.write(".DS_Store", "finder");
    at.author.write("notes.tmp", "x");
    newer();
    expect(await open()).toMatchObject({
      moved: true,
      changes: [],
      leftOut: [".DS_Store", "notes.tmp"],
      trouble: null,
    });
    expect(at.author.read(".DS_Store")).toBe("finder");
  });

  it("never writes over a file that git ignores or was not told about", async () => {
    at.other.write(".gitignore", "wip/\n");
    at.other.push();
    await open();
    at.author.write("wip/sketch.png", picture("mine"));
    at.author.write("todo.txt", "mine");
    at.other.write(".gitignore", "");
    at.other.write("wip/sketch.png", picture("theirs"));
    at.other.write("todo.txt", "theirs");
    at.other.push();
    const before = at.author.files();
    const state = await open();
    expect(state).toMatchObject({ moved: false, trouble: { code: "GF_SYNC_FOLDER" } });
    expect(state.trouble?.files).toEqual(["todo.txt", "wip/sketch.png"]);
    expect(at.author.files()).toEqual(before);
    expect(existsSync(join(at.author.dir, ".git", NOTE))).toBe(false);
  });

  it("names a picture that came with no status", async () => {
    at.other.write("img/new.png", picture("new"));
    at.other.edit((pack) => {
      pack.assets.fresh = image("img/new.png");
    });
    at.other.push();
    expect((await open()).unmarked).toEqual(["assets:fresh"]);
  });

  it("changes nothing without a connection, and says so", async () => {
    newer();
    const before = at.author.files();
    renameSync(at.remote, `${at.remote}.away`);
    const state = await open();
    expect(state).toMatchObject({ moved: false, trouble: { code: "GF_SYNC_OFFLINE" } });
    expect(at.author.files()).toEqual(before);
    expect(log).toHaveBeenCalled();
    renameSync(`${at.remote}.away`, at.remote);
    expect(await open()).toMatchObject({ moved: true, trouble: null });
  });

  it("stays at the old version when GitHub misses a picture of the new one", async () => {
    const head = at.author.git("rev-parse", "HEAD");
    const before = at.author.files();
    newer();
    rmSync(join(at.remote, "lfs"), { recursive: true });
    const state = await open();
    expect(state).toMatchObject({ moved: false, trouble: { code: "GF_SYNC_LFS" } });
    expect(at.author.git("rev-parse", "HEAD")).toBe(head);
    expect(at.author.files()).toEqual(before);
    expect(existsSync(join(at.author.dir, ".git", NOTE))).toBe(false);
  });

  it("refuses a folder that is not the plain main clone, and changes nothing", async () => {
    newer();
    at.author.git("switch", "-q", "-c", "try");
    expect((await open()).trouble).toMatchObject({
      code: "GF_SYNC_FOLDER",
      message: expect.stringContaining('branch "try"'),
    });
    at.author.git("switch", "-q", "main");
    writeFileSync(
      join(at.author.dir, ".git/MERGE_HEAD"),
      `${at.author.git("rev-parse", "HEAD")}\n`,
    );
    expect((await open()).trouble?.message).toContain("has not finished it");
    rmSync(join(at.author.dir, ".git/MERGE_HEAD"));
    at.author.git("remote", "remove", "origin");
    expect((await open()).trouble?.message).toContain('no "origin"');
  });

  it("never uses a repository further up", async () => {
    execFileSync("git", ["-C", at.config.packsRoot, "init", "-q"]);
    rmSync(join(at.author.dir, ".git"), { recursive: true });
    expect((await look()).trouble).toMatchObject({
      code: "GF_SYNC_FOLDER",
      message: expect.stringContaining("not a copy of a repository"),
    });
  });

  it("a lock of another program is left alone and named", async () => {
    newer();
    const lock = join(at.author.dir, ".git/index.lock");
    writeFileSync(lock, "");
    expect((await open()).trouble).toMatchObject({
      code: "GF_SYNC_FOLDER",
      message: expect.stringContaining("Another program"),
    });
    expect(existsSync(lock)).toBe(true);
    rmSync(lock);
    expect(await open()).toMatchObject({ moved: true, trouble: null });
  });

  it("lets a save through while GitHub does not answer", async () => {
    newer();
    // The fetch waits until the file is there.
    const go = join(at.root, "go");
    const slow = join(at.root, "slow");
    writeFileSync(
      slow,
      `#!/bin/sh\nwhile [ ! -e ${go} ]; do sleep 0.05; done\nexec git-upload-pack "$@"\n`,
      {
        mode: 0o755,
      },
    );
    at.author.git("config", "remote.origin.uploadpack", slow);
    const opening = open();
    await sleep(400);
    let saved = false;
    await serialize(async () => {
      at.author.edit((pack) => {
        pack.name = "Saved meanwhile";
      });
      saved = true;
    });
    expect(saved).toBe(true);
    writeFileSync(go, "");
    // The save came first, so the folder is not moved under it.
    expect(await opening).toMatchObject({
      moved: false,
      waiting: 1,
      changes: [{ key: "setting:name", what: "changed" }],
    });
    expect(at.author.pack().name).toBe("Saved meanwhile");
  });
});

describe("an update that a crash interrupted", () => {
  /** As after a crash: the note and the lock are there, `main` is not moved. */
  async function crashed(files: () => void, note: object = {}) {
    const from = at.author.git("rev-parse", "HEAD");
    const to = newer();
    at.author.git("fetch", "-q");
    at.author.git("lfs", "fetch", "origin", to);
    writeFileSync(join(at.author.dir, ".git", NOTE), JSON.stringify({ from, to, ...note }));
    files();
    return { from, to };
  }
  const gone = { pid: 2 ** 22 + 1, began: "Thu Jan  1 00:00:00 1970" };
  const finished = (to: string) => {
    expect(at.author.git("rev-parse", "HEAD")).toBe(to);
    expect(at.author.files()).toEqual(at.other.files());
    expect(at.author.git("status", "--short")).toBe("");
    expect(existsSync(join(at.author.dir, ".git", NOTE))).toBe(false);
    expect(existsSync(join(at.author.dir, ".git/index.lock"))).toBe(false);
  };

  it("is finished from any mix of old, new, cut off and missing files", async () => {
    const { to } = await crashed(() => {
      at.author.write("img/new.png", picture("new"));
      at.author.write("img/door.png", picture("a better door").subarray(0, 40));
      rmSync(join(at.author.dir, "img/hall.png"));
      rmSync(join(at.author.dir, "pack.json"));
      writeFileSync(join(at.author.dir, ".git/index.lock"), "");
    }, gone);
    // Without its pack.json the folder is no pack: it is opened by its folder's name.
    at.author.write("pack.json", at.other.read("pack.json").slice(0, 30));
    const { recover } = await import("./pack-folder.ts");
    expect(await recover(at.author.dir)).toEqual({ finished: true, kept: [] });
    finished(to);
  });

  it("is finished when nothing had been written yet, and when all of it had", async () => {
    const { to } = await crashed(() => {}, gone);
    expect(await open()).toMatchObject({ moved: true, trouble: null });
    finished(to);
  });

  it("only drops the note when main had moved already", async () => {
    const { to } = await crashed(() => {}, gone);
    at.author.git("merge", "-q", "--ff-only", to);
    expect(await open()).toMatchObject({ trouble: null, changes: [] });
    finished(to);
  });

  it("keeps a file with somebody's work in it, and finishes only when asked", async () => {
    const { from, to } = await crashed(() => {
      at.author.write("img/door.png", picture("my own door"));
      at.author.write("img/hall.png", picture("my own hall"));
    }, gone);
    const before = at.author.files();
    const state = await open();
    expect(state.trouble).toMatchObject({
      code: "GF_SYNC_KEPT",
      files: ["img/door.png", "img/hall.png"],
    });
    expect(at.author.files()).toEqual(before);
    expect(at.author.git("rev-parse", "HEAD")).toBe(from);

    const done = await open(true);
    expect(done.moved).toBe(true);
    finished(to);
    const kept = /kept at (.+)\.$/.exec(done.trouble?.message ?? "")?.[1]?.split(", ") ?? [];
    expect(kept.map((file) => readFileSync(file, "latin1"))).toEqual([
      picture("my own door").toString("latin1"),
      picture("my own hall").toString("latin1"),
    ]);
    expect(
      kept.every((file) => file.startsWith(join(at.config.packsRoot, ".artdesign-kept"))),
    ).toBe(true);
  });

  it("waits while the git of the note still runs", async () => {
    const began = execFileSync("ps", ["-o", "lstart=", "-p", String(process.pid)], {
      env: { ...process.env, LC_ALL: "C" },
      encoding: "utf8",
    }).trim();
    const { from, to } = await crashed(() => {}, { pid: process.pid, began });
    expect((await open()).trouble?.code).toBe("GF_SYNC_BUSY");
    expect(at.author.git("rev-parse", "HEAD")).toBe(from);
    // The same number, given to another program since.
    writeFileSync(
      join(at.author.dir, ".git", NOTE),
      JSON.stringify({ from, to, pid: process.pid, began: gone.began }),
    );
    expect(await open()).toMatchObject({ moved: true, trouble: null });
  });

  it("does not trust a fresh lock when the note names no process", async () => {
    await crashed(() => writeFileSync(join(at.author.dir, ".git/index.lock"), ""));
    expect((await open()).trouble?.code).toBe("GF_SYNC_BUSY");
    expect(existsSync(join(at.author.dir, ".git/index.lock"))).toBe(true);
  });

  it("survives a git that is killed while it writes files", async () => {
    const from = at.author.git("rev-parse", "HEAD");
    const to = newer();
    at.author.git("fetch", "-q");
    at.author.git("lfs", "fetch", "origin", to);
    // Git LFS never gives the first picture, so git waits in the middle of the move.
    const settings = join(at.root, "gitconfig");
    const before = readFileSync(settings, "utf8");
    writeFileSync(
      settings,
      before.replace(/process = .*/, "").replace(/smudge = .*/, "smudge = sleep 3 && cat"),
    );
    const moving = moveTo(at.author.dir, from, to).catch((error: unknown) => error);
    const note = join(at.author.dir, ".git", NOTE);
    let pid: number | undefined;
    for (let i = 0; i < 100 && pid === undefined; i++) {
      await sleep(30);
      if (existsSync(note) && existsSync(join(at.author.dir, ".git/index.lock")))
        pid = (JSON.parse(readFileSync(note, "utf8") || "{}") as { pid?: number }).pid;
    }
    expect(pid).toBeDefined();
    process.kill(pid ?? 0, "SIGKILL");
    expect(await moving).toBeInstanceOf(Error);
    writeFileSync(settings, before);
    expect(existsSync(note)).toBe(true);
    expect(await open()).toMatchObject({ moved: true, trouble: null });
    finished(to);
  });

  it("refuses saves until it is finished", async () => {
    await crashed(() => {}, gone);
    const { saveEntry } = await import("./edit.ts");
    await expect(
      saveEntry(at.config, "base", "assets:welcome", {
        type: "atomic",
        kind: "caption",
        text: "Late",
      } as never),
    ).rejects.toMatchObject({ code: "GF_SYNC_BUSY" });
  });
});

it("a story also gets its base, and says that the base is not published", async () => {
  // The story is in no repository: only its base can be brought up to date.
  mkdirSync(join(at.config.packsRoot, "bloodtower-pack-story"));
  writeFileSync(
    join(at.config.packsRoot, "bloodtower-pack-story/pack.json"),
    JSON.stringify({ format: "pack-v3", kind: "story", id: "story", extends: "base", name: "S" }),
  );
  newer();
  const state = await openPack(at.config, "story");
  expect(state).toMatchObject({ moved: true, trouble: { code: "GF_SYNC_FOLDER" } });
  expect(at.author.files()).toEqual(at.other.files());
  at.author.edit((pack) => {
    pack.name = "Mine";
  });
  expect((await lookPack(at.config, "story")).baseChanges).toBe(1);
});
