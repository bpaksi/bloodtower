// PreToolUse (Bash): agents never merge a PR and never force-push or push to main (AGENTS.md, Rules).
// Blocks `gh pr merge`, `gh api` calls to a merge endpoint or merge mutation, and a `git push` with
// --force, -f, --force-with-lease, --force-if-includes, --mirror, --all, a `+refspec` or a target
// of main. It reads the command being run, not text inside quoted arguments or a commit message.
// It applies only inside an agent session, detected the way scripts/land.mjs detects one; the
// pre-push hook (scripts/pre-push-guard.mjs) backs it up for tools that run no PreToolUse hooks.
import {
  block,
  commandOf,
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
// `gh` options before the subcommand that take the next word as their value.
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

/** The subcommand words of a `gh` call, past `-R <repo>` and the like. */
const ghWords = (args) => {
  const words = [];
  for (let i = 0; i < args.length; i++) {
    if (words.length === 0 && GH_OPTIONS_WITH_VALUE.has(args[i])) {
      i++;
    } else if (words.length > 0 || !args[i].startsWith("-")) {
      words.push(args[i]);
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
const isMain = (ref) => /^(refs\/heads\/)?main$/.test(ref ?? "");

/** Why this `git push` forces or targets main, or undefined. `branch` is the current branch. */
const pushBreaksRule = (args, branchAt) => {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (PUSH_OPTIONS_WITH_VALUE.has(word)) {
      i++;
    } else if (word.startsWith("--")) {
      const name = word.split("=")[0];
      if (FORCE_FLAGS.includes(name)) return `git push ${name} can overwrite the remote`;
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
    const { name, args } = commandOf(words);
    if (SHELLS.has(name)) {
      for (const script of args.filter((word) => !word.startsWith("-"))) check(script, dir);
      continue;
    }
    if (name === "gh") {
      const reason = ghMerges(args);
      if (reason) block(`${reason}. ${WHY}`);
      continue;
    }
    const git = gitCommand(words);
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
