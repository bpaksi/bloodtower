// Repo check for the agent instruction files (issue #979).
//
// Fails on: a repo path or link in the instruction docs that does not exist, a #anchor
// no heading matches, a dangling symlink under .claude/ or .agents/, a SKILL.md over the
// Antigravity caps, and a tracked packs/*/assets/index.json (R2).
//
// Link rules (so commands and placeholders are not flagged):
//   - Only markdown links `[text](target)` and inline-code spans that are a bare repo
//     path starting with a known top-level folder (TOP_FOLDERS) are checked.
//   - Fenced code blocks are skipped. Links inside inline code are not links.
//   - URLs (any `scheme:`), `mailto:` and `//host` links are skipped.
//   - A code span with a space, `<`, `>`, `*`, `{`, `$` or `...` is a command or a
//     placeholder, not a path. A trailing `:12` or `:12-20` line suffix is dropped.
//   - `#anchor` (alone or after a path to a .md file) must match a heading's GitHub slug.
// Archived plans, specs and cards are not in the scanned list.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_SKILL_BYTES = 24_000;
export const MAX_SKILL_LINES = 800;

const TOP_FOLDERS = ["apps", "packages", "packs", "design", "docs", "scripts", "assets"];
const DOT_FOLDERS = [".agents", ".claude", ".github"];
const DOC_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "README.md",
  "REVIEW.md",
  "docs/sdlc.md",
  "docs/review-a.md",
];
const PATH_START = new RegExp(
  `^(?:${[...TOP_FOLDERS, ...DOT_FOLDERS.map((d) => d.replace(".", "\\."))].join("|")})/`,
);

/** GitHub's heading slug: lowercase, drop punctuation, spaces to hyphens. */
export const githubSlug = (heading) =>
  heading
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

/** Text with fenced code blocks removed (lines kept out, not blanked). */
const withoutFences = (text) => {
  const kept = [];
  let fence = null;
  for (const line of text.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      continue;
    }
    if (mark) {
      fence = mark[1];
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
};

const headingSlugs = (text) => {
  const seen = new Map();
  const slugs = new Set();
  for (const line of withoutFences(text).split("\n")) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const base = githubSlug(match[1]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
};

const isPathSpan = (span) => PATH_START.test(span) && !/[\s<>*{}$]|\.\.\./.test(span);

const referencesIn = (text) => {
  const prose = withoutFences(text);
  const spans = [];
  const noCode = prose.replace(/(`+)([^\n]*?[^`\n])\1(?!`)/g, (_all, _ticks, body) => {
    spans.push(body.trim());
    return " ";
  });
  const links = [...noCode.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) =>
    m[1].replace(/^<|>$/g, ""),
  );
  const paths = spans.filter(isPathSpan).map((span) => span.replace(/:\d+(?:-\d+)?$/, ""));
  return { links, paths };
};

const isExternal = (target) => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");

const checkDoc = (root, rel, problems) => {
  const text = readFileSync(join(root, rel), "utf8");
  const { links, paths } = referencesIn(text);
  const fileDir = dirname(join(root, rel));
  const slugCache = new Map([[join(root, rel), headingSlugs(text)]]);
  const slugsOf = (file) => {
    if (!slugCache.has(file)) slugCache.set(file, headingSlugs(readFileSync(file, "utf8")));
    return slugCache.get(file);
  };

  for (const target of links) {
    if (isExternal(target)) continue;
    const [pathPart, anchor] = target.split("#");
    const file =
      pathPart === ""
        ? join(root, rel)
        : resolve(pathPart.startsWith("/") ? root : fileDir, pathPart.replace(/^\//, ""));
    if (pathPart !== "" && !existsSync(file)) {
      problems.push(`${rel}: link to ${target} (missing path ${pathPart})`);
      continue;
    }
    if (anchor && (pathPart === "" || file.endsWith(".md"))) {
      if (!lstatSync(file).isFile()) continue;
      if (!slugsOf(file).has(anchor.toLowerCase())) {
        problems.push(`${rel}: link to ${target} (no heading matches #${anchor})`);
      }
    }
  }

  for (const path of paths) {
    const [pathPart] = path.split("#");
    if (!existsSync(join(root, pathPart))) problems.push(`${rel}: path ${path} does not exist`);
  }
};

const walk = (dir, visit) => {
  if (!lstatSync(dir, { throwIfNoEntry: false })) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    visit(full, entry);
    if (entry.isDirectory()) walk(full, visit);
  }
};

const cleanGitEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") || key === "BLOODTOWER_HOME") delete env[key];
  }
  return env;
};

/**
 * Problems on main when this check landed (#979) that sit outside its Touches, so they
 * are listed here instead of loosening a rule. Each is an exact match; one that no longer
 * matches anything fails as "stale", so fixing the file means deleting its line here.
 * Cleanup is reported under Follow-ups on the #979 PR.
 */
export const KNOWN_EXCEPTIONS = [
  // Another repo's file (bpaksi/foundry), named in prose.
  {
    pattern: /^AGENTS\.md: path docs\/plan-foundry-v2\.md does not exist$/,
    why: "file lives in bpaksi/foundry",
  },
  // Relative to a pack folder (packs/<id>/assets/index.json), not to the repo root.
  { pattern: /^AGENTS\.md: path assets\/index\.json does not exist$/, why: "pack-relative path" },
  // README names the folders #943 archived, on purpose.
  { pattern: /^README\.md: path apps\/tower-poc does not exist$/, why: "named as archived (#943)" },
  {
    pattern: /^README\.md: path apps\/burgomaster-funeral-poc does not exist$/,
    why: "named as archived (#943)",
  },
  // docs/sdlc.md still names files that are gone; needs a docs fix outside #979's Touches.
  {
    pattern: /^docs\/sdlc\.md: path \.agents\/hooks\/format\.sh does not exist$/,
    why: "stale reference in docs/sdlc.md",
  },
  {
    pattern: /^docs\/sdlc\.md: path assets\/stories\/ does not exist$/,
    why: "stale reference in docs/sdlc.md",
  },
  // forgekit's plan-run skill is over Antigravity's caps; trimming it is its own change.
  {
    pattern: /^\.agents\/skills\/plan-run\/SKILL\.md: \d+ bytes, over \d+$/,
    why: "plan-run skill over the byte cap",
  },
];

/** Runs every check against the repo at `root`. Returns { ok, problems }. */
export const checkAgentConfig = (root, { exceptions = KNOWN_EXCEPTIONS } = {}) => {
  const problems = [];
  const found = problems;
  const posix = (path) => relative(root, path).split(sep).join("/");

  const skillsDir = join(root, ".agents/skills");
  const skillFiles = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => `.agents/skills/${e.name}/SKILL.md`)
    : [];
  const skills = [];
  for (const rel of skillFiles) {
    if (existsSync(join(root, rel))) skills.push(rel);
    else problems.push(`${rel}: missing (a skill folder needs a SKILL.md)`);
  }

  for (const rel of [...DOC_FILES, ...skills]) {
    if (!existsSync(join(root, rel))) {
      if (DOC_FILES.includes(rel)) problems.push(`${rel}: listed instruction file is missing`);
      continue;
    }
    checkDoc(root, rel, problems);
  }

  for (const top of [".claude", ".agents"]) {
    walk(join(root, top), (full, entry) => {
      if (entry.isSymbolicLink() && !existsSync(full)) {
        problems.push(`${posix(full)}: dangling symlink`);
      }
    });
  }

  for (const rel of skills) {
    const text = readFileSync(join(root, rel), "utf8");
    const bytes = Buffer.byteLength(text);
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    if (bytes > MAX_SKILL_BYTES) problems.push(`${rel}: ${bytes} bytes, over ${MAX_SKILL_BYTES}`);
    if (lines > MAX_SKILL_LINES) problems.push(`${rel}: ${lines} lines, over ${MAX_SKILL_LINES}`);
  }

  const listed = spawnSync("git", ["ls-files", "-z", "--", "packs"], {
    cwd: root,
    env: cleanGitEnv(),
    encoding: "utf8",
  });
  if (listed.status !== 0) {
    problems.push(`git ls-files failed: ${(listed.stderr || listed.error?.message || "").trim()}`);
  } else {
    for (const file of listed.stdout.split("\0")) {
      if (/^packs\/(?:.+\/)?assets\/index\.json$/.test(file)) {
        problems.push(`${file}: tracked, but packs/**/assets/index.json is never committed (R2)`);
      }
    }
  }

  // .gitignore must not name an apps/<x>/ folder that is gone (wildcard names are fine).
  const ignoreFile = join(root, ".gitignore");
  if (existsSync(ignoreFile)) {
    for (const line of readFileSync(ignoreFile, "utf8").split("\n")) {
      const named = /^\/?apps\/([^/*?[\]\s]+)\//.exec(line.trim());
      if (named && !existsSync(join(root, "apps", named[1]))) {
        problems.push(`.gitignore: names apps/${named[1]}/, which does not exist`);
      }
    }
  }

  const reported = found.filter((p) => !exceptions.some((e) => e.pattern.test(p)));
  for (const e of exceptions) {
    if (!found.some((p) => e.pattern.test(p))) {
      reported.push(`stale exception (${e.why}): ${e.pattern} matches nothing; delete it`);
    }
  }
  return { ok: reported.length === 0, problems: reported };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = checkAgentConfig(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  for (const problem of result.problems) console.error(problem);
  process.exit(result.ok ? 0 : 1);
}
