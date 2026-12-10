import type { RuntimePack } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { stageLibraryFor } from "./StageLayer.tsx";

/* #956: the Story board's StagePlayer library from a compiled pack. */

const manifest = {
  assets: {
    "bd.north": { type: "atomic", kind: "image", file: "media/test/assets/bd north.webp" },
    "line.caption": { type: "atomic", kind: "caption", text: "The roads are closed." },
  },
  characters: { narrator: { name: "The Narrator", presentation: { default: {} } } },
} as unknown as RuntimePack;

describe("stageLibraryFor (#956)", () => {
  it("resolves media on the host's pack route, each path part encoded", () => {
    const library = stageLibraryFor("test", manifest, "http://host:4788");
    expect(library.resolveUrl?.("media/test/assets/bd north.webp")).toBe(
      "http://host:4788/packs/test/media/media/test/assets/bd%20north.webp",
    );
    expect(library.characters).toBe(manifest.characters);
  });

  it("carries no caption text: the board draws narration captions itself", () => {
    const library = stageLibraryFor("test", manifest, "");
    expect(library.assets["line.caption"]).toMatchObject({ type: "atomic", kind: "caption" });
    expect((library.assets["line.caption"] as { text?: string }).text).toBeUndefined();
    expect(library.assets["bd.north"]).toEqual(manifest.assets["bd.north"]);
  });
});
