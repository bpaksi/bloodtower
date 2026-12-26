// @vitest-environment jsdom
// The panel of one effect (#1327): only what its kind takes, and nothing that its rules refuse.
import type { StackLayer, VisualKind } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HELD } from "../../../lib/beat-copy.ts";
import type { Assets, BeatTimeline, VisualClip } from "../../../lib/beat-timeline.ts";
import { EffectPanel, type EffectPanelProps } from "./EffectPanel.tsx";
import { OnPicture } from "./OnPicture.tsx";

afterEach(cleanup);
const layer = (name: string, more: Partial<StackLayer> = {}): StackLayer => ({
  file: `img/${name}.webp`,
  name,
  travel: 0.1,
  ...more,
});
const assets: Assets = {
  road: { type: "atomic", kind: "image", file: "img/road.webp" },
  "road.mask": { type: "atomic", kind: "image", file: "img/m.png", mask_of: "road" },
  "old.mask": { type: "atomic", kind: "image", file: "img/o.png", mask_of: "elsewhere" },
};
const show = (
  kind: VisualKind,
  more: Partial<VisualClip> = {},
  props: Partial<EffectPanelProps> = {},
) => {
  const clip: VisualClip = {
    id: "it",
    track: "visual",
    kind,
    picture: "p",
    strength: 1,
    speed: 1,
    ...more,
  };
  const timeline: BeatTimeline = {
    type: "timeline",
    durationMs: 9000,
    clips: [{ id: "p", track: "picture", ref: "road", startMs: 0, durationMs: 9000 }, clip],
  };
  const apply = vi.fn();
  const onNewPart = vi.fn();
  render(
    <EffectPanel
      clip={clip}
      timeline={timeline}
      assets={assets}
      locked={false}
      at={4000}
      pictureName="The road"
      layers={[]}
      stateOf={() => "draft"}
      masks={[]}
      aim={null}
      setAim={() => {}}
      drawn
      apply={apply}
      onTime={() => {}}
      onNewPart={onNewPart}
      onTool={() => {}}
      {...props}
    />,
  );
  return { apply, onNewPart };
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

it("shows only what the kind takes", () => {
  show("bats");
  expect(screen.queryByText("Place")).toBeNull();
  expect(screen.queryByText("Mask")).toBeNull();
  expect(screen.queryByLabelText("Colour")).toBeNull();
  expect(screen.getByText("90 s")).toBeTruthy();
  cleanup();
  show("mist");
  expect(screen.getByLabelText("Colour")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add a mask" })).toBeTruthy();
});

it("makes one step of a whole drag, and another of the next", () => {
  const { apply } = show("mist");
  const slider = screen.getByRole("slider", { name: /^Strength/ });
  const drag = (value: string) => {
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value } });
    fireEvent.pointerUp(slider);
  };
  drag("1.5");
  drag("0.5");
  fireEvent.change(slider, { target: { value: "0.6" } });
  expect(apply.mock.calls.map(([change]) => change)).toEqual([
    { strength: 1.5 },
    { strength: 0.5 },
    { strength: 0.6 },
  ]);
  const tags = apply.mock.calls.map(([, tag]) => String(tag));
  expect(tags[0]).toMatch(new RegExp(`^${HELD}\\d+ Strength it$`));
  expect(tags[1]).toMatch(new RegExp(`^${HELD}\\d+ Strength it$`));
  expect(tags[1]).not.toBe(tags[0]);
  expect(tags[2]).toBe("Strength it");
});

it("takes the foot away with the ground, and with the fire's own picture", () => {
  const layers = [layer("sky"), layer("road", { ground: { far: 0.02, horizon: 0.6 } as never })];
  const place = { x: 0.4, y: 0.4, width: 0.2, height: 0.4 };
  const { apply } = show("fire", { art: "road.mask", place, foot: 0.8 }, { layers });
  expect(screen.getByText("Stands at")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "In front of" }), {
    target: { value: "0" },
  });
  expect(apply).toHaveBeenLastCalledWith({ over: 0, foot: undefined }, undefined);
  press("Take it off");
  expect(apply).toHaveBeenLastCalledWith({ art: undefined, foot: undefined });
});

it("crosses once at the playhead, or again and again", () => {
  const { apply } = show("figure", { mask: "road.mask", everyMs: 20_000 });
  expect(screen.queryByRole("button", { name: "Take it off" })).toBeNull();
  press("Once");
  expect(apply).toHaveBeenLastCalledWith({ everyMs: undefined, atMs: 4000 }, undefined);
});

it("asks for a new mask when the picture is not the one it was drawn for", () => {
  const { onNewPart } = show("water", { mask: "old.mask" });
  expect(screen.getByText(/for another painting/)).toBeTruthy();
  press("Start a new one");
  expect(onNewPart).toHaveBeenCalledWith("mask");
});

it("moves and sizes a place by keyboard, inside the painting", () => {
  const onPlace = vi.fn();
  render(
    <OnPicture
      url="/road.webp"
      name="Mist"
      place={{ x: 0.5, y: 0.5, width: 0.5, height: 0.2 }}
      onPlace={onPlace}
    />,
  );
  const box = screen.getByRole("button", { name: /^Mist's place/ });
  fireEvent.keyDown(box, { key: "ArrowRight" });
  expect(onPlace).toHaveBeenLastCalledWith({ x: 0.5, y: 0.5, width: 0.5, height: 0.2 }, "key");
  fireEvent.keyDown(box, { key: "ArrowUp", shiftKey: true });
  expect(onPlace).toHaveBeenLastCalledWith({ x: 0.5, y: 0.45, width: 0.5, height: 0.2 }, "key");
  const corner = screen.getByRole("button", { name: /^Mist's size/ });
  fireEvent.keyDown(corner, { key: "ArrowRight" });
  expect(onPlace).toHaveBeenLastCalledWith({ x: 0.5, y: 0.5, width: 0.5, height: 0.2 }, "key");
  fireEvent.keyDown(corner, { key: "ArrowDown" });
  expect(onPlace).toHaveBeenLastCalledWith({ x: 0.5, y: 0.5, width: 0.5, height: 0.21 }, "key");
});
