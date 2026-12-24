import type { RuntimePack } from "@dark-tower/pack-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpeningMoment } from "./OpeningMoment.tsx";
import { openingTake } from "./OpeningVoice.tsx";

/** #1196: which take the TV speaks over an opening caption. */

const SOLO = "Your hero stands at the citadel gate.";
const PARTY = "Your heroes stand at their citadel gates.";
const voiced = (id: string, text: string) => ({
  [id]: { type: "atomic", kind: "voice", file: `assets/${id}.m4a` },
  [`${id}.caption`]: { type: "atomic", kind: "caption", text },
});
const assets = {
  ...voiced("grey-stair.04-solo~vo-01", SOLO),
  ...voiced("grey-stair.04-party~vo-01", PARTY),
  "grey-stair.02": { type: "atomic", kind: "caption", text: "No take." },
} as unknown as RuntimePack["assets"];

describe("the Keeper's opening takes (#1196)", () => {
  it("picks the one-hero or the party take by the line on the TV", () => {
    expect(openingTake(assets, "grey-stair.04", SOLO)).toBe("grey-stair.04-solo~vo-01");
    expect(openingTake(assets, "grey-stair.04", PARTY)).toBe("grey-stair.04-party~vo-01");
  });

  it("stays silent for a reworded line, another moment and a line with no take", () => {
    expect(openingTake(assets, "grey-stair.04", `${SOLO} Go.`)).toBeNull();
    expect(openingTake(assets, "grey-stair.01", SOLO)).toBeNull();
    expect(openingTake(assets, "grey-stair.02", "No take.")).toBeNull();
    expect(openingTake({}, "grey-stair.04", SOLO)).toBeNull();
  });
});

describe("the opening's last picture (#1183)", () => {
  const last = (together: boolean, momentId = "grey-stair.04") =>
    renderToStaticMarkup(createElement(OpeningMoment, { momentId, village: true, together }));

  it("is the village when the heroes start there together, and the citadel when they do not", () => {
    expect(last(true)).toContain("/asset/place.village");
    expect(last(true)).toContain("Egan’s End");
    expect(last(false)).toContain("/asset/place.citadel");
  });

  it("changes no other line's picture", () => {
    for (const line of ["grey-stair.01", "grey-stair.02"]) {
      expect(last(true, line)).toBe(last(false, line));
    }
  });
});
