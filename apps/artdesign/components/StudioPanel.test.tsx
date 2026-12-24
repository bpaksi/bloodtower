// @vitest-environment jsdom
// Files named after their assets become drafts one by one; what fails or fits nothing is said.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../lib/authoring.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows } from "../lib/rows.ts";
import { StudioPanel } from "./StudioPanel.tsx";
import type { StudioContext } from "./studio-context.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("adds each file to the asset it is named after, with a voice line's timing", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sent: string[][] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const form = init.body as FormData;
    sent.push([...form.keys(), String(form.get("id"))]);
    return form.get("id") === "sage-portrait"
      ? Response.json({ error: { code: "GF_STUDIO", message: "it is final" } }, { status: 422 })
      : Response.json({ ok: true, compile: { status: "off" } });
  });
  const ctx: StudioContext = {
    packId: "base",
    mode: "base",
    busy: false,
    rows: buildRows({
      mode: "base",
      base: sourceBasePackSchema.parse(basePackJson()) as SourceBasePack,
    }),
    ai: null,
    aiModel: "",
    run: async (_where, job) => {
      await job();
      return true;
    },
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
  render(
    <StudioPanel
      ctx={ctx}
      autoCompile={false}
      lastCompile={null}
      authoring={emptyAuthoring()}
      artKey={0}
      authoringOp={vi.fn()}
      onModel={vi.fn()}
      onRecheckAi={vi.fn()}
    />,
  );
  const names = ["hall-voice.ogg", "hall-voice.line.json", "sage-portrait.png", "holiday.png"];
  fireEvent.change(screen.getByLabelText("Add files"), {
    target: { files: names.map((name) => new File(["x"], name)) },
  });
  const result = await screen.findByRole("region", { name: "Added files" });
  expect(result.textContent).toContain("1 added (draft), 1 failed, 1 skipped.");
  expect(result.textContent).toContain("GF_STUDIO sage-portrait.png: it is final");
  expect(result.textContent).toContain("holiday.png: no asset");
  expect(sent).toEqual([
    ["pack", "id", "file", "timing", "hall-voice"],
    ["pack", "id", "file", "sage-portrait"],
  ]);
  expect(ctx.afterWrite).toHaveBeenCalledTimes(1);
});
