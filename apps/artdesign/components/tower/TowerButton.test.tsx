// @vitest-environment jsdom
// The Tower in the header (#1339): what it says, and that only a press does anything.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TOWER_SETTINGS, type TowerView } from "../../lib/tower-view.ts";
import { TowerButton } from "./TowerButton.tsx";
import { holdTower } from "./useTower.ts";

class Stream {
  static open: Stream[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    Stream.open.push(this);
  }
}
const sent: unknown[] = [];
let answer: () => Response;
beforeEach(() => {
  vi.useFakeTimers({ now: 100_000 });
  Stream.open = [];
  sent.length = 0;
  answer = () => Response.json({});
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return answer();
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const say = (view: Partial<TowerView>) =>
  act(async () =>
    Stream.open.at(-1)?.onmessage?.({
      data: JSON.stringify({
        step: "off",
        since: 100_000,
        settings: TOWER_SETTINGS,
        practice: false,
        ...view,
      }),
    }),
  );
const tower = () => screen.getByRole("button", { name: /^Tower/ });
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));

it("listens once however many show it, and stops with the last", async () => {
  const first = render(<TowerButton />);
  const second = render(<TowerButton />);
  expect(Stream.open).toHaveLength(1);
  first.unmount();
  expect(Stream.open[0]?.close).not.toHaveBeenCalled();
  second.unmount();
  expect(Stream.open[0]?.close).toHaveBeenCalledTimes(1);
});

const see = (state: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};
it("holds no connection while it is hidden, unless it plays", async () => {
  render(<TowerButton />);
  await say({ step: "ready" });
  see("hidden");
  expect(Stream.open[0]?.close).toHaveBeenCalledTimes(1);
  expect(tower().textContent).toBe("TowerConnected");
  see("visible");
  expect(Stream.open).toHaveLength(2);
  const letGo = holdTower();
  see("hidden");
  expect(Stream.open[1]?.close).not.toHaveBeenCalled();
  letGo();
  letGo();
  expect(Stream.open[1]?.close).toHaveBeenCalledTimes(1);
});

it("asks nothing until Connect, then counts the seconds", async () => {
  render(<TowerButton />);
  expect(tower().textContent).toBe("TowerChecking");
  await say({});
  expect(tower().textContent).toBe("TowerNot connected");
  fireEvent.click(tower());
  expect(sent).toEqual([]);
  await press("Connect");
  expect(sent).toEqual([{ action: "connect" }]);
  await say({ step: "connecting" });
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(tower().textContent).toBe("TowerConnecting, 3 s");
  await say({ step: "calibrating", since: 103_000 });
  expect(screen.getByRole("dialog").textContent).toContain("about 20 seconds");
  await say({ step: "ready" });
  expect(tower().textContent).toBe("TowerConnected");
  await press("Disconnect");
  expect(sent.at(-1)).toEqual({ action: "disconnect" });
});

it("says what went wrong and what to do, with its code", async () => {
  render(<TowerButton />);
  await say({
    problem: { code: "tower-held", message: "Bloodtower has the Tower.", fix: "Do it." },
  });
  expect(tower().textContent).toBe("TowerCould not connect");
  fireEvent.click(tower());
  expect(screen.getByRole("alert").textContent).toBe(
    "Bloodtower has the Tower. Do it. (tower-held)",
  );
  await say({ problem: { code: "unexpected-disconnect", message: "It went." } });
  expect(tower().textContent).toBe("TowerConnection lost");
  expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
  answer = () =>
    Response.json({ error: { code: "GF_TOWER", message: "Not now." } }, { status: 409 });
  await press("Reconnect");
  expect(screen.getAllByRole("alert")[0]?.textContent).toBe("Not now. (GF_TOWER)");
  await act(async () => Stream.open[0]?.onerror?.());
  expect(tower().textContent).toBe("TowerCannot be checked");
  expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  await say({});
  expect(tower().textContent).toBe("TowerNot connected");
});

it("keeps the delay once it is let go, and the volume at once", async () => {
  render(<TowerButton />);
  await say({});
  fireEvent.click(tower());
  const delay = screen.getByRole("slider", { name: /TV delay/ });
  fireEvent.change(delay, { target: { value: "120" } });
  fireEvent.change(delay, { target: { value: "150" } });
  expect(sent).toEqual([]);
  await act(async () => fireEvent.pointerUp(delay));
  await act(async () =>
    fireEvent.change(screen.getByRole("combobox", { name: "Tower volume" }), {
      target: { value: "1" },
    }),
  );
  expect(sent).toEqual([
    { action: "set", delayMs: 150 },
    { action: "set", volume: 1 },
  ]);
});
