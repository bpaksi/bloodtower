"use client";

// The line between two panels: drag it, or focus it and use the arrow keys.
import { useRef } from "react";
import { LIMITS, type Panel } from "../../lib/desk-sizes.ts";

const STEP = 20;
/** Which way a panel grows: the right one and the timeline grow towards the start. */
const GROWS = { left: 1, right: -1, timeline: -1 } as const;

export function Grip(props: {
  panel: Panel;
  label: string;
  value: number;
  /** The desk is drawn smaller on a narrow window, so a drag covers more of it. */
  zoom: number;
  onSize: (value: number) => void;
}) {
  const { panel, value, zoom, onSize } = props;
  const from = useRef<{ at: number; value: number } | null>(null);
  const flat = panel === "timeline";
  const at = (event: React.PointerEvent) => (flat ? event.clientY : event.clientX);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> takes no focus and has no value.
    <div
      className={`grip ${flat ? "flat" : ""}`}
      role="separator"
      tabIndex={0}
      aria-label={props.label}
      aria-orientation={flat ? "horizontal" : "vertical"}
      aria-valuenow={value}
      aria-valuemin={LIMITS[panel][0]}
      aria-valuemax={LIMITS[panel][1]}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        from.current = { at: at(event), value };
      }}
      onPointerMove={(event) => {
        if (from.current)
          onSize(from.current.value + ((at(event) - from.current.at) * GROWS[panel]) / zoom);
      }}
      onPointerUp={() => {
        from.current = null;
      }}
      onPointerCancel={() => {
        from.current = null;
      }}
      onKeyDown={(event) => {
        const [less, more] = flat ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        const way = event.key === more ? 1 : event.key === less ? -1 : 0;
        if (way === 0) return;
        event.preventDefault();
        onSize(value + way * GROWS[panel] * STEP);
      }}
    />
  );
}
