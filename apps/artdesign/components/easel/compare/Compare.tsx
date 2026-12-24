"use client";

// Two takes in the same frame (#1246): slide between them, or lay them side by side. Each is shown
// whole and never stretched, and a pair of different shapes is said to be one.
import { type CSSProperties, useState } from "react";
import { MarkTake } from "../../takes/MarkTake.tsx";
import { TakePicture } from "../../takes/TakePicture.tsx";
import type { Take } from "../../takes/takes.ts";
import type { EaselView } from "../view.ts";
import "./compare.css";

type Size = { width: number; height: number };

/** The take to hold the chosen one against: the one in use, else its neighbour. */
export function otherOf(takes: readonly Take[], take: Take | undefined): Take | undefined {
  const at = take ? takes.indexOf(take) : -1;
  return takes.find((item) => item.now && item !== take) ?? takes[at - 1] ?? takes[at + 1];
}

const NAMED: readonly [number, string][] = [
  [16 / 9, "16:9"],
  [3 / 2, "3:2"],
  [4 / 3, "4:3"],
  [1, "square"],
  [3 / 4, "3:4"],
  [2 / 3, "2:3"],
  [9 / 16, "9:16"],
];
const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.02;
const shape = ({ width, height }: Size): string =>
  NAMED.find(([ratio]) => near(width / height, ratio))?.[1] ?? `${width} × ${height}`;

/** What to say about two pictures that do not cover the same frame. */
export function shapesNote(a: Size | undefined, b: Size | undefined): string | null {
  if (!a || !b || near(a.width / a.height, b.width / b.height)) return null;
  return `Different shapes: ${shape(a)} and ${shape(b)}. Each is shown whole, so they do not line up edge to edge.`;
}

export const Compare = (view: Pick<EaselView, "takes" | "take" | "marks" | "title" | "words">) => {
  const { takes, take } = view;
  const [against, setAgainst] = useState<string | null>(null);
  const [beside, setBeside] = useState(false);
  const [at, setAt] = useState(50);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const other = takes.find((item) => item.id === against && item !== take) ?? otherOf(takes, take);

  if (!take || !other) {
    return (
      <div className="easel-stage">
        {take ? (
          <TakePicture key={take.url} url={take.url} alt={take.name} />
        ) : (
          <p className="easel-words">{view.words ?? view.title}</p>
        )}
        {take && <p className="compare-say">One take so far. Add another to compare them.</p>}
      </div>
    );
  }
  const picture = (item: Take) => (
    <TakePicture
      key={item.url}
      url={item.url}
      alt={item.name}
      onReady={(img) => {
        const size = { width: img.naturalWidth, height: img.naturalHeight };
        setSizes((now) =>
          now[item.id]?.width === size.width && now[item.id]?.height === size.height
            ? now
            : { ...now, [item.id]: size },
        );
      }}
    />
  );
  const note = shapesNote(sizes[other.id], sizes[take.id]);
  const pickOther = (
    <select
      aria-label="Compare with"
      value={other.id}
      onChange={(event) => setAgainst(event.target.value)}
    >
      {takes
        .filter((item) => item !== take)
        .map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
            {item.now && item.name !== "In use" ? ", in use" : ""}
          </option>
        ))}
    </select>
  );
  return (
    <>
      <div className="easel-stage compare">
        <div
          className={beside ? "compare-beside" : "compare-slide"}
          style={{ "--at": `${at}%` } as CSSProperties}
        >
          <figure>
            {picture(other)}
            <figcaption>{pickOther}</figcaption>
          </figure>
          <figure>
            {picture(take)}
            <figcaption>{take.name}</figcaption>
          </figure>
          {!beside && (
            <>
              <i aria-hidden="true" />
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={at}
                aria-label={`Slide between ${other.name} and ${take.name}`}
                aria-valuetext={`${at}% ${other.name}`}
                onChange={(event) => setAt(Number(event.target.value))}
              />
            </>
          )}
        </div>
      </div>
      <aside className="easel-side" aria-label="Compare">
        <fieldset className="easel-choice">
          <legend>How to compare</legend>
          <button type="button" aria-pressed={!beside} onClick={() => setBeside(false)}>
            Slide
          </button>
          <button type="button" aria-pressed={beside} onClick={() => setBeside(true)}>
            Side by side
          </button>
        </fieldset>
        {note && <p className="easel-note">{note}</p>}
        <MarkTake key={take.id} marks={view.marks} take={take} />
      </aside>
    </>
  );
};
