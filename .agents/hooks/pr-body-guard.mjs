// PreToolUse (Bash): `gh pr create` (or its alias `gh pr new`) must carry the PR template's `## For Bob` section, filled in.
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

const SUBSTITUTION = /\$\(|`|\$\{?\w/;

const WHY =
  `Every PR is opened from ${TEMPLATE} with its "## For Bob" section filled in: ` +
  "decision asked, time needed, what CI already proves, how to try it, what to look at, screenshots. " +
  "Pass the whole body with --body or --body-file.";

// `gh pr new` is an alias of `gh pr create`.
const CREATE = new Set(["create", "new"]);

// Stand-ins for a backtick and a `$` written inside single quotes, where the shell keeps them as
// they are. splitCommands drops the quotes, so they are swapped out before it runs and back after.
const LITERAL = { "`": "", $: "" };
const RESTORE = { "": "`", "": "$" };

/**
 * The command with each backtick and `$` inside single quotes swapped for its stand-in.
 * `ansiC` is true when it uses `$'...'`, where `\'` does not end the quote: the guard does not read
 * that quoting, so it leaves the rest of the command as it is and the caller refuses it.
 */
const markLiterals = (command) => {
  let out = "";
  let inDouble = false;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (char === "\\" && i + 1 < command.length) {
      out += char + command[++i];
    } else if (char === "$" && command[i + 1] === "'" && !inDouble) {
      return { text: out + command.slice(i), ansiC: true };
    } else if (char === '"') {
      inDouble = !inDouble;
      out += char;
    } else if (char === "'" && !inDouble) {
      const close = command.indexOf("'", i + 1);
      const end = close === -1 ? command.length : close;
      out += `'${command.slice(i + 1, end).replace(/[`$]/g, (c) => LITERAL[c])}`;
      if (close !== -1) out += "'";
      i = end;
    } else {
      out += char;
    }
  }
  return { text: out, ansiC: false };
};
const restoreLiterals = (text) => text.replace(/[]/g, (c) => RESTORE[c]);

/** The arguments after gh's `-R <repo>` / `--repo <repo>` / `--repo=<repo>`, which may come first. */
const pastRepoFlag = (args) => {
  let i = 0;
  while (i < args.length) {
    if (args[i] === "-R" || args[i] === "--repo") i += 2;
    else if (args[i].startsWith("--repo=") || /^-R./.test(args[i])) i += 1;
    else break;
  }
  return args.slice(i);
};

const ANSI_C =
  "the command uses $'...' quoting, which the guard does not read; " +
  "put literal text in plain single quotes or use --body-file";

/**
 * The `gh pr create` (or `gh pr new`) calls in a shell command, looking inside `bash -c "..."`:
 * `{ verb, args, unreadable }`, with backticks and `$` from single quotes still as their stand-ins.
 * `unreadable` says why the guard cannot trust its reading of the call, when it cannot.
 */
const createCalls = (command, depth = 0) => {
  const found = [];
  const { text, ansiC } = markLiterals(command);
  for (const { words } of splitCommands(text)) {
    const { name, args: all } = commandOf(words);
    const args = name === "gh" ? pastRepoFlag(all) : all;
    if (name === "gh" && args[0] === "pr" && CREATE.has(args[1])) {
      found.push({ verb: args[1], args: args.slice(2), unreadable: ansiC ? ANSI_C : undefined });
    } else if (SHELLS.has(name) && depth < 3) {
      const at = args.indexOf("-c");
      if (at !== -1 && typeof args[at + 1] === "string") {
        // The script has its own quoting: read it afresh.
        found.push(...createCalls(restoreLiterals(args[at + 1]), depth + 1));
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
    const file = restoreLiterals(source.file);
    const path = resolve(cwd || ".", file);
    if (!existsSync(path)) {
      return { none: `the body file ${file} does not exist yet; write it before this call` };
    }
    return { text: readFileSync(path, "utf8") };
  }
  const text = source.text ?? "";
  const heredoc = HEREDOC.exec(text);
  // A heredoc whose delimiter is quoted (`<<'EOF'`) keeps its text as it is; an unquoted one
  // expands it, so it is checked like any other text.
  if (heredoc && heredoc[1]) return { text: restoreLiterals(heredoc[3]) };
  const literal = heredoc ? heredoc[3] : text;
  // Only a backtick or `$` outside single quotes is still here as itself.
  if (SUBSTITUTION.test(literal)) {
    return {
      none: heredoc
        ? "the heredoc body has a command substitution or variable (`...`, $(...) or $VAR) and an " +
          "unquoted delimiter, so the shell expands it; quote the delimiter (<<'EOF') or use --body-file"
        : "the body has a command substitution or variable (`...`, $(...) or $VAR) outside single quotes, " +
          "which only the shell can expand; put literal text in single quotes or use --body-file",
    };
  }
  return { text: restoreLiterals(literal) };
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

  for (const { verb, args, unreadable } of calls) {
    if (unreadable) block(`gh pr ${verb} is not allowed: ${unreadable}. ${WHY}`);
    const body = readBody(bodySource(args), input.cwd);
    if (body.none) block(`gh pr ${verb} is not allowed: ${body.none}. ${WHY}`);
    const { ok, reasons } = checkForBob({
      body: body.text,
      labels: ["merge:bob"],
      template: templateText(input.cwd),
    });
    if (!ok) block(`gh pr ${verb} is not allowed: ${reasons.join("; ")}. ${WHY}`);
  }
});
