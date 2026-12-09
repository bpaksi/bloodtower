// PreToolUse (Bash): `gh pr create` must carry the PR template's `## For Bob` section, filled in.
// Both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json) run this guard, so
// the rule is the same in either. It reads the body from `--body`, `-b` or `--body-file`/`-F` and
// judges it with scripts/check-for-bob.mjs, the check the merge-policy workflow runs, as for a
// merge:bob PR (the strictest tier, since the PR has no label yet). A body the guard cannot read
// (`--fill`, `--web`, `--editor`, stdin, a command substitution, a file that isn't there yet) is
// blocked too: say what the body is, in plain text or a file.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkForBob } from "../../scripts/check-for-bob.mjs";
import { block, commandOf, repoRoot, runGuard, splitCommands } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = ".github/pull_request_template.md";

const SHELLS = new Set(["bash", "sh", "zsh"]);

// `$(cat <<'EOF' ... EOF)`, the usual way to pass a multi-line body inline.
const HEREDOC = /^\$\(\s*cat\s+<<-?\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n[ \t]*\2[ \t]*\n?\s*\)$/;

const WHY =
  `Every PR is opened from ${TEMPLATE} with its "## For Bob" section filled in: ` +
  "decision asked, time needed, what CI already proves, how to try it, what to look at, screenshots. " +
  "Pass the whole body with --body or --body-file.";

/** The `gh pr create` argument lists in a shell command, looking inside `bash -c "..."`. */
const createCalls = (command, depth = 0) => {
  const found = [];
  for (const { words } of splitCommands(command)) {
    const { name, args } = commandOf(words);
    if (name === "gh" && args[0] === "pr" && args[1] === "create") {
      found.push(args.slice(2));
    } else if (SHELLS.has(name) && depth < 3) {
      const at = args.indexOf("-c");
      if (at !== -1 && typeof args[at + 1] === "string") {
        found.push(...createCalls(args[at + 1], depth + 1));
      }
    }
  }
  return found;
};

/**
 * Where the body comes from in one `gh pr create` argument list:
 * { text } for literal text, { file } for a path, { none: reason } when it cannot be read.
 */
const bodySource = (args) => {
  let source = { none: "it has no --body or --body-file, so gh would fill it from the commits" };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = (inline) => (inline !== undefined ? inline : args[++i]);
    if (arg === "--body" || arg === "-b") source = { text: value() };
    else if (arg.startsWith("--body=")) source = { text: arg.slice("--body=".length) };
    else if (arg.startsWith("-b") && arg.length > 2 && !arg.startsWith("--")) {
      source = { text: arg.slice(2) };
    } else if (arg === "--body-file" || arg === "-F") source = { file: value() };
    else if (arg.startsWith("--body-file=")) source = { file: arg.slice("--body-file=".length) };
  }
  return source;
};

/** The body's text, or `{ none }` with why not. */
const readBody = (source, cwd) => {
  if (source.none) return { none: source.none };
  if (source.file !== undefined) {
    if (source.file === "-")
      return { none: "--body-file - reads stdin, which the guard cannot see" };
    const path = resolve(cwd || ".", source.file);
    if (!existsSync(path)) {
      return { none: `the body file ${source.file} does not exist yet; write it before this call` };
    }
    return { text: readFileSync(path, "utf8") };
  }
  const text = source.text ?? "";
  const heredoc = HEREDOC.exec(text);
  if (heredoc) return { text: heredoc[3] };
  if (/\$\(|`|\$\{?\w/.test(text)) {
    return {
      none: "the body is a shell substitution the guard cannot read; pass literal text or --body-file",
    };
  }
  return { text };
};

const templateText = (cwd) => {
  const candidates = [resolve(repoRoot(cwd) || ".", TEMPLATE), resolve(HERE, "../..", TEMPLATE)];
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error(`${TEMPLATE} was not found`);
  return readFileSync(found, "utf8");
};

runGuard("pr-body-guard", (input) => {
  if (input.tool_name !== "Bash") return;
  const calls = createCalls(input.tool_input?.command ?? "");
  if (calls.length === 0) return;

  for (const args of calls) {
    const body = readBody(bodySource(args), input.cwd);
    if (body.none) block(`gh pr create is not allowed: ${body.none}. ${WHY}`);
    const { ok, reasons } = checkForBob({
      body: body.text,
      labels: ["merge:bob"],
      template: templateText(input.cwd),
    });
    if (!ok) block(`gh pr create is not allowed: ${reasons.join("; ")}. ${WHY}`);
  }
});
