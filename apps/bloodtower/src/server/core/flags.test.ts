import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHostLogger, type LogEntry } from "../log/hostLog.ts";
import { createFlagStore, FLAGS_FILE, type Flag } from "./flags.ts";
import { createTableSettings, TABLE_FILE } from "./tableSettings.ts";

let dir: string;
let lines: LogEntry[];
let log: ReturnType<typeof createHostLogger>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bt-flags-"));
  log = createHostLogger({ dataDir: dir, mirror: false });
  lines = [];
  log.subscribe((entry) => lines.push(entry));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const flag = (id: string, text: string | null = null, at = "2026-12-25T20:00:00.000Z"): Flag => ({
  v: 1,
  id,
  at,
  story: { id: "ruined-keep", version: "1.0.0" },
  beat: { name: "travel.enter", ref: "beat.camp", ms: 4_200, elapsedMs: 4_200, ended: false },
  screen: "play#map",
  text,
});
const kept = () =>
  readFileSync(join(dir, FLAGS_FILE), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Flag);

describe("flags (#1344)", () => {
  it("keeps one with no text, and adds the text later without moving its moment", () => {
    createFlagStore(dir, log).save(flag("one-one-one"));
    createFlagStore(dir, log).save(flag("two-two-two"));
    // Another start of the host: the flags are still there.
    createFlagStore(dir, log).save(
      flag("one-one-one", "the fire jumps", "2026-12-25T20:01:00.000Z"),
    );
    expect(kept()).toEqual([flag("one-one-one", "the fire jumps"), flag("two-two-two")]);
  });

  it("leaves half a line from a crash as it is, says so once, and starts a new one", () => {
    writeFileSync(join(dir, FLAGS_FILE), '{"v":1,"id":"half');
    const store = createFlagStore(dir, log);
    store.save(flag("one-one-one"));
    store.save(flag("one-one-one", "words"));
    const text = readFileSync(join(dir, FLAGS_FILE), "utf8").split("\n");
    expect(text[0]).toBe('{"v":1,"id":"half');
    expect(JSON.parse(text[1] ?? "")).toEqual(flag("one-one-one", "words"));
    expect(lines.filter((line) => line.code === "flag-line")).toHaveLength(1);
  });

  it("throws when it cannot be written, so the page hears of it", () => {
    mkdirSync(join(dir, FLAGS_FILE));
    expect(() => createFlagStore(dir, log).save(flag("one-one-one"))).toThrow();
  });
});

describe("the TV delay (#1325)", () => {
  it("starts at 0 with nothing to report, and lasts to the next night", () => {
    const first = createTableSettings(dir, log);
    expect(first.tvDelayMs()).toBe(0);
    expect(first.setTvDelayMs(300)).toBe(true);
    expect(first.tvDelayMs()).toBe(300);
    expect(createTableSettings(dir, log).tvDelayMs()).toBe(300);
    expect(lines).toEqual([]);
  });

  it.each(["{", "null", '{"tvDelayMs":9000}'])("counts %s as none, and says so", (text) => {
    appendFileSync(join(dir, TABLE_FILE), text);
    expect(createTableSettings(dir, log).tvDelayMs()).toBe(0);
    expect(lines.map((line) => line.code)).toEqual(["table-settings"]);
  });

  it("counts for tonight when it cannot be saved, and says that it was not", () => {
    const settings = createTableSettings(dir, log);
    mkdirSync(join(dir, `${TABLE_FILE}.tmp`));
    expect(settings.setTvDelayMs(200)).toBe(false);
    expect(settings.tvDelayMs()).toBe(200);
    expect(lines.map((line) => line.code)).toEqual(["table-settings"]);
  });
});
