import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASE_PURSE_WHEEL, purseWheelFrom } from "../../engine/rules/purse/index.ts";
import { FIXTURE_SOURCE_DIR } from "./fixture.ts";

const basePack = join(FIXTURE_SOURCE_DIR, "base", "pack.json");

describe("CU/15 EV-09 the engine's wheel is the base pack's setup.purse_wheel", () => {
  it("matches the base pack's tuning, so the placeholder cannot drift from the data", () => {
    const { tuning } = JSON.parse(readFileSync(basePack, "utf8"));
    expect(purseWheelFrom(tuning)).toEqual(BASE_PURSE_WHEEL);
    expect(tuning.setup.purse_wheel.sides).toEqual(BASE_PURSE_WHEEL.sides);
    expect(tuning.setup.purse_wheel.floor).toBe(BASE_PURSE_WHEEL.floor);
  });
});
