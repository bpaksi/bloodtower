import { describe, expect, it } from "vitest";
import { captionsFor } from "./map.ts";

describe("captionsFor (DEC-576)", () => {
  it("keeps a line within the cap as one caption, pause markup included", () => {
    const text = "A seal breaks. [pause 0.5] The door opens.";
    expect(captionsFor(text)).toEqual([text]);
  });

  it("splits the last choice into the two captions C5/09 shows", () => {
    expect(
      captionsFor(
        "The Warden falls. Beneath the keep lies the shard he swore to guard. Shatter it for good, or swear his oath and guard it in his place.",
      ),
    ).toEqual([
      "The Warden falls. Beneath the keep lies the shard he swore to guard.",
      "Shatter it for good, or swear his oath and guard it in his place.",
    ]);
  });

  it("keeps a closing quote with its sentence", () => {
    const first = `"${"a".repeat(80)}."`;
    const second = `${"b".repeat(80)}.`;
    expect(captionsFor(`${first} ${second}`)).toEqual([first, second]);
  });

  it("leaves one over-long sentence whole, for the lint to report", () => {
    const text = `${"a".repeat(130)}.`;
    expect(captionsFor(text)).toEqual([text]);
  });
});
