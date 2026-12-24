// @vitest-environment jsdom
// A take added from the character editor (#1031) holds the app's busy flag while it is written.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../../lib/authoring.ts";
import { basePackJson } from "../../lib/fixtures.ts";
import { buildRows, type Row } from "../../lib/rows.ts";
import { openedAt } from "../opened.ts";
import type { EditorContext } from "./parts.tsx";
import { TalkingAvatar } from "./TalkingAvatar.tsx";

const base = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("<TalkingAvatar /> takes", () => {
  it("adds a file as the app's write, then shows its result", async () => {
    const fetched = vi.fn(async () => Response.json({ compile: { status: "off" } }));
    vi.stubGlobal("fetch", fetched);
    const rows = buildRows({ mode: "base", base });
    const row = rows.find((item) => item.section === "characters") as Row;
    const ran: string[] = [];
    const ctx: EditorContext = {
      row,
      rows,
      mode: "base",
      packId: "base",
      baseId: "base",
      busy: false,
      editable: true,
      authoring: emptyAuthoring(),
      baseAuthoring: emptyAuthoring(),
      opened: openedAt(rows, emptyAuthoring()),
      settled: vi.fn(),
      save: vi.fn(async () => true),
      saveStored: vi.fn(async () => true),
      authoringOp: vi.fn(async () => true),
      run: vi.fn(async (where, job) => {
        ran.push(where);
        await job();
        return true;
      }),
      afterWrite: vi.fn(),
      notify: vi.fn(),
    };
    render(
      <TalkingAvatar
        ctx={ctx}
        character={base.characters[row.id] as NonNullable<SourceBasePack["characters"][string]>}
        library={{ assets: {}, characters: {} }}
        mood=""
        line=""
        onMood={() => {}}
        onLine={() => {}}
      />,
    );
    const final = screen.getAllByLabelText("Replace a final asset")[0] as HTMLElement;
    const picker = screen.getAllByLabelText(/^Add a .* take of/)[0] as HTMLInputElement;
    expect(picker.disabled).toBe(true);
    fireEvent.click(final);
    fireEvent.change(picker, { target: { files: [new File(["x"], "sage.png")] } });
    await waitFor(() =>
      expect(ctx.afterWrite).toHaveBeenCalledWith({ compile: { status: "off" } }),
    );
    expect(ran).toEqual(["add a take"]);
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    const form = init.body as FormData;
    expect([url, form.get("id"), form.get("final")]).toEqual([
      "/api/studio/take",
      "sage-portrait",
      "true",
    ]);
  });
});
