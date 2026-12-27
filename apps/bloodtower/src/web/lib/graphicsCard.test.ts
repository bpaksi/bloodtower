import { afterEach, describe, expect, it, vi } from "vitest";

describe("whether the browser has a graphics card", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const browser = (gl: unknown, window = {}) => {
    const getContext = vi.fn(() => gl);
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", { createElement: () => ({ getContext }) });
    return getContext;
  };

  const loseContext = vi.fn();
  /** A browser that says who draws, or with `null` keeps it to itself. */
  const drawnBy = (name: string | null) => ({
    getExtension: (id: string) =>
      id === "WEBGL_lose_context"
        ? { loseContext }
        : name === null
          ? null
          : { UNMASKED_RENDERER_WEBGL: 37446 },
    getParameter: () => name,
  });

  it("asks for a fast context once, and gives it back", async () => {
    const getContext = browser(drawnBy("ANGLE (Apple, ANGLE Metal Renderer: Apple M2)"));
    const { hasGraphicsCard } = await import("./graphicsCard.ts");
    expect([hasGraphicsCard(), hasGraphicsCard()]).toEqual([true, true]);
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith("webgl", { failIfMajorPerformanceCaveat: true });
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("says no when the browser would draw it with the processor", async () => {
    browser(null);
    const { hasGraphicsCard } = await import("./graphicsCard.ts");
    expect(hasGraphicsCard()).toBe(false);
  });

  it.each([
    ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", false],
    ["ANGLE (Mesa, llvmpipe (LLVM 17.0.6, 256 bits), OpenGL 4.5)", false],
    ["ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)", false],
    ["ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)", true],
    [null, true],
  ])("goes by the name of what draws: %s", async (name, card) => {
    browser(drawnBy(name));
    const { hasGraphicsCard } = await import("./graphicsCard.ts");
    expect(hasGraphicsCard()).toBe(card);
  });

  it("lets a browser test draw all the same", async () => {
    browser(null, { __btDrawWithoutCard: true });
    const { hasGraphicsCard } = await import("./graphicsCard.ts");
    expect(hasGraphicsCard()).toBe(true);
  });
});
