// Where Artdesign finds source packs and where it compiles them. Server-only.
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export type Config = {
  /**
   * Holds the source packs, one `bloodtower-pack-*` folder each. `ARTDESIGN_PACKS_ROOT`, else
   * `$BLOODTOWER_HOME/packs-src`.
   */
  packsRoot: string;
  /** Compiled runtime packs go to `<packsDir>/<pack id>/`. `PACKS_DIR`, else `$BLOODTOWER_HOME/packs`. */
  packsDir: string;
  /** The base pack folder, when it lives outside `packsRoot`. `ARTDESIGN_BASE_DIR`. */
  baseDir?: string | undefined;
  /** The pack opened when the URL names none. `ARTDESIGN_PACK`. */
  defaultPack: string;
  /**
   * Compile the open pack into `packsDir` after every save. `ARTDESIGN_AUTO_COMPILE` (on unless
   * `0`, `false` or `off`). Unset in a hand-made config means off.
   */
  autoCompile?: boolean | undefined;
  /** The program `render` runs per asset (`PACK_STUDIO_RENDERER`). */
  renderer?: string | undefined;
  /** The optional local OpenAI-compatible AI helper. */
  ai?: AiConfig | undefined;
};

export type AiConfig = {
  /** Base URL ending in `/v1`: `ARTDESIGN_AI_URL`, else `${GAMEFOUNDRY_URL}/v1`, else `http://127.0.0.1:8000/v1`. */
  url: string;
  /** The model to ask; the server's first model when unset. `ARTDESIGN_AI_MODEL`. */
  model?: string | undefined;
  /** How long the health check waits, in ms. */
  healthTimeoutMs: number;
  /** How long one answer may take, in ms. `ARTDESIGN_AI_TIMEOUT_MS`. */
  timeoutMs: number;
};

/** Where the Gamefoundry container listens by default; its model host answers at `/v1`. */
export const AI_DEFAULT_URL = "http://127.0.0.1:8000/v1";

const trimSlashes = (value: string): string => value.replace(/\/+$/, "");

/** `ARTDESIGN_AI_URL`, else `${GAMEFOUNDRY_URL}/v1`, else the local Gamefoundry default. */
function aiUrl(explicit: string | undefined, gamefoundry: string | undefined): string {
  if (explicit !== undefined) return trimSlashes(explicit);
  if (gamefoundry !== undefined) return `${trimSlashes(gamefoundry)}/v1`;
  return AI_DEFAULT_URL;
}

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
  // BLOODTOWER_HOME (#994) is the one root of every local folder; unset, the defaults stay as they were.
  const btHome = set("BLOODTOWER_HOME");
  const root =
    btHome === undefined || btHome.trim() === ""
      ? undefined
      : resolve(/*turbopackIgnore: true*/ dir(btHome));
  const packsRoot =
    set("ARTDESIGN_PACKS_ROOT") ??
    (root === undefined ? undefined : join(/*turbopackIgnore: true*/ root, "packs-src"));
  const packsDir =
    set("PACKS_DIR") ??
    (root === undefined ? undefined : join(/*turbopackIgnore: true*/ root, "packs"));
  const baseDir = set("ARTDESIGN_BASE_DIR");
  const auto = set("ARTDESIGN_AUTO_COMPILE")?.toLowerCase();
  const renderer = set("PACK_STUDIO_RENDERER");
  const model = set("ARTDESIGN_AI_MODEL");
  const timeout = Number(set("ARTDESIGN_AI_TIMEOUT_MS"));
  return {
    packsRoot: dir(packsRoot ?? "~/Development/Personal/BloodTower-Packs"),
    packsDir: dir(packsDir ?? "~/BloodTower/packs"),
    ...(baseDir === undefined ? {} : { baseDir: dir(baseDir) }),
    defaultPack: set("ARTDESIGN_PACK") ?? "base",
    autoCompile: auto === undefined || !["0", "false", "off", "no"].includes(auto),
    ...(renderer === undefined ? {} : { renderer }),
    ai: {
      url: aiUrl(set("ARTDESIGN_AI_URL"), set("GAMEFOUNDRY_URL")),
      ...(model === undefined ? {} : { model }),
      healthTimeoutMs: 1500,
      timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 60_000,
    },
  };
}
