// `pnpm assets:<command>` from the repo root: `node packages/pack-core/src/studio/main.ts <command> …`.
import { runStudio } from "./cli.ts";

process.exitCode = await runStudio(process.argv.slice(2), {
  env: process.env,
  // pnpm runs root scripts in the repo root; INIT_CWD is where the person typed the command.
  cwd: process.env.INIT_CWD ?? process.cwd(),
  // The root script's own folder (the repo root), which `--legacy-dir` is relative to.
  scriptCwd: process.cwd(),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
