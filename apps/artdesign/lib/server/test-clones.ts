// Pack folders as real git clones with Git LFS, for the tests of getting and publishing (#1358). "GitHub"
// is a bare repository in the same temporary folder: nothing here can reach a network.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import type { Config } from "./config.ts";
import { png } from "./test-packs.ts";

// biome-ignore lint/suspicious/noExplicitAny: the tests change any part of a pack's JSON.
export type Json = Record<string, any>;

/** A picture of its own for each name. */
export const picture = (name: string) => Buffer.concat([png(64, 64), Buffer.from(name)]);

export const image = (file: string, status?: string): Json => ({
  type: "atomic",
  kind: "image",
  file,
  ...(status ? { status } : {}),
});

const pack = (): Json => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: {},
  assets: {
    door: image("img/door.png", "draft"),
    hall: image("img/hall.png", "final"),
    welcome: { type: "atomic", kind: "caption", text: "Welcome." },
  },
  quests: {},
});

export type Clone = {
  dir: string;
  git: (...args: string[]) => string;
  pack: () => Json;
  edit: (change: (pack: Json) => void) => void;
  write: (file: string, data: string | Buffer) => void;
  read: (file: string) => string;
  /** Every file outside `.git`, with its bytes. */
  files: () => Record<string, string>;
  /** Commit everything and push it, as another session does. */
  push: (message?: string) => string;
};

export type Clones = {
  root: string;
  config: Config;
  remote: string;
  /** The author's folder, which ArtDesign has open. */
  author: Clone;
  /** Somebody else's. */
  other: Clone;
  published: (file: string) => string;
  /** The bare repository's own settings and hooks. */
  hook: (name: string, script: string) => void;
  cleanup: () => void;
};

export function makeClones(): Clones {
  const root = mkdtempSync(join(tmpdir(), "artdesign-git-"));
  const settings = join(root, "gitconfig");
  writeFileSync(
    settings,
    `[user]
	name = Test Author
	email = author@example.invalid
[init]
	defaultBranch = main
[protocol "file"]
	allow = always
[filter "lfs"]
	clean = git-lfs clean -- %f
	smudge = git-lfs smudge -- %f
	process = git-lfs filter-process
	required = true
`,
  );
  const before = { ...process.env };
  // A commit hook sets git's own variables, and they would point at this repository.
  for (const name of Object.keys(process.env)) if (/^GIT_/.test(name)) delete process.env[name];
  process.env.GIT_CONFIG_GLOBAL = settings;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  const run = (dir: string, args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  const remote = join(root, "github.git");
  mkdirSync(remote);
  run(remote, ["init", "--bare", "-q"]);

  const cloneAt = (dir: string): Clone => {
    const at = (file: string) => join(dir, file);
    const git = (...args: string[]) => run(dir, args);
    const list = (folder: string): string[] =>
      readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
        entry.name === ".git"
          ? []
          : entry.isDirectory()
            ? list(join(folder, entry.name))
            : [relative(dir, join(folder, entry.name))],
      );
    const write = (file: string, data: string | Buffer) => {
      mkdirSync(dirname(at(file)), { recursive: true });
      writeFileSync(at(file), data);
    };
    const read = (file: string) => readFileSync(at(file), "latin1");
    const packNow = (): Json => JSON.parse(readFileSync(at("pack.json"), "utf8"));
    return {
      dir,
      git,
      pack: packNow,
      edit: (change) => {
        const now = packNow();
        change(now);
        write("pack.json", `${JSON.stringify(now, null, 2)}\n`);
      },
      write,
      read,
      files: () => Object.fromEntries(list(dir).map((file) => [file, read(file)])),
      push: (message = "from another session") => {
        git("add", "-A");
        git("commit", "-q", "-m", message);
        git("push", "-q", "origin", "HEAD:main");
        return git("rev-parse", "HEAD");
      },
    };
  };

  const other = cloneAt(join(root, "other"));
  run(root, ["clone", "-q", remote, other.dir]);
  other.write(".gitattributes", "*.png filter=lfs diff=lfs merge=lfs -text\n");
  other.write("pack.json", `${JSON.stringify(pack(), null, 2)}\n`);
  other.write("img/door.png", picture("door"));
  other.write("img/hall.png", picture("hall"));
  other.push("the first version");

  const packsRoot = join(root, "src");
  mkdirSync(packsRoot);
  const author = cloneAt(join(packsRoot, "bloodtower-pack-base"));
  run(root, ["clone", "-q", remote, author.dir]);

  return {
    root,
    config: { packsRoot, packsDir: join(root, "out"), defaultPack: "base" },
    remote,
    author,
    other,
    published: (file) => run(remote, ["show", `main:${file}`]),
    hook: (name, script) => {
      const file = join(remote, "hooks", name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `#!/bin/sh\n${script}\n`);
      chmodSync(file, 0o755);
    },
    cleanup: () => {
      for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
      Object.assign(process.env, before);
      if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    },
  };
}
