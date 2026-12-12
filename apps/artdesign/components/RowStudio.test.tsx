// @vitest-environment jsdom
// The row studio: Approve to final only after the author confirms (DEC-384), redo sends its note,
// and with the AI helper off the AI controls stay hidden with no error.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiStatus } from "../lib/ai-types.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows, type Row } from "../lib/rows.ts";
import { RowStudio } from "./RowStudio.tsx";
import type { StudioContext } from "./studio-context.ts";

const base = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;
const rows = buildRows({ mode: "base", base });
const rowOf = (key: string): Row => {
  const row = rows.find((item) => item.key === key);
  if (row === undefined) throw new Error(key);
  return row;
};

const offline: AiStatus = { available: false, url: "http://localhost:11434/v1", reason: "off" };
const online: AiStatus = { available: true, url: "x", model: "qwen3", models: ["qwen3"] };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => Response.json({ ok: true, compile: { status: "off" } }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function ctxWith(ai: AiStatus | null): StudioContext {
  return {
    packId: "base",
    mode: "base",
    busy: false,
    rows,
    ai,
    aiModel: "",
    run: async (_where, job) => {
      await job();
      return true;
    },
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
}

const sent = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url,
    body: JSON.parse(String((init as RequestInit).body)),
  }));

describe("RowStudio", () => {
  it("approves a draft only after the author confirms", async () => {
    const ctx = ctxWith(offline);
    const confirm = vi.fn(() => false);
    const { rerender } = render(
      <RowStudio
        ctx={ctx}
        row={rowOf("assets:sage-mouth")}
        editable
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve to final" }));
    expect(confirm).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    rerender(
      <RowStudio
        ctx={ctx}
        row={rowOf("assets:sage-mouth")}
        editable
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve to final" }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual([
      {
        url: "/api/studio/approve",
        body: { pack: "base", row: "assets:sage-mouth", confirm: "final" },
      },
    ]);
  });

  it("offers no Approve for a final asset, and redoing it needs the final box", async () => {
    render(
      <RowStudio
        ctx={ctxWith(offline)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Approve to final" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Redo note"), { target: { value: "too dark" } });
    const redo = screen.getByRole("button", { name: "Redo" }) as HTMLButtonElement;
    expect(redo.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Redo a final asset"));
    fireEvent.click(redo);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()[0]?.body).toEqual({
      pack: "base",
      action: "redo",
      id: "sage-portrait",
      note: "too dark",
      final: true,
    });
  });

  it("hides the AI controls when the helper is off, and shows them when it is on", () => {
    const { rerender } = render(
      <RowStudio
        ctx={ctxWith(offline)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Draft prompt with AI" })).toBeNull();
    expect(screen.getByText(/AI helper off/)).toBeTruthy();
    rerender(
      <RowStudio
        ctx={ctxWith(online)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Draft prompt with AI" })).toBeTruthy();
  });

  it("pulls a Concept Lab sample into the row as a draft, only with a session id", async () => {
    const ctx = ctxWith(online);
    render(<RowStudio ctx={ctx} row={rowOf("assets:gate-sfx")} editable authoringOp={vi.fn()} />);
    const pull = screen.getByRole("button", { name: "Pull concept sample as draft" });
    expect((pull as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Concept session"), { target: { value: " abc " } });
    fireEvent.click(pull);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual([
      {
        url: "/api/ai",
        body: { pack: "base", task: "concept", row: "assets:gate-sfx", session: "abc" },
      },
    ]);
    await vi.waitFor(() => expect(ctx.afterWrite).toHaveBeenCalled());
  });

  it("hides the concept import when the helper is off or the row is read-only", () => {
    const { rerender } = render(
      <RowStudio
        ctx={ctxWith(offline)}
        row={rowOf("assets:gate-sfx")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Pull concept sample as draft" })).toBeNull();
    rerender(
      <RowStudio
        ctx={ctxWith(online)}
        row={rowOf("assets:gate-sfx")}
        editable={false}
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Pull concept sample as draft" })).toBeNull();
  });

  it("saves a drafted prompt through the prompt op, never as a status change", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ target: "image", prompt: "An elf sage.", context: ["Pack: Base (base)."] }),
    );
    const authoringOp = vi.fn(async () => true);
    render(
      <RowStudio
        ctx={ctxWith(online)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={authoringOp}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Draft prompt with AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use as prompt" }));
    expect(authoringOp).toHaveBeenCalledWith({
      op: "prompt",
      row: "assets:sage-portrait",
      prompt: "An elf sage.",
    });
  });
});
