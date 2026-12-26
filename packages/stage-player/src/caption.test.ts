import { describe, expect, it } from "vitest";
import { captionText, faceCaption } from "./caption.ts";

describe("captionText", () => {
  it.each([
    ["Light them if you can. [pause 0.5] The key is.", "Light them if you can. The key is."],
    ["[pause 1] First.", "First."],
    ["Last. [pause 2]", "Last."],
    ["Hi [pause 1][pause 0.5] there.", "Hi there."],
    ["  No tags here. ", "No tags here."],
    ["Keep [lamp] brackets.", "Keep [lamp] brackets."],
    ["[pause 1]", ""],
  ])("cleans %j", (text, clean) => {
    expect(captionText(text)).toBe(clean);
    expect(faceCaption(text)).toBe(clean);
  });

  it.each([
    ["not closed", "Wait. [pause 1", "Wait."],
    ["in upper case", "Wait. [PAUSE 1] Go.", "Wait. Go."],
    ["without a number", "Wait. [pause] Go.", "Wait. Go."],
    ["another word", "The [paused] film.", "The film."],
    ["below zero", "Wait. [pause -1] Go.", "Wait. Go."],
  ])("throws on a marker that is %s, and a face shows none of it", (_, text, shown) => {
    expect(() => captionText(text)).toThrow("Invalid pause marker");
    expect(faceCaption(text)).toBe(shown);
  });

  it("leaves stage directions to the caller", () => {
    expect(faceCaption("Stay. (whisper) Go.")).toBe("Stay. (whisper) Go.");
  });
});
