// Where Gamefoundry finds source packs and where it compiles them. Server-only.
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export type Config = {
  /** Holds the source packs, one `bloodtower-pack-*` folder each. `GAMEFOUNDRY_PACKS_ROOT`. */
  packsRoot: string;
  /** Compiled runtime packs go to `<packsDir>/<pack id>/`. `PACKS_DIR`. */
  packsDir: string;
  /** The base pack folder, when it lives outside `packsRoot`. `GAMEFOUNDRY_BASE_DIR`. */
  baseDir?: string | undefined;
  /** The pack opened when the URL names none. `GAMEFOUNDRY_PACK`. */
  defaultPack: string;
};

type Options = { env?: Record<string, string | undefined>; home?: string; cwd?: string };

export function loadConfig(options: Options = {}): Config {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const cwd = options.cwd ?? process.cwd();
  const set = (name: string): string | undefined => {
    const value = env[name];
    return value === undefined || value === "" ? undefined : value;
  };
  // The folders are the author's, outside the app: keep Turbopack from tracing them into the build.
  const dir = (value: string): string => {
    if (value === "~") return home;
    if (value.startsWith("~/")) return join(/*turbopackIgnore: true*/ home, value.slice(2));
    return isAbsolute(value) ? value : resolve(/*turbopackIgnore: true*/ cwd, value);
  };
  const packsRoot = set("GAMEFOUNDRY_PACKS_ROOT");
  const packsDir = set("PACKS_DIR");
  const baseDir = set("GAMEFOUNDRY_BASE_DIR");
  return {
    packsRoot: dir(packsRoot ?? "~/Development/Personal/BloodTower-Packs"),
    packsDir: dir(packsDir ?? "~/BloodTower/packs"),
    ...(baseDir === undefined ? {} : { baseDir: dir(baseDir) }),
    defaultPack: set("GAMEFOUNDRY_PACK") ?? "base",
  };
}
