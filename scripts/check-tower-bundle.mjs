// After ArtDesign's `next build` (#1339): can the built server find the Bluetooth library? The Tower
// library hides a failed load, so a bundling mistake would show only at the first Connect. Nothing is
// loaded here, because loading the Bluetooth library can open Bluetooth.
//
//   node scripts/check-tower-bundle.mjs [apps/artdesign/.next]
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOWER = "ultimatedarktower";
const NOBLE = "@stoprocent/noble";
/** Words only the Tower library has. In a built file they mean that it was bundled. */
const BUNDLED = "@stoprocent/noble not found. Install with";

const jsIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => join(entry.parentPath, entry.name));

/** The folder of the package a resolved file is in. */
const packageOf = (file, name) => {
  for (let at = dirname(file); dirname(at) !== at; at = dirname(at)) {
    const manifest = join(at, "package.json");
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name === name) return at;
  }
  return undefined;
};

/** One line for each thing that would stop a Connect. */
export function towerBundleProblems(
  next,
  system = { platform: process.platform, arch: process.arch },
) {
  const chunks = join(next, "server", "chunks");
  if (!existsSync(chunks)) return [`There is no build in ${next}.`];
  const problems = [];
  const files = jsIn(join(next, "server")).map((file) => ({
    file,
    text: readFileSync(file, "utf8"),
  }));
  for (const { file, text } of files)
    if (text.includes(BUNDLED)) problems.push(`${file} has ${TOWER} bundled into it.`);
  const found = {};
  for (const name of [TOWER, NOBLE]) {
    // Turbopack links a package under its name and a hash, in .next/node_modules.
    const asked = new RegExp(`["'\`](${name}(?:-[0-9a-f]{8,})?)["'\`]`);
    const by = files.flatMap(({ file, text }) => {
      const id = asked.exec(text)?.[1];
      return id ? [{ file, id }] : [];
    });
    if (by.length === 0) {
      problems.push(`No built file asks for ${name}, so it is not left outside the bundle.`);
      continue;
    }
    for (const { file, id } of by) {
      try {
        found[name] = packageOf(realpathSync(createRequire(file).resolve(id)), name);
      } catch (error) {
        problems.push(`${file} cannot find ${id} (${error.code}).`);
      }
    }
  }
  const noble = found[NOBLE];
  if (found[TOWER]) {
    try {
      const own = createRequire(join(found[TOWER], "package.json")).resolve(NOBLE);
      if (noble && packageOf(realpathSync(own), NOBLE) !== noble)
        problems.push(`${TOWER} uses another copy of ${NOBLE} than the server.`);
    } catch (error) {
      problems.push(`${TOWER} cannot find ${NOBLE} (${error.code}).`);
    }
  }
  if (noble) {
    const builds = join(noble, "prebuilds");
    const fits = (dir) => {
      const [platform, archs = ""] = dir.split("-");
      return (
        platform === system.platform &&
        archs.split("+").includes(system.arch) &&
        readdirSync(join(builds, dir)).some((file) => file.endsWith(".node"))
      );
    };
    if (!existsSync(builds) || !readdirSync(builds).some(fits))
      problems.push(`${NOBLE} has no native file for ${system.platform} ${system.arch}.`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const next = resolve(process.argv[2] ?? "apps/artdesign/.next");
  const problems = towerBundleProblems(next);
  for (const problem of problems) console.error(`tower bundle: ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log("tower bundle: the built server finds the Tower library and the Bluetooth library.");
}
