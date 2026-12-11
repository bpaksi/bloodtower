import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { formatSimReport } from "../../engine/sim/report.ts";
import { simulateBatch as runBatch } from "../../engine/sim/runner.ts";
import { defaultPacksDir } from "../config.ts";
import { loadStoryCatalog } from "../core/loadStories.ts";
import { formatTuningReport, runTuningPass } from "../core/tuningPass.ts";
import { compileFixturePacks, FIXTURE_PACKS_DIR } from "../pack/fixture.ts";

const parseArgs = () => {
  const args = process.argv.slice(2);
  let tuningPass = false;
  let games = 1;
  let days = 1;
  let seed = "s";
  let gamesPerCell = 100;
  let packsDir: string | null = null;
  let outFile: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--tuning-pass") {
      tuningPass = true;
    } else if (arg === "--games" && args[i + 1]) {
      games = Number(args[++i]);
    } else if (arg === "--days" && args[i + 1]) {
      days = Number(args[++i]);
    } else if (arg === "--seed" && args[i + 1]) {
      seed = args[++i] ?? seed;
    } else if (arg === "--games-per-cell" && args[i + 1]) {
      gamesPerCell = Number(args[++i]);
    } else if (arg === "--packs-dir" && args[i + 1]) {
      packsDir = resolve(args[++i] ?? "");
    } else if (arg === "--out" && args[i + 1]) {
      outFile = resolve(args[++i] ?? "");
    }
  }
  if (!Number.isInteger(games) || games < 1) throw new Error("--games must be a positive integer.");
  if (!Number.isInteger(days) || days < 1) throw new Error("--days must be a positive integer.");
  if (!Number.isInteger(gamesPerCell) || gamesPerCell < 1) {
    throw new Error("--games-per-cell must be a positive integer.");
  }
  return { tuningPass, games, days, seed, gamesPerCell, packsDir, outFile };
};

const resolvePacksDir = async (explicit: string | null): Promise<string> => {
  if (explicit) return explicit;
  const userPacks = defaultPacksDir(process.env);
  if (existsSync(join(userPacks, "test", "manifest.json"))) return userPacks;
  await compileFixturePacks(FIXTURE_PACKS_DIR);
  return FIXTURE_PACKS_DIR;
};

const main = async () => {
  const { tuningPass, games, days, seed, gamesPerCell, packsDir, outFile } = parseArgs();
  if (tuningPass) {
    const dir = await resolvePacksDir(packsDir);
    const catalog = loadStoryCatalog(dir);
    const report = runTuningPass(catalog.stories, { gamesPerCell, seedPrefix: "c5-06" });
    const text = `${formatTuningReport(report)}\n`;
    if (outFile) {
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, text, "utf8");
    }
    process.stdout.write(text);
    if (report.anyHung) process.exitCode = 1;
    return;
  }
  const results = runBatch(games, days, seed);
  const sampleCount = games <= 3 ? games : 1;
  process.stdout.write(`${formatSimReport(results, sampleCount)}\n`);
};

await main();
