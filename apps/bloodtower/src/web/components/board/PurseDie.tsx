type Point = readonly [number, number];

/* A four-sided die standing on its base, seen a little from the right: two of its faces show. */
const APEX: Point = [100, 6];
const LEFT: Point = [8, 158];
const FRONT: Point = [128, 178];
const RIGHT: Point = [192, 132];

const points = (...corners: Point[]): string => corners.map((corner) => corner.join(",")).join(" ");

/** Where a corner's number sits on a face: a little way in from that corner, upright toward it. */
const mark = (corner: Point, face: readonly Point[], reach = 0.54) => {
  const x = face.reduce((sum, point) => sum + point[0], 0) / face.length;
  const y = face.reduce((sum, point) => sum + point[1], 0) / face.length;
  const at: Point = [x + (corner[0] - x) * reach, y + (corner[1] - y) * reach];
  const turn = (Math.atan2(corner[0] - x, y - corner[1]) * 180) / Math.PI;
  return { x: at[0], y: at[1], transform: `rotate(${turn.toFixed(1)} ${at[0]} ${at[1]})` };
};

/**
 * The purse's die: a pyramid of bone with four corners, one number to each, read at the top as a
 * table's own four-sided die is. Both faces in view carry the top number, so what landed is plain.
 * While it waits it rocks and shows all four numbers; as it rolls it is thrown and tumbles; at rest
 * the drawn number stands at the top.
 */
export function PurseDie({
  sides,
  amount,
  state,
}: {
  sides: readonly number[];
  amount: number | "unavailable" | null;
  state: "waiting" | "rolling" | "result";
}) {
  // An amount no side carries cannot be shown by the die: it stays off the tray and the text speaks.
  if (amount !== null && (amount === "unavailable" || !sides.includes(amount))) return null;
  const top = amount ?? sides[0];
  const [near, right, back] = sides.filter((side) => side !== top);
  const front = [APEX, LEFT, FRONT] as const;
  const side = [APEX, FRONT, RIGHT] as const;
  const numbers = [
    // The top numbers sit lower, where the faces are wide enough to keep the two apart.
    { id: "front-top", value: top, ...mark(APEX, front, 0.26) },
    { id: "front-left", value: near, ...mark(LEFT, front) },
    { id: "front-low", value: right, ...mark(FRONT, front) },
    { id: "side-top", value: top, ...mark(APEX, side, 0.26) },
    { id: "side-low", value: right, ...mark(FRONT, side) },
    { id: "side-right", value: back, ...mark(RIGHT, side) },
  ];
  return (
    <div className="bt-die-throw" data-die={state} aria-hidden="true">
      <div className="bt-die-shadow" />
      <div className="bt-die-lift">
        <svg className="bt-die" viewBox="0 0 200 184" aria-hidden="true">
          <polygon className="bt-die-face" points={points(...front)} />
          <polygon className="bt-die-face bt-die-face--dim" points={points(...side)} />
          {numbers.map(({ id, value, x, y, transform }) => (
            <text
              key={id}
              x={x}
              y={y}
              transform={transform}
              data-die-top={id.endsWith("top") ? "" : undefined}
              className={id.endsWith("top") ? "bt-die-top" : "bt-die-low"}
            >
              {value}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}
