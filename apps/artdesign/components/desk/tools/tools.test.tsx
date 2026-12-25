// @vitest-environment jsdom
// Make and Takes on the desk (#1301): what the author sees when a prompt is copied, a block is pasted or
// a take is chosen, and when the browser or the server says no.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Row } from "../../../lib/rows.ts";
import type { StudioContext } from "../../studio-context.ts";
import { Make, type Making } from "./Make.tsx";
import { Takes } from "./Takes.tsx";
import type { Pictures } from "./usePictures.ts";

const none: Pictures = {
  look: null,
  failed: "",
  looking: false,
  came: 0,
  refresh: async () => {},
};
type Body = Record<string, unknown>;
let answers: Record<string, (body: Body) => unknown>;
let asked: Body[];
const refusal = (code: string, message: string) =>
  Response.json({ error: { code, message } }, { status: 422 });
let written: string[];
let clipboard: string | null;

beforeEach(() => {
  asked = [];
  written = [];
  clipboard = "";
  answers = {
    offer: () => [
      { key: "mine", name: "Road", small: "/s", full: "/f", may: true, ticked: true, why: "CC0" },
      {
        key: "theirs",
        name: "Well",
        small: "/s",
        full: "/f",
        may: false,
        ticked: false,
        why: "Its licence is CC-BY 4.0.",
      },
    ],
    old: () => [],
    state: () => ({ unlinked: [] }),
    copy: () => ({ run: "r".repeat(20), prompt: "/beat-make\nRun: r" }),
    read: () => ({ prompt: "the prompt" }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, { body }: RequestInit) => {
      const sent: Body =
        body instanceof FormData
          ? { action: "bring", ...Object.fromEntries(body) }
          : JSON.parse(String(body));
      asked.push(sent);
      const answer = answers[String(sent.action)]?.(sent) ?? {};
      return answer instanceof Response ? answer : Response.json(answer);
    }),
  );
  vi.stubGlobal("ClipboardItem", undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        if (clipboard === null) throw new Error("NotAllowedError");
        written.push(text);
      },
      readText: async () => {
        if (clipboard === null) throw new Error("NotAllowedError");
        return clipboard;
      },
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Shell(props: { track?: "picture" | "music"; drawn?: boolean }) {
  const [making, setMaking] = useState<Making>({});
  return (
    <Make
      pack="base"
      beat="road"
      clip="c1"
      track={props.track ?? "music"}
      name="Low cello"
      saved="A cello"
      drawn={props.drawn ?? false}
      version={0}
      making={making}
      set={setMaking}
      busy={false}
      unsaved={false}
      saveWords={undefined}
      onTakes={() => {}}
      row="assets:keep"
      pictures={none}
    />
  );
}
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const last = (action: string) => asked.filter((body) => body.action === action).at(-1);

it("sends only what is ticked, and a copyrighted picture cannot be", async () => {
  render(<Shell />);
  const theirs = (await screen.findByRole("checkbox", { name: /Well/ })) as HTMLInputElement;
  expect(theirs.disabled).toBe(true);
  expect(theirs.checked).toBe(false);
  expect(screen.getByText("Its licence is CC-BY 4.0.")).toBeTruthy();
  press(/Copy the prompt/);
  await waitFor(() => expect(written).toEqual(["/beat-make\nRun: r"]));
  expect(last("copy")).toMatchObject({ files: ["mine"], where: "t3", want: "A cello" });
  fireEvent.click(screen.getByRole("checkbox", { name: /Road/ }));
  press(/Copy the prompt/);
  await waitFor(() => expect(last("copy")).toMatchObject({ files: [] }));
});

it("shows the prompt and a box to paste in when the browser refuses", async () => {
  clipboard = null;
  render(<Shell />);
  press(/Copy the prompt/);
  const shown = (await screen.findByLabelText("The prompt")) as HTMLTextAreaElement;
  expect(shown.value).toContain("/beat-make");
  answers.paste = () => [
    { name: "Low cello", why: "music-2.wav is not in the results folder." },
    { name: "Low cello", again: true },
  ];
  press(/Paste takes/);
  fireEvent.change(await screen.findByLabelText("Paste the block here"), {
    target: { value: "the block" },
  });
  expect(await screen.findByText(/music-2.wav is not in the results folder/)).toBeTruthy();
  expect(screen.getByText(/It is here already/)).toBeTruthy();
  expect(last("paste")).toMatchObject({ text: "the block" });
});

it("says why a whole block is refused", async () => {
  clipboard = "nonsense";
  answers.paste = () => refusal("GF_PASTE", "There is no block of takes in this.");
  render(<Shell />);
  press(/Paste takes/);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "There is no block of takes in this.",
  );
});

it("brings a file in by hand, with the prompt it answers", async () => {
  answers.bring = () => ({ id: "t", width: 0, height: 0, sound: "mp3" });
  render(<Shell />);
  fireEvent.click(screen.getByRole("radio", { name: /by hand/ }));
  press(/Copy the prompt/);
  await waitFor(() => expect(written).toHaveLength(1));
  const file = new File(["x"], "song.mp3");
  fireEvent.change(screen.getByLabelText("Choose the recording"), { target: { files: [file] } });
  expect(await screen.findByText(/Kept\. A recording/)).toBeTruthy();
  expect(last("bring")).toMatchObject({ run: "r".repeat(20), clip: "c1" });
});

it("offers a stack only once there is a picture, and only by hand for a new one", async () => {
  const { unmount } = render(<Shell track="picture" />);
  const stack = () => screen.getByRole("button", { name: "Stack of 3" }) as HTMLButtonElement;
  expect(stack().disabled).toBe(true);
  expect((screen.getByRole("radio", { name: /T3, on Codex/ }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  unmount();
  answers.offer = () => [
    {
      key: "own",
      name: "Road",
      small: "/s",
      full: "/f",
      may: true,
      ticked: false,
      needed: true,
      why: "?",
    },
  ];
  render(<Shell track="picture" drawn />);
  fireEvent.click(stack());
  expect(await screen.findByText("A stack is cut from the picture, so tick it.")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByLabelText("Back"), { target: { value: "Sky" } });
  press(/Copy the prompt/);
  await waitFor(() =>
    expect(last("copy")).toMatchObject({
      files: ["own"],
      where: "t3",
      stack: [{ name: "Sky" }, { name: "Middle" }, { name: "Front" }],
    }),
  );
});

const row = (value: object, status: "draft" | "final"): Row =>
  ({
    key: "assets:road",
    id: "road",
    name: "Road",
    section: "assets",
    kind: "atomic",
    detail: "image",
    status,
    media: { type: "image", pack: "base", file: "a.png" },
    value,
    editPath: ["assets", "road"],
    readOnly: false,
  }) as unknown as Row;
const candidate = {
  id: "11111111-1111-4111-8111-111111111111",
  pack: "base",
  row: "assets:road",
  source: "x.png",
  width: 800,
  height: 450,
  created: "2026-12-24",
  size: 1,
  revision: null,
  missing: false,
};
const context = (over: Partial<StudioContext> = {}): StudioContext => ({
  packId: "base",
  mode: "base",
  busy: false,
  rows: [],
  revisions: { "assets:road": "rev" },
  run: async (_, job) => {
    await job();
    return true;
  },
  afterWrite: () => {},
  notify: () => {},
  ...over,
});

it("uses a take in either pack, says when it is small, and asks before a final one", async () => {
  answers.list = () => [candidate];
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  const value = { type: "atomic", kind: "image", file: "a.png", status: "final" };
  render(
    <Takes
      ctx={context()}
      row={row(value, "final")}
      name="Road"
      saveEntry={async () => true}
      onMake={undefined}
      pictures={none}
      nameOf={(who) => who}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Take 1/ }));
  expect(screen.getByText("800 × 450, smaller than the TV's 1920 × 1080")).toBeTruthy();
  press(/Use as draft/);
  await waitFor(() =>
    expect(last("adopt")).toMatchObject({ id: candidate.id, expected: value, final: true }),
  );
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Road is final."));
});

it("approves only what was seen: the painting and every image over it", async () => {
  answers.list = () => [];
  const stack = [
    { name: "Sky", file: "1.png", travel: 0 },
    { name: "Trees", file: "2.png", travel: 0.2 },
  ];
  const { container } = render(
    <Takes
      ctx={context()}
      row={row({ type: "atomic", kind: "image", file: "a.png", status: "draft", stack }, "draft")}
      name="Road"
      saveEntry={async () => true}
      onMake={undefined}
      pictures={none}
      nameOf={(who) => who}
    />,
  );
  const approve = (await screen.findByRole("button", {
    name: "Approve as final",
  })) as HTMLButtonElement;
  const images = [...container.querySelectorAll<HTMLImageElement>(".stack-proof img")];
  expect(images).toHaveLength(3);
  for (const image of images) {
    expect(approve.disabled).toBe(true);
    Object.defineProperty(image, "complete", { value: true });
    Object.defineProperty(image, "naturalWidth", { value: 1920 });
    fireEvent.load(image);
  }
  expect(approve.disabled).toBe(false);
  expect(screen.getByRole("button", { name: "Back to one flat image" })).toBeTruthy();
});
