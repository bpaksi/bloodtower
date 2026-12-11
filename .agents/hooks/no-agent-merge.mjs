// PreToolUse (Bash): agents never merge a PR and never force-push or push to main (AGENTS.md, Rules).
// Blocks `gh pr merge`, `gh api` calls to a merge endpoint or merge mutation, and a `git push` with
// --force, -f, --force-with-lease, --force-if-includes, --mirror, --all (or any prefix of them git
// would accept), a `+refspec` or a target git resolves to main. It reads the command being run, not
// text inside quoted arguments or a commit message, and looks past wrappers such as `timeout`,
// `env -i`, `xargs` and `sudo -u <user>`.
// It applies only inside an agent session, detected the way scripts/land.mjs detects one; the
// pre-push hook (scripts/pre-push-guard.mjs) backs it up for tools that run no PreToolUse hooks.
import {
  block,
  currentBranch,
  folderAt,
  gitCommand,
  runGuard,
  UNKNOWN_FOLDER,
  walkCommands,
} from "./lib.mjs";

const AGENT_ENV_VARS = ["CLAUDECODE", "ANTIGRAVITY_AGENT", "ANTIGRAVITY_CONVERSATION_ID"];

const WHY =
  "Agents never merge and never force-push or push to main (AGENTS.md, Rules). Push your own branch and open a PR; the merge-policy workflow or Bob merges it.";

const SHELLS = new Set(["bash", "sh", "zsh", "eval"]);

// Commands that run the command after them. Each maps to its options that take the next word as a
// value; `timeout` also takes a duration before the command.
const WRAPPERS = new Map([
  ["env", new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"])],
  ["sudo", new Set(["-u", "--user", "-g", "--group", "-C", "-D", "-h", "-p", "-r", "-t", "-U"])],
  ["doas", new Set(["-u", "-C"])],
  ["timeout", new Set(["-k", "--kill-after", "-s", "--signal"])],
  [
    "xargs",
    new Set(["-a", "-d", "-E", "-e", "-I", "-i", "-L", "-l", "-n", "-P", "-s", "--arg-file"]),
  ],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "-P", "-u"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
  ["chrt", new Set()],
  ["setsid", new Set()],
  ["nohup", new Set()],
  ["time", new Set(["-f", "-o"])],
  ["command", new Set()],
  ["builtin", new Set()],
  ["exec", new Set(["-a"])],
]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

// `gh` options that take the next word as their value, wherever they sit before the action.
const GH_OPTIONS_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);
// `git push` options that take the next word as their value.
const PUSH_OPTIONS_WITH_VALUE = new Set([
  "-o",
  "--push-option",
  "--repo",
  "--receive-pack",
  "--exec",
]);
const FORCE_FLAGS = ["--force", "--force-with-lease", "--force-if-includes", "--mirror", "--all"];
const MERGE_MUTATIONS = /\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/;

export const isAgentSession = (env = process.env) =>
  AGENT_ENV_VARS.some((name) => Boolean(env[name]));

/** The command name and its arguments, past assignments and wrappers with their own options. */
const unwrap = (words) => {
  let i = 0;
  for (;;) {
    while (i < words.length && ASSIGNMENT.test(words[i])) i++;
    const name = (words[i] ?? "").split("/").pop();
    const valued = WRAPPERS.get(name);
    if (!valued) return { name, args: words.slice(i + 1) };
    i++;
    while (i < words.length && words[i].startsWith("-") && words[i] !== "--") {
      i += valued.has(words[i]) ? 2 : 1;
    }
    if (words[i] === "--") i++;
    if (name === "timeout" && i < words.length) i++;
    if (name === "chrt" && i < words.length) i++;
  }
};

/** The words of a `gh` call that are not options or option values: group, action, then the rest. */
const ghWords = (args) => {
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    // Before the action, options may sit anywhere (`gh pr --repo o/r merge`); after it, keep all.
    if (words.length >= 2) {
      words.push(word);
    } else if (GH_OPTIONS_WITH_VALUE.has(word)) {
      i++;
    } else if (!word.startsWith("-")) {
      words.push(word);
    } else if (words[0] === "api") {
      // `gh api` reads its endpoint among its own options, so keep them for ghMerges.
      words.push(word);
    }
  }
  return words;
};

/** Why this `gh` call merges, or undefined. */
const ghMerges = (args) => {
  const [group, action, ...rest] = ghWords(args);
  if (group === "pr" && action === "merge") return "gh pr merge merges a pull request";
  if (group !== "api") return undefined;
  // The endpoint may sit after options such as `-X PUT`, so every word that is not a flag is read.
  const words = [action, ...rest].filter((word) => word && !word.startsWith("-"));
  const path = (word) => word.split("?")[0].replace(/\/+$/, "");
  const endpoint = words.find((word) => /\/merges?$/.test(path(word)));
  if (endpoint) return `gh api ${endpoint} calls a merge endpoint`;
  if (words.includes("graphql") && rest.some((word) => MERGE_MUTATIONS.test(word))) {
    return "gh api graphql runs a merge mutation";
  }
  return undefined;
};

/** The ref a push refspec writes to on the remote, or undefined when it names none. */
const destination = (refspec, branch) => {
  const spec = refspec.replace(/^\+/, "");
  const dst = spec.includes(":") ? spec.slice(spec.indexOf(":") + 1) : spec;
  return dst === "HEAD" ? branch : dst;
};
// Git resolves `main`, `heads/main` and `refs/heads/main` to the same branch.
const isMain = (ref) => /^((refs\/)?heads\/)?main$/.test(ref ?? "");

/** The blocked option a long `git push` option names: git accepts any unambiguous prefix. */
const forceFlag = (word) => {
  const name = word.split("=")[0];
  if (name.length < 3) return undefined;
  return FORCE_FLAGS.find((flag) => flag.startsWith(name));
};

/** Why this `git push` forces or targets main, or undefined. `branchAt()` reads the branch. */
const pushBreaksRule = (args, branchAt) => {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (PUSH_OPTIONS_WITH_VALUE.has(word)) {
      i++;
    } else if (word.startsWith("--")) {
      const flag = forceFlag(word);
      if (flag) return `git push ${word} (${flag}) can overwrite the remote`;
    } else if (/^-[A-Za-z]+$/.test(word)) {
      // In a cluster the letters after `-o` are its value.
      if (word.slice(1).split("o")[0].includes("f")) return "git push -f overwrites the remote";
      if (word.endsWith("o")) i++;
    } else {
      positional.push(word);
    }
  }
  const [, ...refspecs] = positional;
  if (refspecs.some((spec) => spec.startsWith("+"))) {
    return "a +refspec force-pushes that ref";
  }
  const deleting = args.includes("--delete") || args.includes("-d");
  if (refspecs.length === 0) {
    // With no refspec git pushes the current branch.
    if (!deleting && branchAt() === "main") return "git push from main pushes main";
    return undefined;
  }
  const needsBranch = refspecs.some((spec) => destination(spec, "") === "");
  const branch = needsBranch ? branchAt() : "";
  if (refspecs.some((spec) => isMain(destination(spec, branch)))) {
    return "git push would change main on the remote";
  }
  return undefined;
};

const check = (command, cwd) => {
  for (const { words, dir } of walkCommands(command, cwd)) {
    const { name, args } = unwrap(words);
    if (SHELLS.has(name)) {
      for (const script of args.filter((word) => !word.startsWith("-"))) check(script, dir);
      continue;
    }
    if (name === "gh") {
      const reason = ghMerges(args);
      if (reason) block(`${reason}. ${WHY}`);
      continue;
    }
    if (name !== "git") continue;
    const git = gitCommand(["git", ...args]);
    if (git?.sub !== "push") continue;
    const folder = git.dir ? folderAt(dir, git.dir, cwd) : dir;
    const branchAt = () => (folder === UNKNOWN_FOLDER ? "" : currentBranch(folder));
    const reason = pushBreaksRule(git.args, branchAt);
    if (reason) block(`${reason}. ${WHY}`);
  }
};

runGuard("no-agent-merge", (input) => {
  if (!isAgentSession()) return;
  check(input.tool_input?.command ?? "", input.cwd);
});
