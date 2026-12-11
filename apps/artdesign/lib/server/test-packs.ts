// A temporary packs checkout for server tests: `bloodtower-pack-base` and `bloodtower-pack-ruined-keep`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { basePackJson, storyPackJson } from "../fixtures.ts";
import type { Config } from "./config.ts";

export type TestPacks = {
  root: string;
  config: Config;
  baseDir: string;
  storyDir: string;
  write: (path: string, data: string | Buffer) => void;
  cleanup: () => void;
};

/** A PNG header with the given size: enough for the compiler's size reader. */
export const png = (width: number, height: number): Buffer => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
};

export function makeTestPacks(): TestPacks {
  const root = mkdtempSync(join(tmpdir(), "gamefoundry-"));
  const write = (path: string, data: string | Buffer): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  const baseDir = join(root, "src/bloodtower-pack-base");
  const storyDir = join(root, "src/bloodtower-pack-ruined-keep");
  write("src/bloodtower-pack-base/pack.json", JSON.stringify(basePackJson(), null, 2));
  write("src/bloodtower-pack-ruined-keep/pack.json", JSON.stringify(storyPackJson(), null, 2));
  write("src/bloodtower-pack-base/img/sage.png", png(64, 64));
  // Not a pack folder: ignored.
  write("src/notes/readme.txt", "hello");
  return {
    root,
    config: { packsRoot: join(root, "src"), packsDir: join(root, "out"), defaultPack: "base" },
    baseDir,
    storyDir,
    write,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
