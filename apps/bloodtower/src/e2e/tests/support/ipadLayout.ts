import { expect, type Page } from "@playwright/test";

/**
 * #658: with the page scrolled to the top, no heading, text, control or picture box in the iPad body
 * overlaps either upper corner's 160 px art box.
 */
export const expectUpperCornersClear = async (page: Page, shot: string) => {
  const layout = await page.evaluate(() => {
    const body = [...document.querySelectorAll("main.bt-device .bt-scroll")];
    for (const scroller of body) scroller.scrollTop = 0;
    const corners = ["tl", "tr"].map((name) => {
      const el = document.querySelector(`[data-ipad-corner="${name}"]`);
      if (!el) throw new Error(`No ${name} corner.`);
      const r = el.getBoundingClientRect();
      return { name, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    const boxes = body
      .flatMap((scroller) => [...scroller.querySelectorAll("*")])
      .filter((el) => {
        if (el.parentElement?.closest("svg")) return false;
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
        if (!ownText && !el.matches("h1, h2, h3, button, input, select, img, svg, article")) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden";
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          label: `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 32)}"`,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
        };
      });
    return { corners, boxes };
  });
  expect(layout.boxes.length, `${shot}: body boxes`).toBeGreaterThan(0);
  const overlaps = layout.boxes.flatMap((box) =>
    layout.corners
      .filter(
        (c) =>
          box.left < c.right - 0.5 &&
          c.left < box.right - 0.5 &&
          box.top < c.bottom - 0.5 &&
          c.top < box.bottom - 0.5,
      )
      .map((c) => `${box.label} at ${Math.round(box.left)},${Math.round(box.top)} under ${c.name}`),
  );
  expect(overlaps, `${shot}: boxes under an upper corner`).toEqual([]);
};

/**
 * Puts a device error banner at the top of the iPad body, as `DeviceErrorBanner` draws it, so a
 * layout can be read with one up. Remove it with `hideErrorBanner`.
 */
export const showErrorBanner = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector("main.bt-device .bt-scroll");
    if (!body) throw new Error("No iPad body.");
    const banner = document.createElement("div");
    banner.className = "bt-device-banner";
    banner.dataset.probeBanner = "";
    for (const [className, text] of [
      ["bt-kicker", "Something went wrong"],
      ["", "The tower did not answer. Check that it is on, then try again."],
      ["bt-device-banner-code", "tower-command-failed"],
    ] as const) {
      const line = document.createElement("p");
      line.className = className;
      line.textContent = text;
      banner.append(line);
    }
    const title = body.querySelector(":scope > h1");
    if (title) title.after(banner);
    else body.prepend(banner);
  });

export const hideErrorBanner = (page: Page) =>
  page.evaluate(() => {
    document.querySelector("[data-probe-banner]")?.remove();
  });
