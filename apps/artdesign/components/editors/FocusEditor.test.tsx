// @vitest-environment jsdom
import {
  type SourceBasePack,
  type SourceStoryPack,
  sourceBasePackSchema,
  sourceStoryPackSchema,
} from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Authoring, emptyAuthoring, type StoredBinding } from "../../lib/authoring.ts";
import { basePackJson, storyPackJson } from "../../lib/fixtures.ts";
import { buildRows, type Mode, type Row } from "../../lib/rows.ts";
import { Foundry } from "../Foundry.tsx";
import { FocusEditor } from "./FocusEditor.tsx";
import type { EditorContext } from "./parts.tsx";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const basePack = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;
const base = basePack;
const story = sourceStoryPackSchema.parse(storyPackJson()) as SourceStoryPack;

const binding = (patch: Partial<StoredBinding> = {}): StoredBinding => ({
  id: "arrive",
  beat: "space.arrive",
  scope: {},
  refs: ["hall-line"],
  ...patch,
});

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  router.refresh.mockClear();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  logged.mockRestore();
});

function setup(
  mode: Mode,
  key: string,
  opts: { authoring?: Authoring; baseAuthoring?: Authoring; base?: SourceBasePack } = {},
) {
  const base = opts.base ?? basePack;
  const authoring = opts.authoring ?? emptyAuthoring();
  const baseAuthoring = opts.baseAuthoring ?? emptyAuthoring();
  const rows =
    mode === "base"
      ? buildRows({ mode, base, bindings: { story: [], base: authoring.bindings } })
      : buildRows({
          mode,
          base,
          story,
          bindings: { story: authoring.bindings, base: baseAuthoring.bindings },
        });
  const row = rows.find((item) => item.key === key) as Row;
  const ctx: EditorContext = {
    row,
    rows,
    mode,
    packId: mode === "base" ? "base" : "ruined-keep",
    baseId: "base",
    busy: false,
    editable: !row.readOnly && row.editPath !== undefined,
    authoring,
    baseAuthoring,
    save: vi.fn(async () => true),
    saveStored: vi.fn(async () => true),
    authoringOp: vi.fn(async () => true),
    run: vi.fn(async () => true),
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
  const onAction = vi.fn();
  render(<FocusEditor ctx={ctx} onClose={() => {}} onAction={onAction} />);
  return { ctx, onAction };
}

describe("row → focus editor", () => {
  it("opens the dedicated editor for a character, an asset and a beat row", () => {
    // The AI status check on mount: no local server.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ available: false, url: "http://localhost:11434/v1", reason: "off" }),
      ),
    );
    const rows = buildRows({ mode: "base", base });
    render(
      <Foundry
        packs={[]}
        mode="base"
        packId="base"
        packName="Base"
        baseId="base"
        rows={rows}
        packsDir="/tmp/out"
        initialRow={null}
        authoring={emptyAuthoring()}
        baseAuthoring={emptyAuthoring()}
        autoCompile={false}
        rendererSet={false}
      />,
    );
    // Each list is its own view; the app opens on Beats & Scenes.
    const open = (id: string, view: string) => {
      fireEvent.click(screen.getByRole("tab", { name: view }));
      const cell = screen.getAllByText(id).find((el) => el.closest("tr"));
      fireEvent.click(cell?.closest("tr") as HTMLElement);
    };
    open("sage", "Characters & NPCs");
    expect(screen.getByLabelText("Mood matrix")).toBeTruthy();
    open("hall-chain", "All Assets");
    expect(screen.getByLabelText("Timeline")).toBeTruthy();
    open("space.arrive", "Beats & Scenes");
    expect(screen.getByLabelText("Fallback chain")).toBeTruthy();
    expect(screen.getByLabelText("Bound assets")).toBeTruthy();
    open("sage-portrait", "All Assets");
    expect(screen.getByRole("slider", { name: "Mouth anchor" })).toBeTruthy();
    open("hall-voice", "All Assets");
    expect(screen.getByText(/Waveform and LUFS unavailable/)).toBeTruthy();
    open("greetings", "All Assets");
    expect(screen.getByLabelText("Variants")).toBeTruthy();
    // Every editor carries the live stage preview.
    expect(document.querySelector("[data-stage-player]")).toBeTruthy();
  });
});

describe("character editor", () => {
  it("saves profile edits with the fields it touched", () => {
    const { ctx } = setup("base", "characters:sage");
    fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
    fireEvent.click(screen.getByRole("button", { name: "Save character" }));
    expect(ctx.save).toHaveBeenCalledWith(expect.objectContaining({ profile: { race: "elf" } }), [
      "profile",
    ]);
  });

  it("overrides a mood cell and shows it as its own", () => {
    const { ctx } = setup("base", "characters:sage");
    const mouths = screen.getByTestId("cell-angry-mouths");
    expect(mouths.className).toContain("fallback");
    fireEvent.click(within(mouths).getByRole("button"));
    const form = screen.getByRole("form", { name: "angry mouths" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "sage-portrait" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set" }));
    expect(screen.getByTestId("cell-angry-mouths").className).toContain("own");
    fireEvent.click(screen.getByRole("button", { name: "Save character" }));
    const [saved, touched] = (ctx.save as ReturnType<typeof vi.fn>).mock.calls[0] ?? [];
    expect(saved.presentation.moods.angry.mouths.refs).toEqual(["sage-portrait"]);
    expect(touched).toEqual(["presentation"]);
  });

  it("marks story-changed and inherited cells for an extended base character", () => {
    setup("story", "characters:sage");
    expect(screen.getByTestId("cell-angry-portrait").getAttribute("data-layer")).toBe("inherited");
    fireEvent.click(within(screen.getByTestId("cell-angry-delivery")).getByRole("button"));
    const form = screen.getByRole("form", { name: "angry delivery" });
    fireEvent.change(within(form).getByLabelText("Pace"), { target: { value: "1.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set" }));
    expect(screen.getByTestId("cell-angry-delivery").getAttribute("data-layer")).toBe("story");
  });

  it("keeps an inherited base character read-only in story mode with Extend and Override", () => {
    const { onAction } = setup("story", "characters:guard");
    expect((screen.getByLabelText("race") as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Save character" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Extend in this story" }));
    expect(onAction).toHaveBeenCalledWith("extend");
    expect(screen.getByRole("link", { name: /Switch to/ }).getAttribute("href")).toContain(
      "pack=base",
    );
  });
});

describe("image editor", () => {
  it("drags the mouth anchor and saves normalized coordinates", () => {
    const { ctx } = setup("base", "assets:sage-portrait");
    const box = screen.getByRole("slider", { name: "Mouth anchor" });
    box.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(box, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 100, clientY: 75, pointerId: 1 });
    fireEvent.pointerUp(box, { clientX: 100, clientY: 75, pointerId: 1 });
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "anchor",
      row: "assets:sage-portrait",
      x: 0.5,
      y: 0.75,
    });
    expect(screen.getByText(/x 0.500, y 0.750/)).toBeTruthy();
  });

  it("approves a draft only when the author presses Approve (DEC-384)", () => {
    const { ctx } = setup("base", "assets:sage-mouth");
    expect(ctx.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(ctx.save).toHaveBeenCalledWith(expect.objectContaining({ status: "final" }));
  });

  it("adds a take: the new file is a draft and the old one is kept as a reject", () => {
    const { ctx } = setup("base", "assets:sage-portrait");
    fireEvent.change(screen.getByLabelText("New take file"), {
      target: { value: "img/sage-2.png" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add take" }));
    expect(ctx.save).toHaveBeenCalledWith(
      expect.objectContaining({
        file: "img/sage-2.png",
        rejects: ["img/sage.png"],
        status: "draft",
      }),
    );
  });

  it("saves a prompt with its seed and lists the history", () => {
    const authoring = emptyAuthoring();
    authoring.history["sage-portrait"] = [
      { at: "2026-12-01T00:00:00Z", prompt: "old sage, oils", seed: "7" },
    ];
    const { ctx } = setup("base", "assets:sage-portrait", { authoring });
    expect(screen.getByText("old sage, oils")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save prompt" }));
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "prompt",
      row: "assets:sage-portrait",
      prompt: "",
      seed: "99",
    });
  });
});

describe("painting camera move", () => {
  const withPainting = (): SourceBasePack => {
    const json = basePackJson() as { assets: Record<string, unknown> };
    json.assets = {
      ...json.assets,
      "painting.hall": { type: "atomic", kind: "image", file: "img/hall.png" },
    };
    return sourceBasePackSchema.parse(json) as SourceBasePack;
  };
  const backdrop = () =>
    document.querySelector("[data-stage-player] img[src*='hall.png']") as HTMLImageElement | null;

  it("edits keyframes, previews them in the stage player and saves them", async () => {
    const { ctx } = setup("base", "assets:painting.hall", { base: withPainting() });
    fireEvent.click(screen.getByRole("button", { name: "Add camera move" }));
    fireEvent.change(screen.getByLabelText("Keyframe 1 zoom"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Keyframe 1 x"), { target: { value: "0" } });
    await vi.waitFor(() => expect(backdrop()?.style.transform).toBe("translate(50%, 0%) scale(2)"));
    fireEvent.change(screen.getByLabelText("Move seconds"), { target: { value: "4" } });
    expect(ctx.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save camera move" }));
    expect(ctx.save).toHaveBeenCalledWith(
      expect.objectContaining({
        camera: {
          durationMs: 4000,
          keyframes: [
            { at: 0, x: 0, y: 0.5, zoom: 2 },
            { at: 1, x: 0.5, y: 0.5, zoom: 1.2 },
          ],
        },
      }),
    );
  });

  it("will not save a move whose keyframes are out of order", () => {
    setup("base", "assets:painting.hall", { base: withPainting() });
    fireEvent.click(screen.getByRole("button", { name: "Add camera move" }));
    fireEvent.click(screen.getByRole("button", { name: "Add keyframe" }));
    fireEvent.change(screen.getByLabelText("Keyframe 2 at"), { target: { value: "0" } });
    expect(screen.getByRole("alert").textContent).toContain("in time order");
    const save = screen.getByRole("button", { name: "Save camera move" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it("is offered for paintings only", () => {
    setup("base", "assets:sage-portrait");
    expect(screen.queryByRole("button", { name: "Add camera move" })).toBeNull();
  });
});

describe("audio editor", () => {
  it("shows LUFS as unavailable (never 0) and reports an audition that fails to load", () => {
    const { ctx } = setup("base", "assets:hall-voice");
    expect(screen.queryByText(/0(\.0)? LUFS/)).toBeNull();
    const audio = document.querySelector(".audio-editor > .audition audio") as HTMLAudioElement;
    fireEvent.error(audio);
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_MEDIA_LOAD" }));
  });

  it("saves the spoken text", () => {
    const { ctx } = setup("base", "assets:hall-voice");
    fireEvent.change(screen.getByLabelText("Spoken text"), {
      target: { value: "Who goes there?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save text" }));
    expect(ctx.save).toHaveBeenCalledWith(expect.objectContaining({ text: "Who goes there?" }));
  });

  it("reports a blocked audition with GF_MEDIA_PLAY", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() =>
      Promise.reject(new Error("NotAllowedError")),
    );
    const { ctx } = setup("base", "assets:hall-voice");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Audition" })[0] as HTMLElement);
    });
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_MEDIA_PLAY" }));
  });
});

describe("pool editor", () => {
  it("disables and re-enables variants through the sidecar", () => {
    const authoring = emptyAuthoring();
    authoring.disabled.greetings = ["keep-out"];
    const { ctx } = setup("base", "assets:greetings", { authoring });
    fireEvent.click(screen.getAllByRole("button", { name: "Disable" })[0] as HTMLElement);
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "variant",
      row: "assets:greetings",
      ref: "hall-scene",
      enabled: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "variant",
      row: "assets:greetings",
      ref: "keep-out",
      enabled: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Move hall-line up" }));
    expect(ctx.save).toHaveBeenCalledWith(
      expect.objectContaining({ refs: ["hall-line", "hall-scene"] }),
    );
  });
});

describe("chain editor", () => {
  it("draws the lanes, edits steps and saves the chain", () => {
    const { ctx } = setup("base", "assets:hall-chain");
    const timeline = screen.getByLabelText("Timeline");
    expect(timeline.querySelectorAll(".lane")).toHaveLength(6);
    expect(
      within(timeline.querySelector('[data-lane="voice"]') as HTMLElement).getByText("hall-voice"),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Add step"), { target: { value: "hall-line" } });
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    fireEvent.change(screen.getByLabelText("Step 2 transition"), {
      target: { value: "crossfade" },
    });
    expect(screen.getByText(/the preview plays the draft/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save chain" }));
    expect(ctx.save).toHaveBeenCalledWith({
      type: "chain",
      steps: [
        { ref: "hall-scene", transition: "cut" },
        { ref: "hall-line", transition: "crossfade" },
      ],
    });
  });
});

describe("beat editor", () => {
  it("shows the when context and only the beat's modifiers, never venue", () => {
    setup("story", "beats:space.arrive");
    expect(screen.getByText(/A party token lands on a board space/)).toBeTruthy();
    const form = screen.getByRole("form", { name: "Bind beat" });
    for (const key of ["space", "building_type", "kingdom", "terrain", "chapter", "first_visit"]) {
      expect(within(form).getByLabelText(key)).toBeTruthy();
    }
    expect(within(form).queryByLabelText("venue")).toBeNull();
  });

  it("validates a binding before saving it to the story layer", () => {
    const { ctx } = setup("story", "beats:space.arrive");
    const form = screen.getByRole("form", { name: "Bind beat" });
    expect(within(form).getByText(/at least one asset/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Assets (comma-separated)"), {
      target: { value: "ghost" },
    });
    expect(within(form).getByText(/"ghost" is not an asset/)).toBeTruthy();
    expect(
      (within(form).getByRole("button", { name: "Save binding" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(within(form).getByLabelText("Assets (comma-separated)"), {
      target: { value: "keep-bg" },
    });
    fireEvent.change(within(form).getByLabelText("kingdom"), { target: { value: "north" } });
    fireEvent.change(within(form).getByLabelText("first_visit"), { target: { value: "true" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save binding" }));
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "binding.put",
      binding: {
        id: "space-arrive-1",
        beat: "space.arrive",
        scope: { kingdom: "north" },
        guard: { first_visit: true },
        refs: ["keep-bg"],
      },
    });
  });

  it("shows the story -> base fallback chain and cycles the winner's variants", () => {
    setup("story", "beats:space.arrive", {
      authoring: {
        ...emptyAuthoring(),
        bindings: [
          binding({ id: "s-north", scope: { kingdom: "north" }, refs: ["keep-bg", "hall-line"] }),
        ],
      },
      baseAuthoring: { ...emptyAuthoring(), bindings: [binding({ id: "b-global" })] },
    });
    const chain = screen.getByLabelText("Fallback chain");
    // No context yet: only the global base binding matches.
    expect(
      within(chain)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining("b-global")]);
    fireEvent.change(within(chain).getByLabelText("ctx kingdom"), { target: { value: "north" } });
    const items = within(chain)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    expect(items[0]).toMatch(/story.*s-north.*wins/);
    expect(items[1]).toMatch(/base.*b-global.*fallback/);
    // The base binding is read-only in story mode.
    expect(
      within(screen.getByLabelText("base bindings")).queryByRole("button", { name: "Delete" }),
    ).toBeNull();
    const bar = screen.getByRole("toolbar", { name: "Preview controls" });
    const first = within(bar).getByText(/keep-bg|hall-line/).textContent;
    fireEvent.click(within(bar).getByRole("button", { name: "Cycle variant" }));
    expect(within(bar).getByText("draw 1")).toBeTruthy();
    expect(within(bar).getByText(/keep-bg|hall-line/).textContent).not.toBe(first);
    fireEvent.change(within(bar).getByLabelText("Test mood"), { target: { value: "angry" } });
    expect((within(bar).getByLabelText("Test mood") as HTMLSelectElement).value).toBe("angry");
  });
});

describe("GameArt search", () => {
  const found = (file: string) => ({
    available: true,
    total: 1,
    hasMore: false,
    items: [
      {
        id: 7,
        title: "Stone Hall!",
        author: "Ada",
        licenses: ["CC0"],
        tags: ["hall"],
        files: [{ name: file }],
      },
    ],
  });
  const gameart = (search: object) => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      Response.json(
        init?.method === "POST" ? { ok: true, compile: { status: "off" } } : (search as object),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const search = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Search GameArt" }));
    fireEvent.change(screen.getByLabelText("Keyword"), { target: { value: "hall" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
  };
  const posted = (fetchMock: ReturnType<typeof gameart>) =>
    JSON.parse(String(fetchMock.mock.calls.find((c) => c[1]?.method === "POST")?.[1]?.body));

  it("previews a result, adds it as a draft and binds it to the beat", async () => {
    const fetchMock = gameart(found("hall.png"));
    const { ctx } = setup("story", "beats:space.arrive");
    await search();
    const image = await screen.findByRole("img", { name: "hall.png" });
    expect(image.getAttribute("src")).toBe("/api/gameart/media?id=7&file=hall.png");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/gameart?modality=image&q=hall");
    fireEvent.click(screen.getByRole("button", { name: "Add as draft" }));
    await vi.waitFor(() => expect(ctx.authoringOp).toHaveBeenCalled());
    expect(posted(fetchMock)).toEqual({
      pack: "ruined-keep",
      gameartId: 7,
      file: "hall.png",
      id: "stone-hall",
      kind: "image",
    });
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "binding.put",
      binding: { id: "space-arrive-1", beat: "space.arrive", scope: {}, refs: ["stone-hall"] },
    });
  });

  it("says when GameArt is off, without an error", async () => {
    gameart({ available: false, reason: "Gamefoundry is not answering" });
    const { ctx } = setup("base", "assets:hall-voice");
    await search();
    expect(await screen.findByText(/GameArt is off/)).toBeTruthy();
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it("puts a picture in a character's mood slot", async () => {
    gameart(found("sage.png"));
    const { ctx } = setup("base", "characters:sage");
    await search();
    fireEvent.click(await screen.findByRole("button", { name: "Add as draft" }));
    await vi.waitFor(() => expect(ctx.save).toHaveBeenCalled());
    const [saved, touched] = (ctx.save as ReturnType<typeof vi.fn>).mock.calls[0] ?? [];
    expect(saved.presentation.default.portrait.refs).toEqual(["sage-portrait", "stone-hall"]);
    expect(touched).toEqual(["presentation"]);
  });

  it("adds from the image editor and offers to open the new asset", async () => {
    const fetchMock = gameart(found("hall.png"));
    setup("base", "assets:sage-portrait");
    await search();
    fireEvent.click(await screen.findByRole("button", { name: "Add as draft" }));
    const link = await screen.findByRole("link", { name: "Open stone-hall" });
    expect(link.getAttribute("href")).toBe("/?pack=base&row=assets%3Astone-hall");
    expect(posted(fetchMock).kind).toBe("portrait");
  });

  it("reloads the rows after an import, so later saves and ids are not stale", async () => {
    gameart(found("hall.png"));
    setup("base", "assets:sage-portrait");
    await search();
    fireEvent.click(await screen.findByRole("button", { name: "Add as draft" }));
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("does not reload when the import is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? Response.json({ error: { code: "GF_ASSET_EXISTS", message: "taken" } }, { status: 409 })
          : Response.json(found("hall.png")),
      ),
    );
    const { ctx } = setup("base", "assets:sage-portrait");
    await search();
    fireEvent.click(await screen.findByRole("button", { name: "Add as draft" }));
    await vi.waitFor(() => expect(ctx.notify).toHaveBeenCalled());
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("keeps the open editor, its edits and the results through that reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(
          url.startsWith("/api/ai")
            ? { available: false, url: "http://localhost:11434/v1", reason: "off" }
            : found("sage.png"),
        ),
      ),
    );
    const rows = buildRows({ mode: "base", base });
    const foundry = (list: readonly Row[], authoring: Authoring) => (
      <Foundry
        packs={[]}
        mode="base"
        packId="base"
        packName="Base"
        baseId="base"
        rows={list as Row[]}
        packsDir="/tmp/out"
        initialRow="characters:sage"
        authoring={authoring}
        baseAuthoring={emptyAuthoring()}
        autoCompile={false}
        rendererSet={false}
      />
    );
    const view = render(foundry(rows, emptyAuthoring()));
    fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
    await search();
    await screen.findByRole("button", { name: "Add as draft" });
    // What the server sends back after an import: a new asset row and its sidecar tags.
    const json = basePackJson() as { assets: Record<string, unknown> };
    json.assets["stone-hall"] = { type: "atomic", kind: "portrait", status: "draft" };
    view.rerender(
      foundry(
        buildRows({ mode: "base", base: sourceBasePackSchema.parse(json) as SourceBasePack }),
        { ...emptyAuthoring(), tags: { "stone-hall": { tags: ["gameart"] } } },
      ),
    );
    expect((screen.getByLabelText("race") as HTMLInputElement).value).toBe("elf");
    // The id on offer moved off the one now taken.
    expect((screen.getByLabelText("New id") as HTMLInputElement).value).toBe("stone-hall-2");
  });

  it("does not overwrite edits typed while the import is in flight", async () => {
    let finish: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Promise<Response>((resolve) => {
              finish = resolve;
            })
          : Response.json(found("sage.png")),
      ),
    );
    const { ctx } = setup("base", "characters:sage");
    await search();
    fireEvent.click(await screen.findByRole("button", { name: "Add as draft" }));
    fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
    await act(async () => finish(Response.json({ ok: true, compile: { status: "off" } })));
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(ctx.save).not.toHaveBeenCalled();
    expect((screen.getByLabelText("race") as HTMLInputElement).value).toBe("elf");
  });

  it("reports a preview that will not load, with its code", async () => {
    gameart(found("hall.png"));
    const picture = setup("base", "assets:sage-portrait");
    await search();
    fireEvent.error(await screen.findByRole("img", { name: "hall.png" }));
    expect(picture.ctx.notify).toHaveBeenCalledWith(
      expect.objectContaining({ code: "GF_MEDIA_LOAD" }),
    );
    expect(within(screen.getByLabelText("GameArt search")).getByRole("alert").textContent).toBe(
      "GF_MEDIA_LOAD",
    );
    cleanup();

    gameart(found("gate.ogg"));
    const sound = setup("base", "assets:hall-voice");
    await search();
    fireEvent.error(await screen.findByLabelText("gate.ogg"));
    expect(sound.ctx.notify).toHaveBeenCalledWith(
      expect.objectContaining({ code: "GF_MEDIA_LOAD" }),
    );
  });
});

describe("prototype-named asset ids", () => {
  const packWith = (asset: object): SourceBasePack => {
    const json = basePackJson() as { assets: Record<string, unknown> };
    json.assets = { ...json.assets, constructor: asset };
    return sourceBasePackSchema.parse(json) as SourceBasePack;
  };

  it("opens the image editor for a portrait called constructor with no history or anchor", () => {
    setup("base", "assets:constructor", {
      base: packWith({ type: "atomic", kind: "portrait", file: "img/sage.png" }),
    });
    expect(screen.getByText("No prompt history yet.")).toBeTruthy();
    expect(screen.getByText(/Mouth anchor: not set/)).toBeTruthy();
  });

  it("opens the pool editor for a pool called constructor with nothing disabled", () => {
    setup("base", "assets:constructor", { base: packWith({ type: "pool", refs: ["hall-line"] }) });
    expect(screen.getByLabelText("Variants")).toBeTruthy();
    expect(screen.queryByText("Disabled")).toBeNull();
  });

  it("builds the mood matrix for a mood called constructor", () => {
    const json = basePackJson() as {
      characters: { sage: { voice: { moods: Record<string, unknown> } } };
    };
    json.characters.sage.voice.moods = {
      ...json.characters.sage.voice.moods,
      constructor: { pace: 0.8 },
    };
    setup("base", "characters:sage", { base: sourceBasePackSchema.parse(json) as SourceBasePack });
    expect(screen.getByTestId("cell-constructor-portrait").className).toContain("fallback");
  });
});
