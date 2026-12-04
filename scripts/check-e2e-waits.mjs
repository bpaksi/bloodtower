// Counts fixed sleeps and reads straight after a press in the Bloodtower e2e specs, per file,
// and holds each count to scripts/e2e-waits-allowlist.json (CU/17, design 5). More than the
// allowance fails, and so does less, naming the allowlist line to lower: the list only shrinks.
// A file not in the list is allowed 0. support/device.ts holds the shared helpers and is exempt.
//
// Rules, per file:
// - wait: any `waitForTimeout(`.
// - read-after-press: a non-retrying read after a press in the same function, with no wait between.
// A press is `.click(`, `.dblclick(`, `.tap(`, `.press(`, `.dispatchEvent("click")`, `clickAct(`,
// `pressOnce(`, a raw `send(` of an `act`, or the spec wrappers `sendAct(`, `sendActFromTest(` and
// `sendBattlePress(` (a raw send sits inside a `pad.evaluate` callback, a separate function, so the wrapper call in
// the calling function is what counts). Only a wait that every path passes through clears a
// press: a wait inside an `if`, `else`, loop, `switch` or `catch` block, or in a braceless
// `if (b) await ...;`, does not, and a braceless `if (b) return;` does not end its block.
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

const EVENT = new RegExp(
  [
    String.raw`(?<press>\.(?:click|dblclick|tap|press)\(|(?<!\bfunction\s+)\b(?:clickAct|pressOnce|sendAct|sendActFromTest|sendBattlePress)\(|\bsend\(|\.dispatchEvent\()`,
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

// A block opened by one of these may be skipped: its waits clear nothing after it.
const CONDITIONAL_HEAD = /^\s*(?:else\b|catch\b|(?:if|while|switch|for(?:\s+await)?)\s*\()/;

// True when `head` (the statement so far) is a braceless `if (...)`, loop or `else` that has
// reached its body, so the event being read belongs to a body that may be skipped.
const inBracelessBody = (head) => {
  if (/^\s*else\b/.test(head) || /[\s)]else\b/.test(head)) return true;
  const keyword = /(?:^|[^\w$.])(?:if|while|for(?:\s+await)?)\s*\(/g;
  let last = null;
  for (let m = keyword.exec(head); m !== null; m = keyword.exec(head)) last = m;
  if (last === null) return false;
  const open = last.index + last[0].length - 1;
  return matchingParen(head, open) < head.length;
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

// True when `rest` (the code straight after a closing `}`) begins a braced `else {` or `else if (...) {`.
const elseOpensBlock = (rest) => {
  const m = rest.match(/^\s*else\b/);
  if (m === null) return false;
  const afterElse = rest.slice(m[0].length);
  if (/^\s*\{/.test(afterElse)) return true;
  const elseIf = afterElse.match(/^\s*if\s*\(/);
  if (elseIf === null) return false;
  const close = matchingParen(afterElse, elseIf[0].length - 1);
  return close < afterElse.length && /^\s*\{/.test(afterElse.slice(close + 1));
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

  // A function frame starts with no press pending and hands nothing back. A block frame starts
  // with its parent's state. A plain block hands its state back when it closes. A conditional
  // block (`if`, `else`, a loop, `switch`, `catch`) may be skipped, so a chain of them hands back
  // a press pending on any path through it, and a wait clears only if every path has one.
  // A block that returned or threw hands nothing back.
  const frames = [{ pending: false, fn: true, exits: false, cond: false, chain: null }];
  let lastBoundary = 0;
  for (const match of code.matchAll(EVENT)) {
    const state = frames.at(-1);
    const { press, wait, read, brace, exit } = match.groups;
    if (brace === "{") {
      const head = code.slice(lastBoundary, match.index);
      const fn = opensFunction(head);
      const cond = !fn && CONDITIONAL_HEAD.test(head);
      if (cond) {
        const isElse = /^\s*else\b/.test(head);
        if (!isElse || state.chain === null) state.chain = { outs: [], hasElse: false };
        if (isElse && /^\s*else\s*$/.test(head)) state.chain.hasElse = true;
      }
      frames.push({ pending: fn ? false : state.pending, fn, exits: false, cond, chain: null });
      lastBoundary = match.index + 1;
    } else if (brace === "}") {
      if (frames.length > 1) {
        const closed = frames.pop();
        const parent = frames.at(-1);
        if (!closed.fn && closed.cond && parent.chain !== null) {
          if (!closed.exits) parent.chain.outs.push(closed.pending);
          if (!elseOpensBlock(code.slice(match.index + 1))) {
            const { outs, hasElse } = parent.chain;
            const through = outs.some(Boolean);
            // With a final `else` every path ran a branch; without one the skip path keeps the old state.
            if (!hasElse) parent.pending = parent.pending || through;
            else if (outs.length > 0) parent.pending = through;
            parent.chain = null;
          }
        } else if (!closed.fn && !closed.exits) {
          parent.pending = closed.pending;
        }
      }
      lastBoundary = match.index + 1;
    } else if (exit) {
      // A braceless `if (b) return;` ends only the path where b holds.
      if (!inBracelessBody(code.slice(lastBoundary, match.index))) state.exits = true;
    } else if (brace === ";") {
      lastBoundary = match.index + 1;
    } else if (press) {
      if (press === "send(") {
        const open = match.index + press.length - 1;
        const args = text.slice(open, matchingParen(code, open) + 1);
        if (/["'`]act["'`]/.test(args)) state.pending = true;
      } else if (press === ".dispatchEvent(") {
        // `locator.dispatchEvent("click")` is a press; `window.dispatchEvent(new Event(...))` is not.
        const open = match.index + press.length;
        if (/^\s*["'`]click["'`]/.test(text.slice(open))) state.pending = true;
      } else {
        state.pending = true;
      }
    } else if (wait) {
      if (!inBracelessBody(code.slice(lastBoundary, match.index))) state.pending = false;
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
