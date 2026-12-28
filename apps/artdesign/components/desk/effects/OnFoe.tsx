"use client";

// Two handles over the live TV for a foe (#1435): one at its feet, one at its head for its height. The
// TV under them goes on showing the real picture, foe, shadow and light.
import type { FoeSlot } from "@dark-tower/pack-core";
import { type CSSProperties, useRef, useState } from "react";
import type { FoeChange } from "../../../lib/timeline-edit.ts";
import { newHold } from "../fields.tsx";

const percent = (value: number) => `${Math.round(value * 100)}%`;
const within = (value: number, low: number, high: number) =>
  Math.round(Math.max(low, Math.min(high, value)) * 1000) / 1000;
/** The head's handle stays in sight for a foe that is taller than the picture. */
const EDGE = 0.03;

type Grab = { pointer: number; x: number; y: number; from: FoeSlot; tag: string };

export function OnFoe(props: {
  /** The painting, for its shape. */
  url: string | undefined;
  slot: FoeSlot;
  /** A whole drag has one tag, and so have keys pressed close together. */
  onChange: (change: FoeChange, tag: string) => void;
}) {
  const { slot } = props;
  const { anchor, scale } = slot;
  const room = useRef<HTMLDivElement>(null);
  const grab = useRef<Grab | null>(null);
  const [ratio, setRatio] = useState(16 / 9);
  const moved = (from: FoeSlot, x: number, y: number, size: boolean): FoeChange =>
    size
      ? { scale: within(from.scale - y, 0.05, 3) }
      : { anchor: { x: within(from.anchor.x + x, 0, 1), y: within(from.anchor.y + y, 0, 1) } };
  const letGo = (event: React.PointerEvent) => {
    if (grab.current?.pointer === event.pointerId) grab.current = null;
  };
  const hold = (size: boolean) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      // A second finger waits until the first one has let go.
      if (event.button !== 0 || grab.current) return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      grab.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        from: slot,
        tag: `${newHold()} foe`,
      };
    },
    onPointerMove: (event: React.PointerEvent) => {
      const box = room.current?.getBoundingClientRect();
      const own = grab.current;
      if (!box || own?.pointer !== event.pointerId || box.width === 0 || box.height === 0) return;
      const x = (event.clientX - own.x) / box.width;
      const y = (event.clientY - own.y) / box.height;
      props.onChange(moved(own.from, x, y, size), own.tag);
    },
    onPointerUp: letGo,
    onPointerCancel: letGo,
    // A drag can lose the pointer without a word of it going up.
    onLostPointerCapture: letGo,
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 0.05 : 0.01;
      const by = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[event.key];
      if (!by) return;
      event.preventDefault();
      const [x = 0, y = 0] = by;
      if (size && y === 0) return;
      props.onChange(moved(slot, x, y, size), size ? "foe height" : "foe place");
    },
  });
  const head = Math.max(EDGE, anchor.y - scale);
  return (
    <div className="foe-room">
      {/* biome-ignore lint/performance/noImgElement: only read for its shape */}
      <img
        src={props.url}
        alt=""
        hidden
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
          if (naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
        }}
      />
      <div
        ref={room}
        className="stage-face"
        data-fit="cover"
        style={{ "--ratio": ratio } as CSSProperties}
      >
        <i
          className="foe-line"
          style={{
            left: `${anchor.x * 100}%`,
            top: `${head * 100}%`,
            height: `${Math.max(0, anchor.y - head) * 100}%`,
          }}
        />
        <button
          type="button"
          className="place-corner foe-head"
          aria-label={`The foe's height, ${percent(scale)} of the picture. Drag it, or use the up and down arrow keys.`}
          style={{ left: `${anchor.x * 100}%`, top: `${head * 100}%` }}
          {...hold(true)}
        />
        <button
          type="button"
          className="place-corner foe-foot"
          aria-label={`The foe's feet, ${percent(anchor.x)} from the left and ${percent(anchor.y)} from the top. Drag it, or use the arrow keys.`}
          style={{ left: `${anchor.x * 100}%`, top: `${anchor.y * 100}%` }}
          {...hold(false)}
        />
      </div>
    </div>
  );
}
