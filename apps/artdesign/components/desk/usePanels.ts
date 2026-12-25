"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { FIRST_SIZES, type Panel, readSizes, SIZES_KEY, within } from "../../lib/desk-sizes.ts";

/** The desk is drawn for this much room, and smaller as a whole in less. */
const LEAST_WIDTH = 1240;

/** The panels' sizes, on this computer only, and how much smaller the whole desk is drawn. */
export function usePanels() {
  const [sizes, setSizes] = useState(FIRST_SIZES);
  useEffect(() => {
    try {
      setSizes(readSizes(localStorage.getItem(SIZES_KEY)));
    } catch (error) {
      console.error("[GF_INTERNAL] desk panel sizes", error);
    }
  }, []);
  const resize = (which: Panel, value: number) => {
    const next = { ...sizes, [which]: within(which, value) };
    setSizes(next);
    try {
      localStorage.setItem(SIZES_KEY, JSON.stringify(next));
    } catch (error) {
      console.error("[GF_INTERNAL] desk panel sizes", error);
    }
  };
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const measure = () => setZoom(Math.min(1, window.innerWidth / LEAST_WIDTH));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return { sizes, resize, zoom };
}
