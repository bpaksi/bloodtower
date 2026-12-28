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

const stale = () =>
  answer({ error: { code: "GF_SHADOW_STALE", message: "not saved: the painting changed." } }, 409);

async function open(reply: () => Response, save: (body: string) => Response = () => answer({})) {
  const fetched = vi.fn(async (url: string, init?: RequestInit) =>
    url === "/api/shadows" ? reply() : save(String(init?.body)),
  );
  // Nothing has been exported yet: that look is apart from the ones these tests count.
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    url === "/api/shadows/export" ? Promise.resolve(answer({ set: null })) : fetched(url, init),
  );
  const ctx = {
    packId: "base",
    row: { key: "assets:hall-bg", name: "hall-bg" },
    editable: true,
    busy: false,
    notify: vi.fn(),
    afterWrite: vi.fn(),
    run: async (_: string, job: () => Promise<void>) =>
      job().then(
        () => true,
        () => false,
      ),
  } as unknown as EditorContext;
  await act(async () => {
    render(<ShadowStudies ctx={ctx} />);
  });
  return fetched;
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

  it("says why a later look failed, keeps the draft and can try again", async () => {
    let looks = 0;
    await open(
      () =>
        ++looks === 2
          ? answer({ error: { code: "GF_MEDIA_MISSING", message: "no file." } }, 404)
          : answer(found()),
      stale,
    );
    press("Hungry");
    fireEvent.change(opacity(), { target: { value: "0.2" } });
    await act(async () => press("Save Hungry"));
    expect(screen.getByRole("alert").textContent).toContain("GF_MEDIA_MISSING");
    expect(opacity().value).toBe("0.2");
    await act(async () => press("Try again"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(opacity().value).toBe("0.2");
  });

  it("keeps what a changed mood was opened with when another tab saved it since", async () => {
    const next = "b".repeat(64);
    const theirs = { ...startShadow("furious", next), opacity: 0.1 };
    let looks = 0;
    let saves = 0;
    const fetched = await open(
      () => answer(++looks === 1 ? found() : { ...found({ furious: theirs }), painting: next }),
      () => (++saves === 1 ? stale() : answer({})),
    );
    press("Furious");
    fireEvent.change(opacity(), { target: { value: "0.9" } });
    press("Hungry");
    fireEvent.change(opacity(), { target: { value: "0.2" } });
    await act(async () => press("Save Hungry"));
    press(/^Furious/);
    press("Use this shape on the new painting");
    await act(async () => press("Save Furious"));
    const sent = JSON.parse(String(fetched.mock.calls.at(-1)?.[1]?.body));
    // Not `theirs`: the server then refuses and the author chooses.
    expect(sent.opened).toBeNull();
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
