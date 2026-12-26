// @vitest-environment jsdom
// The panel of a Tower clip (#1340): what it says and does with no Tower, and that a light goes back.
import type { TowerPiece as Cue } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TowerTry } from "../../tower/useTowerTry.ts";
import { whyNoTry } from "../../tower/useTowerTry.ts";
import { TowerPiece } from "./TowerPiece.tsx";

afterEach(cleanup);

const lights: Cue = {
  kind: "lights",
  lights: { doorway: [{ position: "north", level: "top", style: "flicker" }] },
};
const tower = (change: Partial<TowerTry> = {}): TowerTry => ({
  why: undefined,
  lit: false,
  busy: false,
  problem: null,
  send: vi.fn(async () => {}),
  rest: vi.fn(),
  volume: 0,
  ...change,
});
const show = (own: TowerTry, change: Partial<Parameters<typeof TowerPiece>[0]> = {}) =>
  render(
    <TowerPiece
      piece={lights}
      name="Doors"
      locked={false}
      tower={own}
      sounds={{ sounds: undefined, problem: null } as never}
      now={undefined}
      onChange={vi.fn()}
      onSound={vi.fn()}
      onLength={vi.fn()}
      onRefuse={vi.fn()}
      approval={undefined}
      {...change}
    />,
  );
const tryIt = () => screen.getByRole<HTMLButtonElement>("button", { name: "Try it on the Tower" });

it("asks nothing without a Tower, and says why", () => {
  const own = tower({ why: "No Tower is connected." });
  show(own);
  expect(tryIt().disabled).toBe(true);
  fireEvent.click(tryIt());
  expect(own.send).not.toHaveBeenCalled();
  expect(screen.getByText(/No Tower is connected\. Connect it at the top/)).toBeTruthy();
});

it("is off while a beat plays, here or in another window, and says so", () => {
  show(tower({ why: "A beat is playing." }));
  expect(tryIt().disabled).toBe(true);
  expect(screen.getByText("A beat is playing.")).toBeTruthy();
  const ready = { step: "ready", playing: null } as never;
  expect(whyNoTry(ready, false, false)).toBeUndefined();
  expect(whyNoTry(ready, false, true)).toBe("A beat is playing.");
  const other = { step: "ready", playing: { window: "b", run: 1, kind: "beat" } } as never;
  expect(whyNoTry(other, false, false)).toBe("A beat is playing.");
  // A light tried in another window does not stop this one.
  const tried = { step: "ready", playing: { window: "b", run: 1, kind: "try" } } as never;
  expect(whyNoTry(tried, false, false)).toBeUndefined();
  expect(whyNoTry(ready, true, false)).toMatch(/does not answer/);
});

it("sends one command for a press, and puts the light back when the clip is left", () => {
  const own = tower({ lit: true });
  const shown = show(own);
  fireEvent.click(tryIt());
  expect(own.send).toHaveBeenCalledTimes(1);
  expect(own.send).toHaveBeenCalledWith(
    "Doors",
    expect.objectContaining({ capabilityId: "lighting.set" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Put the lights back" }));
  expect(own.rest).toHaveBeenCalledTimes(1);
  shown.unmount();
  expect(own.rest).toHaveBeenCalledTimes(2);
});

it("shows what the Tower answered, with its code", () => {
  show(tower({ problem: { code: "GF_TOWER", message: "The Tower is gone." } }));
  expect(screen.getByRole("alert").textContent).toBe("The Tower is gone. (GF_TOWER)");
});

it("does not take the last light out of a clip", () => {
  const onRefuse = vi.fn();
  const onChange = vi.fn();
  show(tower(), { onRefuse, onChange });
  const north = screen.getByRole("button", { name: /flicker/i, pressed: true });
  fireEvent.click(screen.getByRole("radio", { name: "Flicker" }));
  fireEvent.click(north);
  expect(onRefuse).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
});
