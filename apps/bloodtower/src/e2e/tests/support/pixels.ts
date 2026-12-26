import type { Page } from "@playwright/test";

/** Colours of a picture, 4 bytes a pixel. */
export type Pixels = Uint8Array;

/** Reads a PNG in the test browser, which has a decoder. */
export const pixelsOf = async (page: Page, png: Buffer): Promise<Pixels> => {
  const text = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), {
      width: image.naturalWidth,
      height: image.naturalHeight,
    });
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("No 2d canvas.");
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let out = "";
    for (let at = 0; at < data.length; at += 8192) {
      out += String.fromCharCode(...data.subarray(at, at + 8192));
    }
    return btoa(out);
  }, png.toString("base64"));
  return new Uint8Array(Buffer.from(text, "base64"));
};
