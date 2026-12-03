// Counts fixed sleeps and reads straight after a press in the Bloodtower e2e specs, per file,
// and holds each count to scripts/e2e-waits-allowlist.json (CU/17, design 5). More than the
// allowance fails, and so does less, naming the allowlist line to lower: the list only shrinks.
// A file not in the list is allowed 0. support/device.ts holds the shared helpers and is exempt.
//
// Rules, per file:
// - wait: any `waitForTimeout(`.
// - read-after-press: a non-retrying read after a press in the same function, with no wait between.
//   Only a wait every path passes through clears the press: not one inside an `if` without a
//   waiting `else`, a loop, a `switch`, a `catch` or a braceless conditional.
// Comments, strings and regex literals are ignored. "Same function" is found from braces: a `{`
// after `=>`, after `function`, or after a method head opens a function; any other `{` is a
// block of the function around it. Part of `pnpm check:repo`.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const TESTS_DIR = "apps/bloodtower/src/e2e/tests";
export const ALLOWLIST = "scripts/e2e-waits-allowlist.json";
const EXEMPT = new Set(["support/device.ts"]);
export const RULES = ["wait", "read-after-press"];

const READS = [
  "evaluateAll",
  "allInnerTexts",
  "allTextContents",
  "getAttribute",
  "count",
  "innerText",
  "textContent",
  "inputValue",
  "isVisible",
  "isEnabled",
  "isChecked",
];
// `act` and the support/device.ts helpers built on it wait for the host's ack or a named view.
const WAIT_HELPERS = [
  "act",
  "actOn",
  "actByAction",
  "pressOpen",
  "pressBetween",
  "untilScreen",
  "holdsFor",
  "tableChanged",
];

// Spec helpers that press: two Playwright wrappers, and the raw `act` senders, whose own send sits
// inside a `page.evaluate` callback and so never counts in the function that calls them.
const PRESS_HELPERS = ["clickAct", "pressOnce", "sendAct", "sendActFromTest", "sendBattlePress"];

const EVENT = new RegExp(
  [
    String.raw`(?<press>\.(?:click|dblclick|tap|press|dispatchEvent)\(|(?<!\bfunction\s+)\b(?:${PRESS_HELPERS.join("|")})\(|\bsend\()`,
    String.raw`(?<wait>\b(?:${WAIT_HELPERS.join("|")})\(|\bawait\s+expect\s*\(|\bexpect\.poll\(|\.toPass\(|\bwaitFor\w*\()`,
    String.raw`(?<read>\.(?:${READS.join("|")})\()`,
    "(?<brace>[{};])",
    String.raw`(?<exit>\b(?:return|throw)\b)`,
  ].join("|"),
  "g",
);
const SLEEP = /\bwaitForTimeout\(/g;
const KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "with", "return"]);
const REGEX_AFTER = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_AFTER_WORDS = /\b(?:return|typeof|case|do|else|in|of|void|await|yield|delete)$/;

/**
 * Returns `text` with comments, string and template text, and regex literals blanked to spaces
 * (newlines kept), so offsets and line numbers still match. Template `${}` code is kept.
 */
export const stripNonCode = (text) => {
  const out = text.split("");
  const blank = (from, to) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  };
  // Each entry is the brace depth inside one open template `${`.
  const templateDepths = [];
  let i = 0;
  const n = text.length;

  const scanTemplate = () => {
    // At the first char after an opening backtick or a closing `}` of `${`.
    const start = i;
    while (i < n) {
      const ch = text[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "`") {
        blank(start, i + 1);
        i++;
        return;
      }
      if (ch === "$" && text[i + 1] === "{") {
        blank(start, i + 2);
        i += 2;
        templateDepths.push(0);
        return;
      }
      i++;
    }
    blank(start, n);
  };

  const lastSignificant = (pos) => {
    let j = pos - 1;
    while (j >= 0 && /\s/.test(out[j])) j--;
    return j;
  };

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(i, stop);
      i = stop;
    } else if (ch === '"' || ch === "'") {
      const start = i;
      i++;
      while (i < n && text[i] !== ch && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      i++;
      blank(start + 1, Math.min(i - 1, n));
    } else if (ch === "`") {
      out[i] = " ";
      i++;
      scanTemplate();
    } else if (ch === "{" && templateDepths.length > 0) {
      templateDepths[templateDepths.length - 1]++;
      i++;
    } else if (ch === "}" && templateDepths.length > 0 && templateDepths.at(-1) === 0) {
      templateDepths.pop();
      out[i] = " ";
      i++;
      scanTemplate();
    } else if (ch === "}" && templateDepths.length > 0) {
      templateDepths[templateDepths.length - 1]--;
      i++;
    } else if (ch === "/") {
      const j = lastSignificant(i);
      const before = j < 0 ? "" : out[j];
      const word = out
        .slice(Math.max(0, j - 9), j + 1)
        .join("")
        .trimEnd();
      if (j < 0 || REGEX_AFTER.has(before) || REGEX_AFTER_WORDS.test(word)) {
        const start = i;
        i++;
        let inClass = false;
        while (i < n && text[i] !== "\n") {
          const c = text[i];
          if (c === "\\") {
            i += 2;
            continue;
          }
          if (c === "[") inClass = true;
          else if (c === "]") inClass = false;
          else if (c === "/" && !inClass) break;
          i++;
        }
        i++;
        blank(start, Math.min(i, n));
      } else {
        i++;
      }
    } else {
      i++;
    }
  }
  return out.join("");
};

const opensFunction = (head) => {
  if (/=>\s*$/.test(head) || /\bfunction\b/.test(head)) return true;
  const method = head.match(
    /^\s*(?:(?:async|static|get|set|public|private|protected)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([\s\S]*\)\s*(?::[\s\S]*)?$/,
  );
  return method !== null && !KEYWORDS.has(method[1]);
};

const matchingParen = (code, open) => {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return code.length;
};

/** Per rule, the 1-based lines of each violation in one file's source. */
export const scanSource = (text) => {
  const code = stripNonCode(text);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const found = { wait: [], "read-after-press": [] };
  for (const match of code.matchAll(SLEEP)) found.wait.push(lineOf(match.index));

  /** Whether the code at `index` is the body of a braceless `if`, `else` or loop. */
  const bracelessBody = (from, index) => {
    const head = code.slice(from, index);
    const opened = head.match(/^\s*(?:else\s+)?(?:if|for|while)\s*(?:await\s*)?\(/);
    if (opened) return index > matchingParen(code, from + opened[0].length - 1);
    return /^\s*else\b/.test(head);
  };
  /** Whether a call's arguments, as written, hold `word` as a string. */
  const names = (match, word) => {
    const open = match.index + match[0].length - 1;
    const args = text.slice(open, matchingParen(code, open) + 1);
    return new RegExp(`["'\`]${word}["'\`]`).test(args);
  };

  // A function frame starts with no press pending and hands nothing back. A block frame starts
  // with its parent's state; when it closes, a press stays pending after it if any path leaves it
  // pending: through the block (unless it returned or threw) or around a block that can be skipped.
  // `chain` holds an `if` whose `else` may still follow: the state before it, and its branches'.
  const frame = (pending, kind) => ({ pending, kind, exits: false, chain: null });
  const frames = [frame(false, "fn")];
  let lastBoundary = 0;
  const open = (head) => {
    const state = frames.at(-1);
    if (opensFunction(head)) return frame(false, "fn");
    if (/^\s*else\b/.test(head) && state.chain) {
      return frame(state.chain.entry, /^\s*else\s+if\b/.test(head) ? "else-if" : "else");
    }
    if (/^\s*if\b/.test(head)) return frame(state.pending, "if");
    const skippable = /^\s*(?:for|while|switch|catch|else)\b/.test(head);
    return frame(state.pending, skippable ? "skippable" : "plain");
  };
  const close = (closed, parent) => {
    const through = !closed.exits && closed.pending;
    if (closed.kind === "plain") {
      if (!closed.exits) parent.pending = closed.pending;
    } else if (closed.kind === "skippable") {
      parent.pending ||= through;
    } else if (closed.kind === "if") {
      parent.chain = { entry: parent.pending, branches: through };
      parent.pending ||= through;
    } else if (closed.kind === "else-if") {
      parent.chain.branches ||= through;
      parent.pending = parent.chain.entry || parent.chain.branches;
    } else if (closed.kind === "else") {
      parent.pending = parent.chain.branches || through;
      parent.chain = null;
    }
  };
  for (const match of code.matchAll(EVENT)) {
    const state = frames.at(-1);
    const { press, wait, read, brace, exit } = match.groups;
    if (brace === "{") {
      frames.push(open(code.slice(lastBoundary, match.index)));
      lastBoundary = match.index + 1;
    } else if (brace === "}") {
      if (frames.length > 1) {
        const closed = frames.pop();
        close(closed, frames.at(-1));
      }
      lastBoundary = match.index + 1;
    } else if (exit) {
      if (!bracelessBody(lastBoundary, match.index)) state.exits = true;
    } else if (brace === ";") {
      state.chain = null;
      lastBoundary = match.index + 1;
    } else if (press) {
      if (press === "send(") {
        if (names(match, "act")) state.pending = true;
      } else if (press === ".dispatchEvent(") {
        if (names(match, "click")) state.pending = true;
      } else {
        state.pending = true;
      }
    } else if (wait) {
      if (!bracelessBody(lastBoundary, match.index)) state.pending = false;
    } else if (read && state.pending) {
      found["read-after-press"].push(lineOf(match.index));
    }
  }
  return found;
};

const listFiles = (dir) => {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(full);
    }
  };
  walk(dir);
  return files.sort();
};

const toPosix = (path) => path.split(sep).join("/");

const allowlistLine = (allowText, file, rule) => {
  const lines = allowText.split("\n");
  const fileLine = lines.findIndex((line) => line.includes(JSON.stringify(file)));
  if (fileLine === -1) return null;
  for (let i = fileLine + 1; i < lines.length; i++) {
    if (lines[i].includes(JSON.stringify(rule))) return i + 1;
    if (lines[i].includes("}")) break;
  }
  return fileLine + 1;
};

const lineList = (lines) => (lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.join(", ")}`);

/** Returns one message per violation. An empty list means the specs pass. */
export const checkE2eWaits = (root) => {
  const errors = [];
  let allowText;
  let allowlist;
  try {
    allowText = readFileSync(join(root, ALLOWLIST), "utf8");
  } catch (error) {
    return [`${ALLOWLIST}: cannot read (${error instanceof Error ? error.message : error}).`];
  }
  try {
    allowlist = JSON.parse(allowText);
  } catch (error) {
    return [`${ALLOWLIST}: not valid JSON (${error instanceof Error ? error.message : error}).`];
  }
  if (allowlist === null || typeof allowlist !== "object" || Array.isArray(allowlist)) {
    return [`${ALLOWLIST}: must be an object of file → { rule: count }.`];
  }

  const testsDir = join(root, TESTS_DIR);
  const counts = new Map();
  for (const full of listFiles(testsDir)) {
    const rel = toPosix(relative(testsDir, full));
    if (EXEMPT.has(rel)) continue;
    counts.set(rel, scanSource(readFileSync(full, "utf8")));
  }

  for (const [file, rules] of Object.entries(allowlist)) {
    if (!counts.has(file)) {
      errors.push(`${ALLOWLIST}: "${file}" has no such file in ${TESTS_DIR}; remove it.`);
      continue;
    }
    if (rules === null || typeof rules !== "object" || Array.isArray(rules)) {
      errors.push(`${ALLOWLIST}: "${file}" must map rules to counts.`);
      continue;
    }
    for (const [rule, allowed] of Object.entries(rules)) {
      if (!RULES.includes(rule)) {
        errors.push(`${ALLOWLIST}: "${file}" has unknown rule "${rule}".`);
      } else if (!Number.isInteger(allowed) || allowed < 0) {
        errors.push(`${ALLOWLIST}: "${file}" "${rule}" must be a whole number 0 or more.`);
      }
    }
  }

  for (const [file, found] of counts) {
    for (const rule of RULES) {
      const lines = found[rule];
      const raw = allowlist[file]?.[rule];
      const allowed = Number.isInteger(raw) && raw >= 0 ? raw : 0;
      const where = `${TESTS_DIR}/${file}`;
      if (lines.length > allowed) {
        errors.push(`${where}: ${rule} ${lines.length} > ${allowed} allowed (${lineList(lines)}).`);
      } else if (lines.length < allowed) {
        const line = allowlistLine(allowText, file, rule);
        const fix = lines.length === 0 ? "remove it" : `lower it to ${lines.length}`;
        errors.push(
          `${where}: ${rule} ${lines.length} < ${allowed} allowed. ${ALLOWLIST} line ${line}: ${fix}.`,
        );
      }
    }
  }
  return errors;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const errors = checkE2eWaits(root);
  for (const error of errors) console.error(error);
  if (errors.length > 0) {
    console.error(
      "\nE2E specs wait for a named view, not a fixed time, and read only after act, untilScreen or a retrying expect.",
    );
    console.error(
      `See apps/bloodtower/plans/briefs/CU/17-act-and-wait/plan.md (design 5) and ${ALLOWLIST}.`,
    );
    process.exit(1);
  }
}
