// Which shell commands are plain work in a pack repo (`bpaksi/bloodtower-pack-*`), so that they may
// change the pack's `main`. Packs have no pull requests (Bob, 2026-12-25; docs/sdlc.md, Pack repos).
//
// The other guards read a shell command as well as they can, and that is a guess. An exception may not
// rest on a guess, so this reads a command by a small grammar of its own and says no to everything
// outside it: the usual rules then decide.
import { resolve } from "node:path";
import { defaultPushRemote, isPackRepo } from "./lib.mjs";

// One piece of a command at a time. No variables, escapes, comments, subshells, braces, heredocs,
// background jobs or `||`. Files can be named by `*` and `?`. Output goes nowhere, or along stderr.
const PIECES = [
  ["space", /[ \t]+/y],
  ["quiet", /(?:2>&1|[12]?>[ \t]*\/dev\/null)(?=[ \t\n;|&]|$)/y],
  ["then", /&&/y],
  ["pipe", /\|(?![|&])/y],
  ["next", /[;\n]/y],
  ["single", /'([^']*)'/y],
  ["double", /"([^"$`\\]*)"/y],
  ["bare", /([\w./:@+=,%^*?~-]+)/y],
];

/** The commands of a line, each with its words, and the separators between them; undefined when unsure. */
const read = (command) => {
  const commands = [[]];
  const separators = [];
  // Quoted and bare text with no space between them is one word.
  let joins = false;
  for (let at = 0; at < command.length; ) {
    let found;
    for (const [kind, pattern] of PIECES) {
      pattern.lastIndex = at;
      const match = pattern.exec(command);
      if (match) {
        found = { kind, text: match[1], length: match[0].length };
        break;
      }
    }
    if (!found) return undefined;
    at += found.length;
    const words = commands.at(-1);
    if (found.text !== undefined) {
      // The shell would put a home folder here.
      if (!joins && found.kind === "bare" && found.text.startsWith("~")) return undefined;
      if (joins) words.push(words.pop() + found.text);
      else words.push(found.text);
      joins = true;
      continue;
    }
    joins = false;
    if (found.kind === "space" || found.kind === "quiet") continue;
    separators.push(found.kind);
    commands.push([]);
  }
  // A line may end in a newline. An empty command anywhere else is not plain.
  if (commands.length > 1 && commands.at(-1).length === 0 && separators.at(-1) === "next") {
    commands.pop();
    separators.pop();
  }
  return commands.every((words) => words.length > 0) ? { commands, separators } : undefined;
};

/** Programs that change neither the folder nor the repo of the `git` after them. */
const PROGRAMS = new Set(["cat", "echo", "grep", "head", "ls", "pnpm", "tail", "true", "wc"]);

/** Git commands that move no branch, with any option. */
const HARMLESS = new Set([
  ...[
    "add",
    "diff",
    "lfs",
    "log",
    "ls-files",
    "mv",
    "restore",
    "rev-parse",
    "rm",
    "show",
    "status",
  ],
]);

/** Git commands that move a branch: the options each may have, and those that take the next word. */
const MOVING = {
  commit: {
    options: ["-a", "-q", "--allow-empty", "--amend", "--no-edit", "--"],
    valued: ["-m", "-am", "-F", "--message", "--file"],
  },
  merge: {
    options: ["-q", "--ff-only", "--no-ff", "--no-edit", "--abort", "--continue"],
    valued: ["-m"],
  },
  pull: { options: ["-q", "--ff-only", "--rebase", "--no-rebase", "--no-edit"], valued: [] },
  revert: { options: ["--no-edit", "--abort", "--continue"], valued: [] },
  "cherry-pick": { options: ["-x", "--no-edit", "--abort", "--continue"], valued: [] },
  fetch: { options: ["-q", "--all", "--prune", "--tags"], valued: [] },
  switch: { options: ["-c", "--detach"], valued: [] },
  checkout: { options: ["-b", "--detach", "--"], valued: [] },
  // To `origin`, which is a pack's: `main`, `HEAD` or `HEAD:main`, and never forced.
  push: { options: ["-u", "--set-upstream", "-q", "--quiet", "-v", "--dry-run"], valued: [] },
};

const isPlainGit = (sub, args, folder) => {
  if (HARMLESS.has(sub)) return true;
  if (!Object.hasOwn(MOVING, sub)) return false;
  const { options, valued } = MOVING[sub];
  const names = [];
  for (let i = 0; i < args.length; i++) {
    if (valued.includes(args[i])) {
      i++;
      if (args[i] === undefined) return false;
    } else if (args[i].startsWith("-")) {
      if (!options.includes(args[i])) return false;
    } else {
      names.push(args[i]);
    }
  }
  if (sub === "push") {
    // A bare push goes where git's settings say.
    const [remote = defaultPushRemote(folder), ref = "HEAD", ...more] = names;
    return remote === "origin" && /^(main|HEAD|HEAD:main)$/.test(ref) && more.length === 0;
  }
  // Paths to commit can have any name. Elsewhere `+` or `:` would name a branch to overwrite.
  return sub === "commit" || names.every((name) => /^[\w./@~^-]+$/.test(name));
};

/**
 * Whether a whole shell command is plain work in a pack: `git …` or `git -C <folder> …` in a pack every
 * time, beside a few harmless programs. It may start with one `cd /a/pack/folder &&`, and then holds
 * only `&&` and `|`, so that nothing runs when that `cd` fails.
 */
export const isPackWork = (command, cwd) => {
  const line = read(command);
  if (!line) return false;
  const { commands, separators } = line;
  let dir = cwd || ".";
  if (commands[0][0] === "cd") {
    const [, folder, ...more] = commands.shift();
    if (!/^\/[\w./-]+$/.test(folder ?? "") || more.length > 0) return false;
    if (separators[0] !== "then" || separators.includes("next")) return false;
    dir = folder;
  }
  return commands.every(([program, ...args]) => {
    if (program !== "git") return PROGRAMS.has(program);
    let folder = dir;
    if (args[0] === "-C") {
      if (!/^[\w./-]+$/.test(args[1] ?? "")) return false;
      folder = resolve(dir, args[1]);
      args.splice(0, 2);
    }
    return isPackRepo(folder) && isPlainGit(args[0], args.slice(1), folder);
  });
};
