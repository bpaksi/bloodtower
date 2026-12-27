#!/usr/bin/env node
// `pnpm beat <show|add|effect|tower|ending|check|shots> …` (#1315): work on one beat of a pack without ArtDesign open.
// All but `shots` are pack-core's. `shots` plays the beat in a local browser and is loaded
// only when it is asked for, since the others need no browser.
import { BEAT_USAGE, runBeat } from "../packages/pack-core/src/studio/index.ts";

const [command, ...rest] = process.argv.slice(2).filter((arg) => arg !== "--");
const io = {
  // pnpm runs root scripts in the repo root; INIT_CWD is where the person typed the command.
  cwd: process.env.INIT_CWD ?? process.cwd(),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};
if (command === "help" || command === "--help" || command === "-h") {
  io.out(BEAT_USAGE);
} else if (command === "shots") {
  const { runShots } = await import("./beat-shots.mjs");
  process.exitCode = await runShots(rest, io);
} else {
  process.exitCode = await runBeat(command === undefined ? [] : [command, ...rest], io);
}
