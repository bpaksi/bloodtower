// PreToolUse runner for both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
//
//   run-guards.mjs <class> [--claude]   runs every guard guards.json lists for the tool class
//                                       (read, write or shell), in the listed order
//   run-guards.mjs <guard…> [--claude]  runs the named guards (tests only; configs pass a class)
//
// Antigravity (default): translates its camelCase `toolCall` payload into the Claude hook schema
// the guards read and prints its JSON decision (`{"decision":"allow"}` or
// `{"decision":"deny","reason":"..."}`), always exiting 0.
// Claude (`--claude`): passes Claude's payload through unchanged; a deny writes the reason to stderr
// and exits 2, an allow exits 0 with no output.
// Both fail closed: a missing guards.json or guard file, a guard that crashes or exits non-zero,
// or bad input denies the call.
//
// Launch: both configs run `node "<repo>/.agents/hooks/run-guards.mjs" <class>` with the repo root
// from `git rev-parse --show-toplevel`, because neither vendor promises which folder a hook starts
// in; hooks.test.mjs launches every configured command from the repo root, `.agents/` and `apps/`.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const GUARDS_FILE = resolve(HERE, "guards.json");

/** The tool classes guards.json may name. */
export const TOOL_CLASSES = ["read", "write", "shell"];

/** The guards guards.json lists for a tool class, in their listed order. Throws on a bad list. */
export const guardsForClass = (toolClass, file = GUARDS_FILE) => {
  if (!TOOL_CLASSES.includes(toolClass)) {
    throw new Error(`unknown tool class "${toolClass}" (expected ${TOOL_CLASSES.join(", ")})`);
  }
  const list = JSON.parse(readFileSync(file, "utf8")).guards;
  if (!list || typeof list !== "object") throw new Error("guards.json has no guards object");
  const names = [];
  for (const [name, classes] of Object.entries(list)) {
    if (!Array.isArray(classes)) throw new Error(`guards.json: ${name} has no class list`);
    if (classes.includes(toolClass)) names.push(name);
  }
  return names;
};

let claudeMode = false;

const deny = (reason) => {
  if (claudeMode) {
    process.stderr.write(`${reason}\n`);
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
  process.exit(0);
};

const allow = () => {
  if (!claudeMode) process.stdout.write(`${JSON.stringify({ decision: "allow" })}\n`);
  process.exit(0);
};

const resolveGuard = (name) => {
  const local = resolve(HERE, `${name}.mjs`);
  return existsSync(local) ? local : undefined;
};

/** Claude's payload is already in the guards' shape; check it enough to fail closed on garbage. */
const claudePayload = (input) => {
  if (!input || typeof input.tool_name !== "string") {
    throw new Error("missing tool_name in PreToolUse payload");
  }
  return input;
};

/** Translates an Antigravity PreToolUse payload into the Claude hook stdin shape. */
export const translatePayload = (input) => {
  const cwd = input.cwd || input.workspacePaths?.[0] || REPO_ROOT;
  const call = input.toolCall;
  if (!call || typeof call.name !== "string") {
    throw new Error("missing toolCall.name in PreToolUse payload");
  }
  const args = call.args ?? {};
  const name = call.name;

  if (name === "run_command") {
    const command = args.CommandLine ?? args.command ?? "";
    return { tool_name: "Bash", cwd, tool_input: { command } };
  }

  if (name === "read_file" || name === "view_file") {
    const file_path = args.Path ?? args.AbsolutePath ?? args.file_path ?? "";
    return { tool_name: "Read", cwd, tool_input: { file_path } };
  }

  if (name === "write_file" || name === "write_to_file") {
    const file_path = args.Path ?? args.TargetFile ?? args.file_path ?? "";
    const raw = args.Content ?? args.CodeContent ?? args.content ?? "";
    let content = raw;
    if (args.Append === true && file_path && !basename(file_path).startsWith(".env")) {
      const fullPath = resolve(cwd, file_path);
      const before = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : "";
      content = `${before}${raw}`;
    }
    return { tool_name: "Write", cwd, tool_input: { file_path, content } };
  }

  if (name === "edit_file") {
    const file_path = args.Path ?? args.file_path ?? "";
    return {
      tool_name: "Edit",
      cwd,
      tool_input: {
        file_path,
        old_string: args.Target ?? "",
        new_string: args.Replacement ?? "",
        replace_all: true,
      },
    };
  }

  if (name === "replace_file_content") {
    const file_path = args.TargetFile ?? args.Path ?? args.file_path ?? "";
    return {
      tool_name: "Edit",
      cwd,
      tool_input: {
        file_path,
        old_string: args.TargetContent ?? "",
        new_string: args.ReplacementContent ?? "",
        replace_all: Boolean(args.AllowMultiple),
      },
    };
  }

  if (name === "multi_replace_file_content") {
    const file_path = args.TargetFile ?? args.Path ?? args.file_path ?? "";
    const chunks = Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : [];
    return {
      tool_name: "MultiEdit",
      cwd,
      tool_input: {
        file_path,
        edits: chunks.map((chunk) => ({
          old_string: chunk.TargetContent ?? "",
          new_string: chunk.ReplacementContent ?? "",
          replace_all: Boolean(chunk.AllowMultiple),
        })),
      },
    };
  }

  throw new Error(`unsupported toolCall.name: ${name}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  claudeMode = args.includes("--claude");
  const names = args.filter((arg) => arg !== "--claude");
  try {
    if (names.length === 0) {
      deny(
        "run-guards was invoked with no tool class or guard names. Tell Bob; do not work around it.",
      );
    }
    const guards =
      names.length === 1 && TOOL_CLASSES.includes(names[0]) ? guardsForClass(names[0]) : names;
    const raw = readFileSync(0, "utf8");
    const input = JSON.parse(raw || "{}");
    const translated = JSON.stringify(claudeMode ? claudePayload(input) : translatePayload(input));

    for (const name of guards) {
      const script = resolveGuard(name);
      if (!script) {
        deny(`guard hook "${name}" was not found. Tell Bob; do not work around it.`);
      }
      const result = spawnSync(process.execPath, [script], {
        input: translated,
        encoding: "utf8",
      });
      if (result.error) {
        deny(
          `the ${name} hook failed to launch (${result.error.message}). Tell Bob; do not work around it.`,
        );
      }
      if (result.status !== 0) {
        const message = (result.stderr || "").trim();
        deny(
          message ||
            `the ${name} hook blocked the call (exit ${result.status ?? result.signal}). Tell Bob; do not work around it.`,
        );
      }
    }
    allow();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deny(`the run-guards hook failed (${message}). Tell Bob; do not work around it.`);
  }
}
