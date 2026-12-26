import { describe, expect, it } from "vitest";
import { moodFile, SIGNATURE } from "./tracks.ts";

describe("signature audio routes (#1363)", () => {
  it("loads signature bed, soft motif, and sting from the base pack", () => {
    expect(SIGNATURE.bed).toEqual({
      url: "/packs/base/audio/signature-bed.m4a",
      frames: 5_472_000,
    });
    expect(SIGNATURE.soft).toEqual({ url: "/packs/base/audio/motif-soft.m4a" });
    expect(SIGNATURE.sting).toEqual({ url: "/packs/base/audio/motif-sting.m4a" });
  });

  it("keeps story pack moods under /packs/<id>/audio/", () => {
    expect(moodFile("test", "startup")?.url).toBe("/packs/test/audio/startup-ambient.m4a");
    expect(moodFile(null, "startup")).toBeUndefined();
  });
});
