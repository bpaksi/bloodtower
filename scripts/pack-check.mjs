#!/usr/bin/env node
/*
 * `pnpm pack:check <pack folder> [--base <folder>] [--drafts] [--since <commit or folder>]` (#1001): the one command the reusable
 * `.github/workflows/pack-check.yml` runs on a pack repo's pull request, and the same check run
 * locally.
 *
 * For each Source Pack (`pack.json`) it compiles the pack with `@dark-tower/pack-core/compiler` in
 * release mode into a throwaway folder (drafts and missing media are errors), then reads the
 * compiled folder with the pack lint (`apps/bloodtower/src/server/scripts/packLint.ts`), the way
 * the host loads it. A story pack compiles against `--base`, or else against its sibling folder
 * named after `extends` (or `base`), as `pnpm pack:lint` finds it. A folder with no `pack.json` of
 * its own is a set of packs (like `packs/fixture`): every child folder with a `pack.json` is checked.
 *
 * With `--drafts` the pack is still being made (#1342): it is compiled in dev mode, so a draft and a
 * media file that is not there yet are warnings. Everything else is checked as before.
 *
 * `--since` compares each pack with an earlier version of it, a git commit or a folder (#1315). An
 * asset with no status counts as final, so new or changed media with none is an error, and
 * everything newly marked final is listed.
 *
 * Exit 0 when nothing has an error, 1 on any error, 2 on a usage error. Warnings never fail it.
 * With `GITHUB_STEP_SUMMARY` set, a Markdown report (errors and warnings) is appended to it.
 */
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lintPath } from "../apps/bloodtower/src/server/scripts/packLint.ts";
import { compilePack, SOURCE_FILE } from "../packages/pack-core/src/compiler/index.ts";
import { draftGuard } from "../packages/pack-core/src/studio/index.ts";

const USAGE =
  "Usage: pnpm pack:check <pack folder> [--base <folder>] [--drafts] [--since <commit or folder>]";

const formatIssue = (item) =>
  `file=${item.pack} path=${item.path} rule=${item.rule} message=${item.message}`;

const errorText = (error) => (error instanceof Error ? error.message : String(error));

/** The parsed `pack.json` of a folder, or undefined when it has none or it is not JSON. */
const readSource = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, SOURCE_FILE), "utf8"));
  } catch {
    // Not JSON or unreadable: the compiler reports that with its own rule and path.
    return undefined;
  }
};

/** The source pack folders to check: the folder itself, or its child pack folders, bases first. */
const sourceDirs = (dir) => {
  if (existsSync(join(dir, SOURCE_FILE))) return [dir];
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, SOURCE_FILE)))
    .map((entry) => join(dir, entry.name))
    .sort((a, b) => {
      const rank = (folder) => (readSource(folder)?.kind === "base" ? 0 : 1);
      return rank(a) - rank(b) || a.localeCompare(b);
    });
};

/** The base folder for a story: `--base` when given, else its sibling named after `extends`. */
const baseDirFor = (dir, source, baseDir) => {
  if (baseDir !== undefined) return baseDir;
  const extendsId = source?.extends;
  if (typeof extendsId !== "string" || extendsId === "") return undefined;
  for (const name of [extendsId, "base"]) {
    const candidate = join(dirname(dir), name);
    if (existsSync(join(candidate, SOURCE_FILE))) return candidate;
  }
  return undefined;
};

/** Media that is not there yet: the compile has already warned about it. */
const MISSING_MEDIA = /\brule=A1-19\b/;

/** The earlier version of one pack: a commit, that pack's folder, or the folder of packs it is in. */
const sinceFor = (dir, since, cwd) => {
  const child = join(resolve(cwd, since), basename(dir));
  return existsSync(join(child, SOURCE_FILE)) ? child : since;
};

/** What the draft guard says of one pack, as error lines and a list for the person to see. */
const guardOne = async (id, dir, since, cwd) => {
  if (since === undefined) return { errors: [], finals: [] };
  const { refused, finals } = await draftGuard(dir, sinceFor(dir, since, cwd), cwd);
  const line = (item) =>
    `file=${id} path=assets.${item.id} rule=draft-guard message=${item.message}`;
  return { errors: refused.map(line), finals: finals.map(line) };
};

/** Compile one source pack in release (or dev) mode, then read the compiled folder as the host does. */
const checkOne = async (dir, { baseDir, outDir, drafts, since, cwd }) => {
  const source = readSource(dir);
  const result = await compilePack({
    sourceDir: dir,
    baseDir: source?.kind === "story" ? baseDirFor(dir, source, baseDir) : undefined,
    outDir,
    mode: drafts ? "dev" : "release",
  });
  const id = result.packId ?? basename(dir);
  const errors = result.errors.map(formatIssue);
  const warnings = result.warnings.map(formatIssue);
  if (result.ok && result.outPath) {
    const lint = await lintPath(result.outPath, process.cwd());
    if (lint.exitCode !== 0) {
      errors.push(...lint.lines.filter((line) => !(drafts && MISSING_MEDIA.test(line))));
    }
  } else if (errors.length === 0) {
    errors.push(`file=${id} path=(pack) rule=pack-check message=the compile wrote no manifest.`);
  }
  const guard = await guardOne(id, dir, since, cwd);
  return { id, dir, errors: [...errors, ...guard.errors], warnings, finals: guard.finals };
};

/**
 * Check a pack folder (or a folder of packs). `packDir` and `baseDir` resolve from `cwd`.
 * Returns every pack checked, all errors and warnings, and the exit code.
 */
export async function packCheck({ packDir, baseDir, drafts = false, since, cwd = process.cwd() }) {
  const root = resolve(cwd, packDir);
  const base = baseDir === undefined ? undefined : resolve(cwd, baseDir);
  const dirs = sourceDirs(root);
  if (dirs.length === 0) {
    const errors = [`${root}: no ${SOURCE_FILE} here or in its child folders.`];
    return { exitCode: 1, packs: [], errors, warnings: [], finals: [] };
  }
  const outDir = mkdtempSync(join(tmpdir(), "bloodtower-pack-check-"));
  try {
    const packs = [];
    for (const dir of dirs) {
      try {
        packs.push(await checkOne(dir, { baseDir: base, outDir, drafts, since, cwd }));
      } catch (error) {
        const id = basename(dir);
        const message = `file=${id} path=(pack) rule=pack-check message=${errorText(error)}`;
        packs.push({ id, dir, errors: [message], warnings: [], finals: [] });
      }
    }
    // A story repeats its base's issues (it compiles merged over it): list each once.
    const errors = [...new Set(packs.flatMap((pack) => pack.errors))];
    const warnings = [...new Set(packs.flatMap((pack) => pack.warnings))];
    const finals = packs.flatMap((pack) => pack.finals);
    return { exitCode: errors.length > 0 ? 1 : 0, packs, errors, warnings, finals, drafts };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

const bullets = (lines) => lines.map((line) => `- \`${line.replaceAll("`", "'")}\``);

/** The job-summary Markdown for a report: the verdict, then every error and warning. */
export function summaryMarkdown(report) {
  const names = report.packs.map((pack) => pack.id).join(", ") || "no pack";
  const verdict = report.exitCode === 0 ? "passed" : "failed";
  const mode = report.drafts ? "Dev" : "Release";
  const lines = ["## Pack check", "", `${mode} compile and pack lint ${verdict} (${names}).`, ""];
  if (report.errors.length > 0) {
    lines.push(`### Errors (${report.errors.length})`, "", ...bullets(report.errors), "");
  }
  if (report.finals.length > 0) {
    lines.push(`### Newly final (${report.finals.length})`, "", ...bullets(report.finals), "");
  }
  if (report.warnings.length > 0) {
    lines.push(`### Warnings (${report.warnings.length})`, "", ...bullets(report.warnings), "");
  } else {
    lines.push("No warnings.", "");
  }
  return lines.join("\n");
}

/** Parse the arguments `USAGE` names; undefined on a usage error. */
export function parseArgs(argv) {
  const args = argv.filter((arg) => arg !== "--");
  let packDir;
  let baseDir;
  let since;
  let drafts = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--base") {
      if (baseDir !== undefined || i + 1 >= args.length) return undefined;
      baseDir = args[++i];
    } else if (arg === "--since") {
      if (since !== undefined || !args[i + 1]) return undefined;
      since = args[++i];
    } else if (arg === "--drafts") {
      drafts = true;
    } else if (arg.startsWith("-") || packDir !== undefined) {
      return undefined;
    } else {
      packDir = arg;
    }
  }
  return packDir === undefined ? undefined : { packDir, baseDir, drafts, since };
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error(USAGE);
    process.exit(2);
  }
  // pnpm runs root scripts from the repo root; INIT_CWD is where the command was typed.
  const report = await packCheck({ ...args, cwd: process.env.INIT_CWD ?? process.cwd() });
  for (const pack of report.packs) {
    if (pack.errors.length === 0)
      console.log(`OK ${pack.id} (${args.drafts ? "dev" : "release"} compile and pack lint)`);
  }
  for (const line of report.warnings) console.warn(`warning ${line}`);
  for (const line of report.finals) console.log(`final ${line}`);
  for (const line of report.errors) console.error(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMarkdown(report)}\n`);
  }
  process.exit(report.exitCode);
}
