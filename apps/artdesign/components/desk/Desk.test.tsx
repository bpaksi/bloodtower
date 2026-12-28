// @vitest-environment jsdom
// The beat desk (issues #1297, #1298, #1299): the words, the timeline and one piece, every edit by
// keyboard as well as by mouse, and nothing written or lost that the author did not ask for.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Authoring, AuthoringOp, BeatOp, StoredBinding } from "../../lib/authoring.ts";
import type { BeatTimeline } from "../../lib/beat-timeline.ts";
import { beatsOf, usedBy } from "../../lib/beats.ts";
import { basePackJson } from "../../lib/fixtures.ts";
import { wallOf } from "../../lib/names.ts";
import { buildRows } from "../../lib/rows.ts";
import { openedAt } from "../opened.ts";
import type { FlagsHere } from "../useFlags.ts";
import { Desk } from "./Desk.tsx";

const atomic = (kind: string, file?: string) => ({
  type: "atomic",
  kind,
  ...(file ? { file, status: "draft" } : {}),
});
const packWith = (change: Record<string, unknown> = {}) => {
  const json = basePackJson();
  return {
    ...json,
    assets: {
      ...json.assets,
      road: atomic("image", "img/road.webp"),
      keep: atomic("image", "img/keep.webp"),
      wind: { ...atomic("ambient", "snd/wind.m4a"), status: "final" },
      "vo-1": atomic("voice", "vo/1.m4a"),
      "vo-1.caption": {
        type: "atomic",
        kind: "caption",
        text: "Hear the herald.",
        status: "final",
      },
      "vo-2": atomic("voice"),
      "vo-2.caption": { type: "atomic", kind: "caption", text: "The road is long." },
      say: { type: "composite", layers: { backdrop: "road", voice: "vo-1" } },
      opening: {
        type: "chain",
        ambient: "wind",
        steps: [{ ref: "say" }, { ref: "keep", transition: "crossfade", durationMs: 4000 }],
      },
      ...change,
    },
  };
};
const binding = (refs = ["opening"]): StoredBinding => ({
  id: "road-one",
  beat: "chapter.start",
  scope: {},
  refs,
});

/** Recordings that do not take three seconds, by a part of their name; null cannot be read. */
let takes: Record<string, number | null>;
class FakeAudio {
  duration = 3;
  preload = "";
  onloadedmetadata: (() => void) | null = null;
  onerror: (() => void) | null = null;
  removeAttribute() {}
  set src(url: string) {
    const take = Object.entries(takes).find(([name]) => url.includes(name))?.[1];
    if (take) this.duration = take;
    queueMicrotask(() => (take === null ? this.onerror?.() : this.onloadedmetadata?.()));
  }
}

let asked: boolean[];
const confirm = vi.fn(() => asked.shift() ?? true);
beforeEach(() => {
  asked = [];
  takes = {};
  confirm.mockClear();
  localStorage.clear();
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("confirm", confirm);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Send = (op: BeatOp, opened: unknown) => Promise<{ ref?: string } | false>;
const send = vi.fn<Send>();
const notice = vi.fn();
const authoringOp = vi.fn<(op: AuthoringOp) => Promise<boolean>>(async () => true);
const NO_AUTHORING: Authoring = { bindings: [], tags: {}, history: {} } as unknown as Authoring;
beforeEach(() => {
  notice.mockReset();
  send.mockReset();
  send.mockResolvedValue({ ref: "beat.road-one" });
});

const NO_FLAGS: FlagsHere = {
  all: undefined,
  problem: null,
  busy: false,
  again: () => {},
  mark: () => {},
  prompt: async () => "",
};
function Shell(props: {
  pack?: ReturnType<typeof packWith>;
  bound?: StoredBinding;
  shared?: boolean;
  flags?: FlagsHere;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const json = props.pack ?? packWith();
  const bound = props.bound ?? binding();
  const [input] = useState(() => ({ json, bound }));
  const now = props.pack ? { json, bound } : input;
  const base = useMemo(() => sourceBasePackSchema.parse(now.json) as SourceBasePack, [now.json]);
  const rows = useMemo(() => buildRows({ mode: "base", base }), [base]);
  const [openedNow] = useState(() => openedAt(rows, NO_AUTHORING));
  const beats = beatsOf({ rows, bindings: [now.bound], pack: now.json, base: now.json });
  const beat = beats[0]?.beats[0];
  if (!beat) throw new Error("no beat");
  return (
    <>
      <div ref={setSlot} />
      <Desk
        packId="base"
        mode="base"
        beat={beat}
        binding={now.bound}
        style={{ text: "Painted, cold light.", from: "base" }}
        rows={rows}
        wall={wallOf({ rows, pack: now.json, base, story: false })}
        shared={() => props.shared ?? false}
        beats={beats}
        flags={props.flags ?? NO_FLAGS}
        played={usedBy(beats, rows)}
        busy={false}
        wrote={null}
        anchors={{}}
        slot={slot}
        toolRow={null}
        start={null}
        session={() => undefined}
        onPiece={() => {}}
        onDetails={() => {}}
        onBeat={() => {}}
        onTimeline={() => {}}
        send={send}
        settled={() => {}}
        onNotice={notice}
        ctx={{
          packId: "base",
          mode: "base",
          busy: false,
          rows,
          run: async (_, job) => {
            await job();
            return true;
          },
          afterWrite: () => {},
          notify: notice,
        }}
        opened={openedNow}
        authoring={NO_AUTHORING}
        saveEntry={async () => true}
        authoringOp={authoringOp}
        dropped={0}
      />
    </>
  );
}

const score = () => within(screen.getByRole("region", { name: "Timeline" }));
const tools = () => within(screen.getByRole("complementary", { name: "Tools" }));
const words = () => within(screen.getByRole("complementary", { name: "The beat" }));
const piece = (name: RegExp) => score().getByRole("button", { name });
const button = (name: string) => score().getByRole("button", { name }) as HTMLButtonElement;
const saves = () => screen.queryByRole("button", { name: "Save the beat" });
const clips = () =>
  [...screen.getByRole("region", { name: "Timeline" }).querySelectorAll("[data-clip]")].map((el) =>
    el.getAttribute("aria-label"),
  );
const open = async (props: Parameters<typeof Shell>[0] = {}) => {
  const view = render(<Shell {...props} />);
  // The recording's length is read first.
  await waitFor(() => expect(score().getByRole("button", { name: "Add layer" })).toBeTruthy());
  return view;
};
const sent = () => {
  const op = send.mock.lastCall?.[0];
  if (op?.op !== "beat.timeline" || op.timeline === null) throw new Error("no timeline was sent");
  return op as typeof op & { timeline: BeatTimeline };
};

it("shows an older beat as pieces over time, and looking at it changes nothing", async () => {
  await open();
  expect(clips()).toEqual([
    expect.stringMatching(/^Road, draft, 0\.0 to 3\.\d seconds$/),
    expect.stringMatching(/^Keep, draft/),
    expect.stringMatching(/^Hear the herald\., draft, 0\.0 to 3\.0 seconds$/),
    expect.stringMatching(/^Wind, final, 0\.0 to/),
  ]);
  fireEvent.click(piece(/^Hear the herald/));
  expect(tools().getByRole("heading", { name: "Hear the herald." })).toBeTruthy();
  fireEvent.click(piece(/^Wind/));
  expect(piece(/^Wind/).getAttribute("aria-pressed")).toBe("true");
  expect(saves()).toBeNull();
  expect(button("Undo").disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).filter((key) => key.includes("unsaved"))).toEqual([]);
});

it("shows a line's words to read, with whether they and the voice are ready", async () => {
  await open();
  const line = words().getByRole("button", { name: /^Hear the herald/ });
  expect(line.textContent).toContain("words approved");
  expect(line.textContent).toContain("voice draft");
  expect(words().getByText("The words are changed in the story.")).toBeTruthy();
  fireEvent.click(line);
  expect(tools().queryByRole("textbox")).toBeNull();
  expect(piece(/^Hear the herald/).getAttribute("aria-pressed")).toBe("true");
});

it("saves what happens for this beat, and a style for it or for every beat", async () => {
  await open();
  fireEvent.click(words().getByRole("button", { name: "Edit what happens" }));
  fireEvent.change(words().getByRole("textbox", { name: "What happens" }), {
    target: { value: "The herald waits." },
  });
  fireEvent.click(words().getByRole("button", { name: "Save" }));
  expect(send).toHaveBeenLastCalledWith(
    { op: "beat.words", binding: "road-one", context: "The herald waits." },
    { context: "" },
  );
  await waitFor(() => expect(words().queryByRole("textbox")).toBeNull());

  fireEvent.click(words().getByRole("button", { name: "Edit style" }));
  fireEvent.change(words().getByRole("textbox", { name: "Style" }), { target: { value: "Ink." } });
  fireEvent.click(words().getByRole("button", { name: "Save for this beat" }));
  // The beat has no style of its own yet, so nothing of its own is replaced.
  expect(send).toHaveBeenLastCalledWith(
    { op: "beat.words", binding: "road-one", style: "Ink." },
    { style: "" },
  );
  await waitFor(() => expect(words().queryByRole("textbox")).toBeNull());
  fireEvent.click(words().getByRole("button", { name: "Edit style" }));
  fireEvent.change(words().getByRole("textbox", { name: "Style" }), { target: { value: "Oil." } });
  fireEvent.click(words().getByRole("button", { name: "Save for every beat" }));
  expect(send).toHaveBeenLastCalledWith({ op: "pack.style", text: "Oil." }, "Painted, cold light.");
});

it("moves and trims by keyboard, in one undo step for a held key", async () => {
  await open();
  const wind = () => piece(/^Wind/);
  const before = wind().getAttribute("aria-label");
  fireEvent.click(wind());
  for (let i = 0; i < 5; i++) fireEvent.keyDown(wind(), { key: "ArrowRight", altKey: true });
  expect(wind().getAttribute("aria-label")).toMatch(/, 0\.5 to/);
  fireEvent.click(button("Undo"));
  expect(wind().getAttribute("aria-label")).toBe(before);
  fireEvent.keyDown(document.body, { key: "z", metaKey: true, shiftKey: true });
  expect(wind().getAttribute("aria-label")).toMatch(/, 0\.5 to/);
  fireEvent.keyDown(document.body, { key: "z", metaKey: true });
  expect(saves()).toBeNull();
});

it("splits at the playhead, removes, and brings the piece back", async () => {
  await open();
  fireEvent.click(piece(/^Wind/));
  const head = score().getByRole("slider", { name: "Playhead" });
  fireEvent.keyDown(head, { key: "Home" });
  fireEvent.keyDown(head, { key: "ArrowRight", shiftKey: true });
  fireEvent.click(button("Split"));
  expect(score().getAllByRole("button", { name: /^Wind/ })).toHaveLength(2);
  fireEvent.click(button("Remove"));
  expect(score().getAllByRole("button", { name: /^Wind/ })).toHaveLength(1);
  fireEvent.keyDown(piece(/^Keep/), { key: "Delete" });
  // Only the chosen piece goes.
  expect(piece(/^Keep/)).toBeTruthy();
  fireEvent.click(piece(/^Keep/));
  fireEvent.keyDown(piece(/^Keep/), { key: "Delete" });
  expect(score().queryByRole("button", { name: /^Keep/ })).toBeNull();
  fireEvent.click(button("Undo"));
  expect(piece(/^Keep/)).toBeTruthy();
});

it("adds a layer that plays nothing yet, and a line no beat has", async () => {
  await open();
  fireEvent.click(button("Add layer"));
  fireEvent.click(tools().getByRole("button", { name: /^Music/ }));
  expect(piece(/^New music, missing/).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button("Add a line to Dialogue"));
  const lines = tools().getAllByRole("button");
  expect(lines.map((line) => line.textContent)).toContain("The road is long.");
  expect(lines.map((line) => line.textContent)).not.toContain("Hear the herald.");
  fireEvent.click(tools().getByRole("button", { name: "The road is long." }));
  expect(piece(/^The road is…, missing/)).toBeTruthy();
  fireEvent.click(saves() as HTMLElement);
  const { timeline, pieces } = sent();
  expect(Object.values(pieces ?? {})).toEqual([{ type: "atomic", kind: "music" }]);
  expect(timeline.clips).toContainEqual(
    expect.objectContaining({ track: "dialogue", caption: "vo-2.caption", voice: "vo-2" }),
  );
});

it("changes the transition into a picture, and offers no crossfade on the first", async () => {
  await open();
  fireEvent.click(piece(/^Road/));
  fireEvent.click(tools().getByRole("button", { name: "Transition into this picture" }));
  const kinds = () =>
    within(tools().getByRole("radiogroup", { name: "Transition" }))
      .getAllByRole("radio")
      .map((item) => item.firstChild?.textContent);
  expect(kinds()).toEqual(["Cut", "Through black"]);
  fireEvent.click(score().getByRole("button", { name: /^Crossfade into Keep/ }));
  expect(kinds()).toEqual(["Cut", "Crossfade", "Through black", "Flash", "Wipe"]);
  fireEvent.click(tools().getByRole("radio", { name: /^Wipe/ }));
  expect(score().getByRole("button", { name: /^Wipe into Keep/ })).toBeTruthy();
});

it("adds a movement to a picture that has none", async () => {
  await open();
  fireEvent.click(piece(/^Road/));
  fireEvent.click(tools().getByRole("button", { name: "Add a movement" }));
  fireEvent.click(tools().getByRole("radio", { name: "Push in" }));
  expect(piece(/^Push in/)).toBeTruthy();
});

it("shows how far the ground and what stands on it go, with nothing to change there", async () => {
  const image = (name: string, more: Record<string, unknown>) => ({
    name,
    file: `img/${name}.webp`,
    ...more,
  });
  const stack = [
    image("Sky", { travel: 0.02 }),
    image("Ground", { ground: { top: 0.5, far: 0.04, near: 0.24 } }),
    image("Trees", { foot: 0.75 }),
  ];
  await open({ pack: packWith({ road: { ...atomic("image", "img/road.webp"), stack } }) });
  fireEvent.click(piece(/^Road/));
  fireEvent.click(tools().getByRole("button", { name: "Add a movement" }));
  const row = (name: string) => tools().getByText(name).parentElement as HTMLElement;
  expect(within(row("Sky")).getAllByRole("button")).toHaveLength(2);
  for (const [name, says, travel] of [
    ["Ground", "The ground, at its nearest", "24%"],
    ["Trees", "Stands on the ground", "14%"],
  ] as const) {
    expect(row(name).textContent).toContain(says);
    expect(row(name).textContent).toContain(travel);
    expect(within(row(name)).queryByRole("button")).toBeNull();
  }
});

it("stops an image at the furthest it can travel, and says that its edge would show", async () => {
  const stack = [
    { name: "Sky", file: "img/sky.webp", travel: 0.02 },
    { name: "Mist", file: "img/mist.webp", travel: 0.2, drift: 0.1 },
    { name: "Gate", file: "img/gate.webp", travel: 0.3 },
  ];
  await open({ pack: packWith({ road: { ...atomic("image", "img/road.webp"), stack } }) });
  fireEvent.click(piece(/^Road/));
  fireEvent.click(tools().getByRole("button", { name: "Add a movement" }));
  const says = "The most it can go. Further, its edge would show.";
  const row = (name: string) => tools().getByText(name).parentElement as HTMLElement;
  expect(tools().queryByText(says)).toBeNull();
  // One that drifts by itself has less to spare.
  for (const [name, most] of [
    ["Gate", 0.35],
    ["Mist", 0.25],
  ] as const) {
    for (let n = 0; n < 5; n++)
      fireEvent.click(tools().getByRole("button", { name: `More ${name}` }));
    expect(row(name).textContent).toContain(says);
    expect(row(name).textContent).toContain(`${Math.round(most * 100)}%`);
  }
  expect(tools().getAllByText(says)).toHaveLength(2);
  for (let n = 0; n < 3; n++) fireEvent.click(tools().getByRole("button", { name: "Less Sky" }));
  fireEvent.click(saves() as HTMLElement);
  expect(sent().timeline.clips).toContainEqual(
    expect.objectContaining({ track: "camera", travel: [0, 0.25, 0.35] }),
  );
});

it("saves with what the beat was when it was opened, and then has nothing left to save", async () => {
  await open();
  fireEvent.click(piece(/^Wind/));
  fireEvent.click(tools().getByRole("button", { name: "More fades in" }));
  fireEvent.click(saves() as HTMLElement);
  const op = sent();
  expect(op).toMatchObject({ binding: "road-one", ref: "opening", pieces: {} });
  const opened = send.mock.lastCall?.[1] as { refs: string[]; values: Record<string, unknown> };
  expect(opened.refs).toEqual(["opening"]);
  expect(Object.keys(opened.values)).toEqual(
    expect.arrayContaining(["opening", "say", "road", "keep", "wind", "vo-1"]),
  );
  await waitFor(() => expect(saves()).toBeNull());
  // Undo past the save sends the older beat's own name back.
  fireEvent.click(button("Undo"));
  fireEvent.click(saves() as HTMLElement);
  expect(send.mock.lastCall?.[0]).toMatchObject({ timeline: null, restore: "opening" });
});

it("keeps the author's copy when a save is refused", async () => {
  send.mockResolvedValue(false);
  await open();
  fireEvent.click(piece(/^Keep/));
  fireEvent.click(button("Remove"));
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(saves()).toBeTruthy();
  expect(score().queryByRole("button", { name: /^Keep/ })).toBeNull();
});

it("brings a copy back after a reload with what it began from, not what the pack holds now", async () => {
  const first = await open();
  fireEvent.click(piece(/^Keep/));
  fireEvent.click(button("Remove"));
  await waitFor(() =>
    expect(Object.keys(localStorage).some((key) => key.includes("unsaved"))).toBe(true),
  );
  const copies = { ...localStorage };
  first.unmount();
  // A crash does not clean up after itself.
  for (const [key, value] of Object.entries(copies)) localStorage.setItem(key, value);
  // Meanwhile another window changed the beat.
  const changed = packWith({
    opening: { type: "chain", ambient: "wind", steps: [{ ref: "say" }, { ref: "road" }] },
  });
  await open({ pack: changed });
  const offer = await screen.findByRole("region", { name: "Unsaved work" });
  fireEvent.click(within(offer).getByRole("button", { name: "Restore" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save the beat" }));
  const opened = send.mock.lastCall?.[1] as { values: Record<string, unknown> };
  expect(opened.values.opening).toMatchObject(packWith().assets.opening);
});

it("follows a clean beat that changed elsewhere, and leaves an edited one alone", async () => {
  const view = await open({ pack: packWith() });
  const shorter = packWith({ opening: { type: "chain", steps: [{ ref: "road" }] } });
  view.rerender(<Shell pack={shorter} />);
  await waitFor(() => expect(clips()).toHaveLength(1));
  view.rerender(<Shell pack={packWith()} />);
  await waitFor(() => expect(clips()).toHaveLength(4));
  fireEvent.click(piece(/^Wind/));
  fireEvent.click(button("Remove"));
  view.rerender(<Shell pack={shorter} />);
  expect(clips()).toHaveLength(3);
});

it("opens each one of a beat that has several, and edits only that one", async () => {
  await open({ bound: binding(["opening", "keep"]) });
  fireEvent.change(score().getByRole("combobox", { name: "Which one of this beat" }), {
    target: { value: "1" },
  });
  expect(clips()).toEqual([expect.stringMatching(/^Keep/)]);
  fireEvent.click(piece(/^Keep/));
  fireEvent.click(tools().getByRole("button", { name: "Add a movement" }));
  fireEvent.click(saves() as HTMLElement);
  expect(sent().ref).toBe("keep");
});

it("writes into the list a beat draws from", async () => {
  await open({
    pack: packWith({ any: { type: "pool", refs: ["keep", "road"] } }),
    bound: binding(["any"]),
  });
  fireEvent.click(piece(/^Keep/));
  fireEvent.click(tools().getByRole("button", { name: "Add a movement" }));
  fireEvent.click(saves() as HTMLElement);
  expect(sent()).toMatchObject({ ref: "keep", pool: "any" });
});

it("lists what is left, missing first, and opens each piece", async () => {
  await open();
  fireEvent.click(button("Add layer"));
  fireEvent.click(tools().getByRole("button", { name: /^Sound effects/ }));
  fireEvent.click(screen.getByRole("button", { name: /^What's left/ }));
  const left = tools().getAllByRole("button");
  expect(left[0]?.textContent).toMatch(/^New effect.*Missing$/);
  expect(left.map((item) => item.textContent).join()).not.toContain("Wind");
  fireEvent.click(left[0] as HTMLElement);
  expect(piece(/^New effect/).getAttribute("aria-pressed")).toBe("true");
});

it("resizes a panel by keyboard and keeps its size on this computer", async () => {
  const first = await open();
  const grip = () => screen.getByRole("separator", { name: "Resize the beat panel" });
  fireEvent.keyDown(grip(), { key: "ArrowRight" });
  expect(grip().getAttribute("aria-valuenow")).toBe("310");
  for (let i = 0; i < 40; i++) fireEvent.keyDown(grip(), { key: "ArrowRight" });
  expect(grip().getAttribute("aria-valuenow")).toBe("520");
  first.unmount();
  await open();
  expect(grip().getAttribute("aria-valuenow")).toBe("520");
  expect(send).not.toHaveBeenCalled();
});

it("still has the undo to save when the author undid while a save was running", async () => {
  let finish: (value: { ref: string }) => void = () => {};
  send.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await open();
  fireEvent.click(piece(/^Keep/));
  fireEvent.click(button("Remove"));
  fireEvent.click(saves() as HTMLElement);
  fireEvent.click(button("Undo"));
  finish({ ref: "beat.road-one" });
  await waitFor(() => expect(saves()).toBeTruthy());
  expect(piece(/^Keep/)).toBeTruthy();
});

const tv = () => screen.getByRole("region", { name: "The TV" });
const playhead = () => score().getByRole("slider", { name: "Playhead" });

it("shows on the TV what the beat shows at the playhead", async () => {
  await open();
  const seen = () =>
    [...tv().querySelectorAll<HTMLElement>(".stage-picture")]
      .filter((el) => el.style.opacity !== "0")
      .map((el) => el.dataset.assetId);
  fireEvent.click(piece(/^Hear the herald/));
  expect(seen()).toEqual(["road"]);
  fireEvent.keyDown(playhead(), { key: "End" });
  expect(seen()).toEqual(["keep"]);
  expect(within(tv()).queryByText("Hear the herald.")).toBeNull();
  fireEvent.keyDown(playhead(), { key: "Home" });
  expect(seen()).toEqual(["road"]);
  expect(notice).not.toHaveBeenCalled();
});

it("keeps the speaker on the TV after the line, until somebody else speaks", async () => {
  await open({
    pack: packWith({
      say: {
        type: "composite",
        layers: { backdrop: "road", voice: "vo-1", speaker: { character: "sage" } },
      },
    }),
  });
  const face = () => tv().querySelector(".stage-portrait");
  fireEvent.keyDown(playhead(), { key: "Home" });
  expect(face()).toBeTruthy();
  fireEvent.keyDown(playhead(), { key: "End" });
  expect(within(tv()).queryByText("Hear the herald.")).toBeNull();
  expect(face()).toBeTruthy();
});

it("says a piece is missing on the desk, not as an error, and reports a broken file", async () => {
  await open({ pack: packWith({ keep: atomic("image") }) });
  expect(notice).not.toHaveBeenCalled();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fireEvent.click(piece(/^Hear the herald/));
  fireEvent.error(tv().querySelector(".stage-picture img") as HTMLElement);
  expect(notice).toHaveBeenCalledWith({
    code: "GF_STAGE",
    message: expect.stringContaining("STAGE_PICTURE"),
  });
});

it("brings unsaved words back after a reload, for what happens and for the style", async () => {
  const first = await open();
  fireEvent.click(words().getByRole("button", { name: "Edit what happens" }));
  fireEvent.change(words().getByRole("textbox", { name: "What happens" }), {
    target: { value: "The herald waits." },
  });
  fireEvent.click(words().getByRole("button", { name: "Edit style" }));
  fireEvent.change(words().getByRole("textbox", { name: "Style" }), { target: { value: "Ink." } });
  await waitFor(() =>
    expect(Object.values({ ...localStorage }).some((kept) => kept.includes("Ink."))).toBe(true),
  );
  const copies = { ...localStorage };
  first.unmount();
  // A crash does not clean up after itself.
  for (const [key, value] of Object.entries(copies)) localStorage.setItem(key, value);
  await open();
  const offer = await screen.findByRole("region", { name: "Unsaved work" });
  fireEvent.click(within(offer).getByRole("button", { name: "Restore" }));
  const box = (name: string) => words().getByRole("textbox", { name }) as HTMLTextAreaElement;
  await waitFor(() => expect(box("What happens").value).toBe("The herald waits."));
  expect(box("Style").value).toBe("Ink.");
  expect(send).not.toHaveBeenCalled();
});

it("says at the piece what the pack's rules refuse about it", async () => {
  await open({
    pack: packWith({
      opening: {
        type: "timeline",
        durationMs: 4000,
        clips: [
          {
            id: "p",
            track: "picture",
            ref: "road",
            startMs: 0,
            durationMs: 4000,
            in: { kind: "crossfade", durationMs: 400 },
          },
        ],
      },
    }),
  });
  fireEvent.click(piece(/^Road/));
  expect(tools().getByRole("alert").textContent).toBe(
    "This piece starts with a crossfade, and no picture comes before it.",
  );
});

const add = (track: RegExp) => {
  fireEvent.click(button("Add layer"));
  fireEvent.click(tools().getByRole("button", { name: track }));
};
/** The pack once the desk's last save is in it. */
const packAfter = (ref: string, change: Record<string, unknown> = {}) => {
  const { timeline, pieces } = sent();
  return packWith({ ...pieces, [ref]: timeline, ...change });
};

it("sends a new piece once, and then calls it what the pack does", async () => {
  const view = await open({ pack: packWith() });
  add(/^Music/);
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(saves()).toBeNull());
  const [id] = Object.keys(sent().pieces ?? {});
  if (!id) throw new Error("no piece");
  // Saved again before the page brings the pack: the piece is there already.
  fireEvent.click(tools().getByRole("button", { name: "More fades in" }));
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(saves()).toBeNull());
  expect(sent().pieces).toEqual({});

  const pack = packAfter("beat.road-one", {
    [id]: atomic("music", "snd/drums.m4a"),
  });
  view.rerender(<Shell pack={pack} bound={binding(["beat.road-one"])} />);
  await waitFor(() => expect(clips().join()).toMatch(/Road One, music, draft/));
  fireEvent.click(tools().getByRole("button", { name: "More fades in" }));
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(saves()).toBeNull());
  expect(sent()).toMatchObject({ ref: "beat.road-one", pieces: {} });
});

it("gives a recorded line that is added the length of its recording", async () => {
  takes = { "long-line": 9 };
  await open({ pack: packWith({ "vo-2": atomic("voice", "vo/long-line.m4a") }) });
  fireEvent.click(button("Add a line to Dialogue"));
  fireEvent.click(tools().getByRole("button", { name: "The road is long." }));
  await waitFor(() => expect(piece(/^The road is/)).toBeTruthy());
  expect(tools().getByText("9.0 s long, from the recording.")).toBeTruthy();
  fireEvent.click(saves() as HTMLElement);
  expect(sent().timeline.clips).toContainEqual(
    expect.objectContaining({ voice: "vo-2", durationMs: 9000 }),
  );
});

const lineOnly = {
  type: "timeline",
  durationMs: 6000,
  clips: [
    { id: "p", track: "picture", ref: "road", startMs: 0, durationMs: 6000 },
    {
      id: "l",
      track: "dialogue",
      caption: "vo-1.caption",
      voice: "vo-1",
      startMs: 0,
      durationMs: 3000,
    },
  ],
};

it("gives a line the length of a new recording, as one step to undo", async () => {
  takes = { "second-take": 5 };
  const view = await open({ pack: packWith({ opening: lineOnly }) });
  expect(clips()).toContainEqual(expect.stringMatching(/^Hear the herald.* 0\.0 to 3\.0/));
  view.rerender(
    <Shell pack={packWith({ opening: lineOnly, "vo-1": atomic("voice", "vo/second-take.m4a") })} />,
  );
  await waitFor(() =>
    expect(clips()).toContainEqual(expect.stringMatching(/^Hear the herald.* 0\.0 to 5\.0/)),
  );
  expect(screen.getByText(/is now as long as its new recording/)).toBeTruthy();
  fireEvent.click(button("Undo"));
  expect(clips()).toContainEqual(expect.stringMatching(/^Hear the herald.* 0\.0 to 3\.0/));
  expect(saves()).toBeNull();
  // It does not fit it again on its own, and says both lengths.
  fireEvent.click(piece(/^Hear the herald/));
  expect(tools().getByText("3.0 s long. The recording is 5.0 s.")).toBeTruthy();
  fireEvent.click(tools().getByRole("button", { name: "Make it as long as the recording" }));
  expect(tools().getByText("5.0 s long, from the recording.")).toBeTruthy();
});

it("says that a length is a guess when the recording cannot be read", async () => {
  takes = { "broken-take": null };
  vi.spyOn(console, "error").mockImplementation(() => {});
  await open({
    pack: packWith({ opening: lineOnly, "vo-1": atomic("voice", "vo/broken-take.m4a") }),
  });
  fireEvent.click(piece(/^Hear the herald/));
  await waitFor(() => expect(tools().getByText(/The length is a guess/)).toBeTruthy());
});

const EMPTY = { type: "pool", mode: "random", refs: [] };

it("puts the first piece into the beat's own empty list, and undo empties it", async () => {
  const view = await open({ pack: packWith({ none: EMPTY }), bound: binding(["none"]) });
  add(/^Music/);
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(saves()).toBeNull());
  expect(sent()).toMatchObject({ ref: undefined, pool: "none" });
  const filled = { none: { ...EMPTY, refs: ["beat.road-one"] } };
  view.rerender(<Shell pack={packAfter("beat.road-one", filled)} bound={binding(["none"])} />);
  fireEvent.click(button("Undo"));
  fireEvent.click(saves() as HTMLElement);
  expect(send.mock.lastCall?.[0]).toMatchObject({
    ref: "beat.road-one",
    pool: "none",
    timeline: null,
    restore: null,
  });
});

it("leaves an empty list that others draw from alone, and plays in place of it", async () => {
  await open({ pack: packWith({ none: EMPTY }), bound: binding(["none"]), shared: true });
  add(/^Music/);
  fireEvent.click(saves() as HTMLElement);
  await waitFor(() => expect(saves()).toBeNull());
  expect(sent()).toMatchObject({ ref: "none", pool: undefined });
  fireEvent.click(button("Undo"));
  fireEvent.click(saves() as HTMLElement);
  expect(send.mock.lastCall?.[0]).toMatchObject({ timeline: null, restore: "none" });
});

it("adds a foe layer, looks at it in other rooms, and saves only the layer (#1435)", async () => {
  const pack = packWith({
    "bd.tomb": atomic("image", "img/tomb.webp"),
    "foe.wight": atomic("image", "img/wight.webp"),
  });
  const view = await open({ pack });
  const tv = () => view.container.querySelector(".tv");
  const onTv = () => tv()?.querySelector(".stage-picture")?.getAttribute("data-asset-id");
  const foeOnTv = () => tv()?.querySelector("[data-foe-asset]")?.getAttribute("data-foe-asset");
  const pick = (label: string, value: string) =>
    fireEvent.change(tools().getByRole("combobox", { name: label }), { target: { value } });
  fireEvent.click(piece(/^Road/));
  expect(foeOnTv()).toBeUndefined();
  fireEvent.click(button("Add layer"));
  fireEvent.click(tools().getByRole("button", { name: /^Foe/ }));
  expect(tools().getByRole("region", { name: "Foe layer: Road" })).toBeTruthy();
  expect(piece(/^Road.*a foe stands in it/)).toBeTruthy();
  expect(foeOnTv()).toBe("stand-in foe");

  // Looking around makes no step to undo.
  fireEvent.click(button("Undo"));
  expect(foeOnTv()).toBeUndefined();
  fireEvent.click(button("Redo"));
  expect(button("Redo").disabled).toBe(true);
  pick("Foe on the TV", "foe.wight");
  pick("Room on the TV", "bd.tomb");
  expect([onTv(), foeOnTv()]).toEqual(["bd.tomb", "foe.wight"]);
  pick("Room on the TV", "stand-in cave");
  expect(onTv()).toBe("stand-in cave");

  // An edit while another room shows is the beat's own.
  fireEvent.change(tools().getByRole("slider", { name: /^Height/ }), { target: { value: "0.5" } });
  expect(tools().getByRole("region", { name: "Foe layer: Road" })).toBeTruthy();
  expect(onTv()).toBe("stand-in cave");
  fireEvent.click(tools().getByRole("button", { name: "Move it on the TV" }));
  fireEvent.keyDown(screen.getByRole("button", { name: /^The foe's feet/ }), { key: "ArrowLeft" });
  fireEvent.click(tools().getByRole("button", { name: "On it" }));

  fireEvent.click(tools().getByRole("button", { name: "Back to the picture" }));
  expect(onTv()).toBe("road");
  expect(screen.queryByRole("button", { name: /^The foe's feet/ })).toBeNull();
  fireEvent.click(saves() as HTMLElement);
  const { timeline, pieces } = sent();
  expect(timeline.clips.find((clip) => clip.track === "picture")).toMatchObject({
    ref: "road",
    foeSlot: {
      anchor: { x: 0.49, y: 0.88 },
      scale: 0.5,
      tint: { color: "#1c2838", strength: 0.35, brightness: 1, contrast: 1 },
    },
  });
  expect(pieces).toEqual({});
  expect(JSON.stringify(timeline)).not.toMatch(/stand-in|wight|bd\.tomb/);
  expect(notice).not.toHaveBeenCalled();
});

it("takes off the foe layer and not its picture", async () => {
  await open();
  fireEvent.click(piece(/^Road/));
  fireEvent.click(tools().getByRole("button", { name: "Add a foe layer" }));
  const room = () => tools().getByRole("combobox", { name: "Room on the TV" });
  fireEvent.change(room(), { target: { value: "stand-in cave" } });
  fireEvent.click(tools().getByRole("button", { name: "Move it on the TV" }));
  fireEvent.click(button("Remove"));
  expect(piece(/^Road/).getAttribute("aria-label")).not.toContain("foe");
  // What was looked at is gone too, whether the layer is brought back or added again.
  const handles = () => screen.queryByRole("button", { name: /^The foe's feet/ });
  fireEvent.click(button("Undo"));
  expect(handles()).toBeNull();
  fireEvent.click(button("Redo"));
  fireEvent.click(tools().getByRole("button", { name: "Add a foe layer" }));
  expect(room()).toHaveProperty("value", "");
  expect(handles()).toBeNull();
  fireEvent.click(tools().getByRole("button", { name: "Take the foe layer off" }));
  expect(tools().getByRole("button", { name: "Add a foe layer" })).toBeTruthy();
});

it("opens a foe layer once its picture has come in from black", async () => {
  await open({
    pack: packWith({
      opening: {
        type: "timeline",
        durationMs: 9000,
        clips: [
          {
            id: "p",
            track: "picture",
            ref: "road",
            startMs: 0,
            durationMs: 9000,
            in: { kind: "through-black", durationMs: 1000 },
          },
        ],
      },
    }),
  });
  const head = () =>
    Number(score().getByRole("slider", { name: "Playhead" }).getAttribute("aria-valuenow"));
  const home = () =>
    fireEvent.keyDown(score().getByRole("slider", { name: "Playhead" }), { key: "Home" });
  expect(head()).toBe(0);
  fireEvent.click(tools().getByRole("button", { name: "Add a foe layer" }));
  expect(head()).toBe(1000);
  home();
  expect(head()).toBe(0);
  fireEvent.click(tools().getByRole("button", { name: "Move it on the TV" }));
  expect(head()).toBe(1000);
});

it("stays in a picture that ends the moment it has come in", async () => {
  const picture = (id: string, startMs: number, durationMs: number) => ({
    id,
    track: "picture" as const,
    ref: "road",
    startMs,
    durationMs,
  });
  await open({
    pack: packWith({
      opening: {
        type: "timeline",
        durationMs: 9000,
        clips: [
          { ...picture("p", 0, 1000), in: { kind: "through-black", durationMs: 1000 } },
          picture("q", 1000, 8000),
        ],
      },
    }),
  });
  const playhead = () => score().getByRole("slider", { name: "Playhead" });
  const handles = () => screen.queryByRole("button", { name: /^The foe's feet/ });
  fireEvent.click(tools().getByRole("button", { name: "Add a foe layer" }));
  expect(playhead().getAttribute("aria-valuenow")).toBe("999");
  fireEvent.click(tools().getByRole("button", { name: "Move it on the TV" }));
  expect(handles()).toBeTruthy();
  fireEvent.click(tools().getByRole("button", { name: "Done" }));
  fireEvent.keyDown(playhead(), { key: "End" });
  fireEvent.click(tools().getByRole("button", { name: "Move it on the TV" }));
  expect(playhead().getAttribute("aria-valuenow")).toBe("999");
  expect(handles()).toBeTruthy();
});
