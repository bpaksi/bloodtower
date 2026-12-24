// How wide the author keeps the desk's panels. Kept in this browser, never in the pack. Pure.

export type Sizes = {
  left: number;
  right: number;
  /** Null until the author drags it: the timeline is then as tall as its rows. */
  timeline: number | null;
};
export type Panel = keyof Sizes;

export const LIMITS: Record<Panel, readonly [number, number]> = {
  left: [230, 520],
  right: [290, 620],
  timeline: [150, 460],
};
export const FIRST_SIZES: Sizes = { left: 290, right: 370, timeline: null };
export const SIZES_KEY = "artdesign.desk";
/** The bar, the ruler, a row, and the Add layer button under them. */
export const ROW_PX = 34;
const FRAME_PX = 54 + 28 + 52;

export const within = (panel: Panel, value: number): number =>
  Math.round(Math.max(LIMITS[panel][0], Math.min(LIMITS[panel][1], value)));

export const timelineHeight = (sizes: Sizes, rows: number): number =>
  sizes.timeline ?? Math.max(190, Math.min(400, FRAME_PX + rows * ROW_PX));

/** What was kept, with anything unusable left at its first size. */
export function readSizes(text: string | null): Sizes {
  let kept: Partial<Record<Panel, unknown>> = {};
  try {
    kept = (text === null ? null : JSON.parse(text)) ?? {};
  } catch (error) {
    console.error(`[GF_INTERNAL] desk panel sizes: ${String(error)}`);
  }
  const of = (panel: Panel) => {
    const value = kept[panel];
    return typeof value === "number" && Number.isFinite(value)
      ? within(panel, value)
      : FIRST_SIZES[panel];
  };
  return { left: of("left") ?? 290, right: of("right") ?? 370, timeline: of("timeline") };
}
