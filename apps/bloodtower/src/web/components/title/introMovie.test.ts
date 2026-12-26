import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { INTRO_CAPTIONS_URL, INTRO_MOVIE_URL } from "./introMovie.ts";

const PUBLIC_ROOT = resolve(import.meta.dirname, "../../../../public");

describe("landing intro movie", () => {
  it("points to static assets under /landing/ that exist on disk", () => {
    expect(INTRO_MOVIE_URL).toBe("/landing/intro.mp4");
    expect(INTRO_CAPTIONS_URL).toBe("/landing/intro.vtt");
    expect(existsSync(resolve(PUBLIC_ROOT, INTRO_MOVIE_URL.slice(1)))).toBe(true);
    expect(existsSync(resolve(PUBLIC_ROOT, INTRO_CAPTIONS_URL.slice(1)))).toBe(true);
  });
});
