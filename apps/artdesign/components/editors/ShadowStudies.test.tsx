// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startShadow } from "../../lib/shadow.ts";
import type { EditorContext } from "./parts.tsx";
import { ShadowStudies } from "./ShadowStudies.tsx";

const PAINTING = "a".repeat(64);
const found = (shadows: object = {}) => ({
  pack: "base",
  file: "img/hall.png",
  painting: PAINTING,
  shadows,
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  logged.mockRestore();
});

async function open(reply: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url === "/api/shadows" ? reply() : answer({}))),
  );
  const ctx = {
    packId: "base",
    row: { key: "assets:hall-bg", name: "hall-bg" },
    editable: true,
    busy: false,
    notify: vi.fn(),
    afterWrite: vi.fn(),
    run: async (_: string, job: () => Promise<void>) => job().then(() => true),
  } as unknown as EditorContext;
  await act(async () => {
    render(<ShadowStudies ctx={ctx} />);
  });
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const opacity = () => screen.getByRole<HTMLInputElement>("slider", { name: /Opacity/ });

describe("shadow studies", () => {
  it("edits one mood, leaves Watching and the other alone, and resets", async () => {
    await open(() => answer(found({ furious: startShadow("furious", PAINTING) })));
    expect(screen.queryByRole("slider")).toBeNull();
    press("Hungry");
    fireEvent.change(opacity(), { target: { value: "0.2" } });
    fireEvent.keyUp(opacity());
    fireEvent.keyDown(screen.getByRole("button", { name: "Point 2" }), { key: "ArrowRight" });
    press("Furious");
    expect(opacity().value).toBe("0.7");
    press(/^Hungry/);
    expect(opacity().value).toBe("0.2");
    press("Undo");
    expect(opacity().value).toBe("0.2");
    press("Reset");
    expect(opacity().value).toBe("0.55");
  });

  it("holds a shape from another painting until the author reuses it", async () => {
    await open(() => answer(found({ hungry: startShadow("hungry", "b".repeat(64)) })));
    press("Hungry");
    expect(screen.getByRole("alert").textContent).toContain("painting changed");
    expect(opacity().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Point 1" })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save Hungry" }).disabled).toBe(
      true,
    );
    press("Use this shape on the new painting");
    expect(opacity().disabled).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save Hungry" }).disabled).toBe(
      false,
    );
  });

  it("says why the painting cannot be opened, with its code", async () => {
    await open(() =>
      answer({ error: { code: "GF_MEDIA_MISSING", message: "no file base/img/hall.png." } }, 404),
    );
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("no file base/img/hall.png.");
    expect(alert).toContain("GF_MEDIA_MISSING");
  });
});
