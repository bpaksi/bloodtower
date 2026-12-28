// @vitest-environment jsdom
// The controls of a foe layer (#1435), and its handles on the TV.
import { type FoeSlot, foeSlotSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HELD } from "../../../lib/beat-copy.ts";
import { FoePanel, type FoePanelProps } from "./FoePanel.tsx";
import { OnFoe } from "./OnFoe.tsx";

afterEach(cleanup);
const slotOf = (more: Partial<FoeSlot> = {}): FoeSlot => ({ ...foeSlotSchema.parse({}), ...more });
const show = (more: Partial<FoeSlot> = {}, props: Partial<FoePanelProps> = {}) => {
  const apply = vi.fn();
  render(
    <FoePanel
      slot={slotOf(more)}
      pictureName="The hall"
      layers={[]}
      locked={false}
      aiming={false}
      setAim={() => {}}
      foes={[]}
      foe={null}
      setFoe={() => {}}
      rooms={[]}
      room={undefined}
      setRoom={() => {}}
      apply={apply}
      onRemove={() => {}}
      {...props}
    />,
  );
  return apply;
};
const slide = (name: RegExp, value: string) =>
  fireEvent.change(screen.getByRole("slider", { name }), { target: { value } });

it("changes the place, the height, the shadow and the light, each by its own name", () => {
  const apply = show({ tint: { color: "#112233", strength: 0.3, brightness: 1, contrast: 1 } });
  const cases: [RegExp, string, object][] = [
    [/^From the left/, "0.2", { anchor: { x: 0.2, y: 0.88 } }],
    [/^From the top/, "0.7", { anchor: { x: 0.5, y: 0.7 } }],
    [/^Height/, "1.5", { scale: 1.5 }],
    [/^Shadow strength/, "0.1", { shadow: { opacity: 0.1 } }],
    [/^Shadow width/, "0.6", { shadow: { width: 0.6 } }],
    [/^Shadow height/, "0.2", { shadow: { height: 0.2 } }],
    [/^Shadow softness/, "0.9", { shadow: { blur: 0.9 } }],
    [/^Shadow below its feet/, "-0.1", { shadow: { offsetY: -0.1 } }],
    [/^Colour strength/, "0.8", { tint: { strength: 0.8 } }],
    [/^Brightness/, "0.5", { tint: { brightness: 0.5 } }],
    [/^Contrast/, "1.4", { tint: { contrast: 1.4 } }],
  ];
  for (const [name, value, change] of cases) {
    slide(name, value);
    expect(apply.mock.lastCall?.[0]).toEqual(change);
  }
  fireEvent.change(screen.getByLabelText("Colour of the light"), { target: { value: "#ff0000" } });
  expect(apply.mock.lastCall?.[0]).toEqual({ tint: { color: "#ff0000" } });
  fireEvent.click(screen.getByRole("button", { name: "None" }));
  expect(apply.mock.lastCall?.[0]).toEqual({ tint: undefined });
});

it("shows the usual shadow until it is changed, and can go back to it", () => {
  show();
  expect(screen.getByRole("slider", { name: /^Shadow strength/ })).toHaveProperty("value", "0.55");
  expect(screen.queryByRole("button", { name: "The usual one" })).toBeNull();
  expect(screen.queryByRole("slider", { name: /^Brightness/ })).toBeNull();
  cleanup();
  const apply = show({ shadow: { opacity: 0, width: 0.3, height: 0.1, blur: 0, offsetY: 0 } });
  expect(screen.getByText("It has none.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "The usual one" }));
  expect(apply).toHaveBeenCalledWith({ shadow: undefined });
});

it("stands in front of an image of a stack, and mends a number the picture has not", () => {
  const layers = ["back", "ground", "near"].map((name) => ({ file: name, name, travel: 0 }));
  const apply = show({}, { layers });
  fireEvent.change(screen.getByLabelText("In front of"), { target: { value: "0" } });
  expect(apply).toHaveBeenLastCalledWith({ over: 0 });
  cleanup();
  const mend = show({ over: 2 });
  fireEvent.click(screen.getByRole("button", { name: "Put it in front of the whole picture" }));
  expect(mend).toHaveBeenCalledWith({ over: undefined });
});

it("moves the feet and the height by mouse and by keyboard, one tag for a drag", () => {
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 1000, 500),
  );
  const onChange = vi.fn();
  render(<OnFoe url="/a.webp" slot={slotOf()} onChange={onChange} />);
  const feet = screen.getByRole("button", { name: /^The foe's feet/ });
  const head = screen.getByRole("button", { name: /^The foe's height/ });
  fireEvent.pointerDown(feet, { button: 0, clientX: 500, clientY: 440 });
  fireEvent.pointerMove(feet, { clientX: 600, clientY: 390 });
  fireEvent.pointerMove(feet, { clientX: 9000, clientY: 390 });
  fireEvent.pointerUp(feet);
  fireEvent.pointerMove(feet, { clientX: 0, clientY: 0 });
  expect(onChange.mock.calls.map(([change]) => change)).toEqual([
    { anchor: { x: 0.6, y: 0.78 } },
    { anchor: { x: 1, y: 0.78 } },
  ]);
  const [first, second] = onChange.mock.calls.map(([, tag]) => tag as string);
  expect(first?.startsWith(HELD)).toBe(true);
  expect(second).toBe(first);
  // A second finger changes nothing of a drag that is going on.
  onChange.mockClear();
  fireEvent.pointerDown(feet, { pointerId: 1, button: 0, clientX: 500, clientY: 440 });
  fireEvent.pointerDown(head, { pointerId: 2, button: 0, clientX: 500, clientY: 65 });
  fireEvent.pointerMove(head, { pointerId: 2, clientX: 500, clientY: 0 });
  fireEvent.pointerUp(head, { pointerId: 2 });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.pointerMove(feet, { pointerId: 1, clientX: 600, clientY: 440 });
  expect(onChange.mock.lastCall?.[0]).toEqual({ anchor: { x: 0.6, y: 0.88 } });
  // A drag that loses the pointer is over, and the next one can begin.
  fireEvent.lostPointerCapture(feet, { pointerId: 1 });
  onChange.mockClear();
  fireEvent.pointerMove(feet, { pointerId: 1, clientX: 700, clientY: 440 });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.pointerDown(feet, { pointerId: 3, button: 0, clientX: 500, clientY: 440 });
  fireEvent.pointerMove(feet, { pointerId: 3, clientX: 400, clientY: 440 });
  expect(onChange.mock.lastCall?.[0]).toEqual({ anchor: { x: 0.4, y: 0.88 } });
  fireEvent.pointerUp(feet, { pointerId: 3 });
  fireEvent.keyDown(head, { key: "ArrowUp", shiftKey: true });
  expect(onChange).toHaveBeenLastCalledWith({ scale: 0.8 }, "foe height");
  fireEvent.keyDown(feet, { key: "ArrowLeft" });
  expect(onChange).toHaveBeenLastCalledWith({ anchor: { x: 0.49, y: 0.88 } }, "foe place");
  onChange.mockClear();
  fireEvent.keyDown(head, { key: "ArrowLeft" });
  expect(onChange).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});
