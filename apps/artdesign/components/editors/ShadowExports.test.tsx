// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorContext } from "./parts.tsx";
import { ShadowExports } from "./ShadowExports.tsx";

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("exported backdrops", () => {
  // Advisor on #1138: the look that followed a refused export cleared why it was refused.
  it("keeps why an export failed while it looks again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (_: string, init?: RequestInit) =>
      JSON.parse(String(init?.body)).make
        ? answer({ error: { code: "GF_SHADOW_STALE", message: "the painting changed." } }, 409)
        : answer({ set: null }),
    );
    const ctx = { packId: "base", row: { key: "assets:hall-bg", id: "hall-bg" } };
    const onStale = vi.fn();
    const view = (saved: string) => (
      <ShadowExports
        ctx={ctx as unknown as EditorContext}
        saved={saved}
        waiting={null}
        onStale={onStale}
      />
    );
    const { rerender } = render(view("a"));
    await act(async () => {});
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Export all three" }));
    });
    expect(onStale).toHaveBeenCalled();
    await act(async () => rerender(view("b")));
    expect(screen.getByRole("alert").textContent).toContain("GF_SHADOW_STALE");
  });
});
