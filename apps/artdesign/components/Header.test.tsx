// @vitest-environment jsdom
// The header's GameFoundry status (#1296): checked without a click, and never in the way.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHECK_MS, Header } from "./Header.tsx";

const answer = (state: string, words: string) => ({
  state,
  words,
  parts: [{ name: "Open art", ok: state !== "off", words }],
  host: "This computer",
});
let reply: () => Response;
beforeEach(() => {
  vi.useFakeTimers();
  reply = () => Response.json(answer("ready", "Ready"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => reply()),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const later = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const button = () => screen.getByRole("button", { name: /^GameFoundry/ });

it("shows that GameFoundry stopped, and that it came back, without a click", async () => {
  render(<Header name="Base" />);
  await later(0);
  expect(button().textContent).toBe("GameFoundryReady");
  reply = () => Response.json(answer("off", "Not answering"));
  // One check may take 4 seconds: together still under 30.
  expect(CHECK_MS + 4000).toBeLessThan(30_000);
  await later(CHECK_MS);
  expect(button().textContent).toBe("GameFoundryNot answering");
  reply = () => Response.json(answer("ready", "Ready"));
  await later(CHECK_MS);
  expect(button().textContent).toBe("GameFoundryReady");
});

it("opens to each part, checks again when asked, and Escape closes only it", async () => {
  const behind = vi.fn();
  document.addEventListener("keydown", behind);
  render(<Header name="Base" />);
  await later(0);
  fireEvent.click(button());
  expect(screen.getByRole("dialog", { name: "GameFoundry" }).textContent).toContain(
    "Open artReady",
  );
  reply = () => Response.json(answer("off", "Not answering"));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Check again" })));
  expect(screen.getByText(/Everything else here still works/)).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(button());
  expect(behind).not.toHaveBeenCalled();
  document.removeEventListener("keydown", behind);
});

it("says so when the check itself fails, with its code", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  reply = () =>
    Response.json({ error: { code: "GF_INTERNAL", message: "broken" } }, { status: 500 });
  render(<Header name="Base" />);
  await later(0);
  fireEvent.click(button());
  expect(screen.getByRole("alert").textContent).toContain("GF_INTERNAL");
  expect(log).toHaveBeenCalled();
});
