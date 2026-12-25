"use client";

// The painting on the desk's TV with an effect's place as a box to drag, or its mask laid over it (#1327).
import type { Place } from "@dark-tower/pack-core";
import { type CSSProperties, useRef, useState } from "react";
import { placeInside } from "../../../lib/timeline-edit.ts";

const percent = (value: number) => `${Math.round(value * 100)}%`;
type Grab = { x: number; y: number; from: Place; size: boolean };

export function OnPicture(props: {
  url: string;
  name: string;
  /** The box to move. */
  place?: Place | undefined;
  /** One step for a whole drag, and one for keys pressed close together. */
  onPlace: (place: Place, how: "drag" | "key") => void;
  /** The mask, white where the effect shows. */
  mask?: string | undefined;
  /** A picture to look at alone. */
  alone?: string | undefined;
}) {
  const { name } = props;
  const room = useRef<HTMLDivElement>(null);
  const grab = useRef<Grab | null>(null);
  const [dragged, setDragged] = useState<Place | null>(null);
  const place = dragged ?? props.place;
  const to = (event: React.PointerEvent): Place | undefined => {
    const box = room.current?.getBoundingClientRect();
    const own = grab.current;
    if (!box || !own) return undefined;
    const x = (event.clientX - own.x) / box.width;
    const y = (event.clientY - own.y) / box.height;
    const { from } = own;
    return own.size
      ? placeInside({
          ...from,
          width: Math.min(from.width + x, 1 - from.x),
          height: Math.min(from.height + y, 1 - from.y),
        })
      : placeInside({ ...from, x: from.x + x, y: from.y + y });
  };
  const hold = (size: boolean) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || !props.place) return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      grab.current = { x: event.clientX, y: event.clientY, from: props.place, size };
    },
    onPointerMove: (event: React.PointerEvent) => {
      const next = to(event);
      if (next) setDragged(next);
    },
    onPointerUp: (event: React.PointerEvent) => {
      const next = to(event);
      grab.current = null;
      setDragged(null);
      if (next) props.onPlace(next, "drag");
    },
    onPointerCancel: () => {
      grab.current = null;
      setDragged(null);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 0.05 : 0.01;
      const by = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[event.key];
      if (!by || !props.place) return;
      event.preventDefault();
      const [x = 0, y = 0] = by;
      const { place: now } = props;
      props.onPlace(
        placeInside(
          size
            ? {
                ...now,
                width: Math.min(now.width + x, 1 - now.x),
                height: Math.min(now.height + y, 1 - now.y),
              }
            : { ...now, x: now.x + x, y: now.y + y },
        ),
        "key",
      );
    },
  });
  return (
    <div className="placing">
      <div className="placing-room" ref={room}>
        {/* biome-ignore lint/performance/noImgElement: the painting at its own resolution */}
        <img src={props.alone ?? props.url} alt={props.alone ? name : ""} draggable={false} />
        {props.mask && (
          <div
            className="mask-over"
            role="img"
            aria-label={`Where ${name} shows`}
            style={{ "--mask": `url("${props.mask}")` } as CSSProperties}
          />
        )}
        {place && !props.mask && !props.alone && (
          <>
            <button
              type="button"
              className="place-box"
              aria-label={`${name}'s place, ${percent(place.x)} from the left and ${percent(place.y)} from the top. Drag it, or use the arrow keys.`}
              style={{
                left: `${place.x * 100}%`,
                top: `${place.y * 100}%`,
                width: `${place.width * 100}%`,
                height: `${place.height * 100}%`,
              }}
              {...hold(false)}
            />
            <button
              type="button"
              className="place-corner"
              aria-label={`${name}'s size, ${percent(place.width)} wide and ${percent(place.height)} high. Drag it, or use the arrow keys.`}
              style={{
                left: `${(place.x + place.width) * 100}%`,
                top: `${(place.y + place.height) * 100}%`,
              }}
              {...hold(true)}
            />
          </>
        )}
      </div>
    </div>
  );
}
