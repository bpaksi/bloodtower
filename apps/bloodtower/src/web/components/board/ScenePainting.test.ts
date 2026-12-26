import type { LogPayload } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setPageLogSocket } from "../../lib/pageLog.ts";
import {
  failPainting,
  isUnpainted,
  MissingPainting,
  paintingSrc,
  ScenePainting,
} from "./ScenePainting.tsx";

let clearSocket: (() => void) | undefined;

afterEach(() => {
  clearSocket?.();
  clearSocket = undefined;
});

describe("ScenePainting (#1361 missing-artwork warning state)", () => {
  it("renders the pack painting image when not failed", () => {
    const html = renderToStaticMarkup(
      createElement(ScenePainting, { file: "painting.forest.webp", code: "travel-painting" }),
    );
    expect(html).toContain('data-scene-painting="painting.forest.webp"');
    expect(html).toContain("<img ");
    expect(html).not.toContain("bt-scene-painting-missing");
  });

  it("returns null from paintingSrc once failed and logs the error once without a stand-in", () => {
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });
    const file = "painting.scene-test-missing.webp";
    expect(paintingSrc([], file)).toBe(`/packs/test/assets/${file}`);
    const failed = failPainting("scene-test-code", [], file);
    expect(paintingSrc(failed, file)).toBeNull();
    expect(failPainting("scene-test-code", failed, file)).toBe(failed);
    expect(logged).toHaveLength(1);
    expect(logged[0]?.code).toBe("scene-test-code");
    expect(logged[0]?.message).toContain("No picture shows.");
  });

  it("renders the MissingPainting warning replacement with the error code", () => {
    const html = renderToStaticMarkup(createElement(MissingPainting, { code: "foe-painting" }));
    expect(html).toContain('class="bt-scene-painting-missing"');
    expect(html).toContain('data-painting-missing="foe-painting"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Missing artwork (foe-painting)");
  });

  it("treats 1..64px widths as unpainted placeholders", () => {
    expect(isUnpainted(0)).toBe(false);
    expect(isUnpainted(32)).toBe(true);
    expect(isUnpainted(64)).toBe(true);
    expect(isUnpainted(65)).toBe(false);
  });
});
