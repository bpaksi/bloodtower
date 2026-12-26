declare global {
  interface Window {
    /** Browser tests have no graphics card. One that looks at a moving background sets this. */
    __btDrawWithoutCard?: boolean;
  }
}

/** What browsers call drawing with the processor. Chromium calls it fast, so its name tells. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/iu;

const drawsWithCard = (): boolean => {
  const gl = document
    .createElement("canvas")
    .getContext("webgl", { failIfMajorPerformanceCaveat: true });
  if (gl === null) return false;
  const names = gl.getExtension("WEBGL_debug_renderer_info");
  const name = names && gl.getParameter(names.UNMASKED_RENDERER_WEBGL);
  // A browser keeps only so many of these, and the player needs them.
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !SOFTWARE.test(String(name));
};

let known: boolean | undefined;

/**
 * Whether the browser draws with a graphics card. Without one a moving background takes most of the
 * processor for seconds before the player gives it up, and does so on every page. Asked once.
 */
export function hasGraphicsCard(): boolean {
  if (typeof window === "undefined" || window.__btDrawWithoutCard) return true;
  known ??= drawsWithCard();
  return known;
}
