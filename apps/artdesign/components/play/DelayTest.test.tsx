// @vitest-environment jsdom
// The TV delay test (#1339): the Tower's flash follows the window's by the delay, and it ends itself.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PAGE } from "../../lib/recovery.ts";
import type { TowerView } from "../../lib/tower-view.ts";
import { DelayTest, EVERY_MS, LONGEST_MS } from "./DelayTest.tsx";

class Stream {
  static last: Stream;
  onmessage: ((event: { data: string }) => void) | null = null;
  close() {}
  constructor(readonly url: string) {
    Stream.last = this;
  }
}
let asked: Record<string, unknown>[];
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  asked = [];
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      asked.push({ ...JSON.parse(String(init.body)), at: Date.now() });
      return Response.json({});
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const say = (change: Partial<TowerView>) =>
  act(async () =>
    Stream.last.onmessage?.({
      data: JSON.stringify({
        step: "ready",
        since: 0,
        settings: { delayMs: 200, volume: 2 },
        practice: true,
        playing: null,
        ...change,
      }),
    }),
  );
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const flashes = () => asked.filter(({ action }) => action === "flash");
const start = () => screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;

it("starts only with a Tower, flashes late by the delay, and stops after two minutes", async () => {
  const { container } = render(<DelayTest />);
  await say({ step: "off" });
  expect(start().disabled).toBe(true);
  await say({});
  expect(asked).toEqual([]);
  fireEvent.click(start());
  await wait(500);
  expect(container.querySelector(".delay-flash")).not.toBeNull();
  expect(flashes()).toEqual([]);
  await wait(200);
  expect(container.querySelector(".delay-flash")).toBeNull();
  expect(flashes()).toMatchObject([{ dueAt: 1_000_700, at: 1_000_700 }]);
  await wait(EVERY_MS);
  expect(flashes()).toHaveLength(2);
  await wait(LONGEST_MS);
  expect(asked.at(-1)?.action).toBe("rest");
  const count = asked.length;
  await wait(10_000);
  expect(asked).toHaveLength(count);
  expect(start()).toBeTruthy();
});

it("stops when the Tower goes", async () => {
  render(<DelayTest />);
  await say({});
  fireEvent.click(start());
  await wait(600);
  await say({ playing: { window: PAGE, run: Number(asked[0]?.run), kind: "beat" } });
  await say({ step: "off" });
  await wait(5_000);
  expect(asked.at(-1)?.action).toBe("rest");
  expect(start().disabled).toBe(true);
});
