// @vitest-environment jsdom
// The Publish button (#1358): the newest version on open, the list, the questions, and what went wrong.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Row } from "../lib/rows.ts";
import type { CheckRun, PublishResult, Question, SyncState } from "../lib/sync-state.ts";
import { CHECK_EVERY, Publish } from "./Publish.tsx";

const state = (more: Partial<SyncState> = {}): SyncState => ({
  pack: "base",
  changes: [],
  leftOut: [],
  seen: "a.b",
  waiting: 0,
  moved: false,
  unmarked: [],
  trouble: null,
  baseChanges: 0,
  ...more,
});
const three: SyncState["changes"] = [
  { key: "assets:welcome", what: "changed" },
  { key: "assets:door", what: "changed", mark: "final" },
  { key: "assets:well", what: "new", mark: "unmarked" },
];
let answers: {
  open: () => SyncState;
  look: () => SyncState;
  publish: () => Response;
  check: () => CheckRun;
};
let sent: { url: string; body: Record<string, unknown> }[];
beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  answers = {
    open: () => state(),
    look: () => answers.open(),
    publish: () => Response.json({ outcome: "published", questions: [], state: state() }),
    check: () => ({ state: "passed", url: "https://github.com/x/y/actions" }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      sent.push({ url, body });
      if (url.startsWith("/api/sync/check")) return Response.json(answers.check());
      if (url === "/api/sync")
        return Response.json(body.action === "look" ? answers.look() : answers.open());
      return answers.publish();
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const later = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
const titles = new Map([["assets:door", "The oak door"]]);
const onMoved = vi.fn();
const page = (rows: Row[] = [], pack = "base") => (
  <Publish pack={pack} rows={rows} titles={titles} onMoved={onMoved} />
);
const button = () => screen.getByRole("button", { name: /^Publish/, expanded: undefined });
const open = async () => {
  fireEvent.click(document.querySelector(".head-button") as HTMLElement);
  await later();
  return within(screen.getByRole("dialog", { name: "Publish" }));
};
const go = async (name: RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await later();
};

it("asks once for the newest version, and shows the page again when it came", async () => {
  answers.open = () => state({ moved: true });
  render(page());
  await later();
  expect(sent[0]).toEqual({ url: "/api/sync", body: { pack: "base", action: "open" } });
  expect(sent.filter(({ url }) => url === "/api/sync")).toHaveLength(1);
  expect(onMoved).toHaveBeenCalledOnce();
  expect(button().textContent).toBe("PublishUp to date");
});

it("lists what is not published, with what needs the author first, and publishes just that", async () => {
  answers.open = () => state({ changes: three, waiting: 1, leftOut: [".DS_Store"] });
  render(page());
  await later();
  expect(button().textContent).toBe("Publish3 changes");
  const panel = await open();
  expect(panel.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "WellNew, no status",
    "The oak doorChanged, now final",
    "WelcomeChanged",
  ]);
  expect(panel.getByText(/newer version is on GitHub/).textContent).toContain("brings it together");
  expect(panel.getByText("1 other file will not be published")).toBeTruthy();
  await go(/^Publish 3 changes$/);
  expect(sent.find(({ url }) => url === "/api/publish")?.body).toEqual({
    pack: "base",
    confirm: "publish",
    seen: "a.b",
    choices: {},
  });
  expect(screen.getByRole("status").textContent).toContain("Published.");
});

it("looks again after a save, without asking GitHub", async () => {
  const view = render(page());
  await later();
  answers.look = () => state({ changes: three.slice(0, 1) });
  view.rerender(page([]));
  await later();
  expect(sent.at(-1)).toEqual({ url: "/api/sync", body: { pack: "base", action: "look" } });
  expect(button().textContent).toBe("Publish1 change");
});

it("asks which version to keep, and sends the ones that were shown", async () => {
  const question: Question = {
    key: "assets:door",
    pieces: ["assets:door"],
    mine: { id: "m1", value: { file: "a.png", status: "final" }, commit: "c1", files: ["a.png"] },
    theirs: { id: "t1", value: null, commit: "c2", files: [] },
  };
  answers.open = () => state({ changes: three.slice(1, 2) });
  answers.publish = () =>
    Response.json({
      outcome: "questions",
      questions: [question],
      state: answers.open(),
    } satisfies PublishResult);
  render(page());
  await later();
  await open();
  await go(/^Publish 1 change$/);
  const ask = within(screen.getByRole("group", { name: "The oak door" }));
  expect(ask.getByRole("img").getAttribute("src")).toBe(
    "/api/publish/version?pack=base&commit=c1&file=a.png",
  );
  expect(ask.getByText("Removed.")).toBeTruthy();
  const send = () => screen.getByRole("button", { name: "Publish with these choices" });
  expect(send()).toHaveProperty("disabled", true);
  fireEvent.click(ask.getByRole("radio", { name: /Yours/ }));
  // Somebody published another version since: that is a new question.
  const newer = { ...question, theirs: { ...question.theirs, id: "t2" } };
  answers.publish = () =>
    Response.json({ outcome: "questions", questions: [newer], state: answers.open() });
  await go(/^Publish with these choices$/);
  expect(sent.findLast(({ url }) => url === "/api/publish")?.body.choices).toEqual({
    "assets:door": { keep: "mine", mine: "m1", theirs: "t1" },
  });
  expect(send()).toHaveProperty("disabled", true);
});

it("says what went wrong in words, with git's under Details, and keeps the list", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  answers.open = () => state({ changes: three });
  answers.publish = () =>
    Response.json(
      { error: { code: "GF_SYNC_OFFLINE", message: "Not reached.", more: { details: "git: no" } } },
      { status: 502 },
    );
  render(page());
  await later();
  await open();
  await go(/^Publish 3 changes$/);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Not reached.");
  expect(alert.textContent).toContain("git: no");
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(log).toHaveBeenCalled();
});

it("offers to keep a copy of a file that stands in the way", async () => {
  answers.open = () =>
    state({
      seen: null,
      trouble: { code: "GF_SYNC_KEPT", message: "Interrupted.", files: ["a.png"] },
    });
  render(page());
  await later();
  expect(button().textContent).toBe("PublishNeeds a look");
  await open();
  await go(/^Keep a copy and finish$/);
  expect(sent.some(({ body }) => body.action === "finish")).toBe(true);
});

it("names what came with no status, and follows GitHub's check to its end", async () => {
  answers.open = () => state({ unmarked: ["assets:door"] });
  answers.check = () => ({ state: "running", url: "https://github.com/x/y/actions" });
  render(page());
  await later();
  expect(button().textContent).toBe("Publish1 with no status");
  const panel = await open();
  expect(panel.getByText(/Came from GitHub with no status/).textContent).toContain("The oak door");
  expect(panel.getByText(/GitHub's check/).textContent).toContain("is running");
  answers.check = () => ({ state: "failed", url: "https://github.com/x/y/actions/runs/1" });
  await later(CHECK_EVERY);
  expect(panel.getByText(/GitHub's check/).textContent).toContain("failed");
  const asked = () => sent.filter(({ url }) => url.startsWith("/api/sync/check")).length;
  const before = asked();
  await later(CHECK_EVERY * 3);
  expect(asked()).toBe(before);
});

it("is quiet about a folder that is not on GitHub", async () => {
  answers.open = () =>
    state({ seen: null, trouble: { code: "GF_SYNC_FOLDER", message: "Not a copy." } });
  answers.check = () => ({ state: "unknown", url: null, why: "Not on GitHub." });
  render(page());
  await later();
  expect(button().textContent).toBe("PublishNot available");
  const panel = await open();
  expect(panel.queryByText(/GitHub's check/)).toBeNull();
  expect(panel.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
});

const asking = async (question: Question) => {
  answers.open = () => state({ changes: three.slice(0, 1) });
  answers.publish = () =>
    Response.json({ outcome: "questions", questions: [question], state: answers.open() });
  const view = render(page());
  await later();
  await open();
  await go(/^Publish 1 change$/);
  return view;
};
const words = (id: string, text: string) => ({ id, value: { text }, commit: id, files: [] });

it("never publishes a change that came while it was asking", async () => {
  const view = await asking({
    key: "assets:welcome",
    pieces: ["assets:welcome"],
    mine: words("m", "Mine."),
    theirs: words("t", "Theirs."),
  });
  answers.look = () => state({ changes: three, seen: "a.NEW" });
  view.rerender(page([]));
  await later();
  fireEvent.click(screen.getByRole("radio", { name: /Yours/ }));
  answers.publish = () =>
    Response.json({ outcome: "changed", questions: [], state: answers.look() });
  await go(/^Publish with these choices$/);
  expect(sent.findLast(({ url }) => url === "/api/publish")?.body.seen).toBe("a.b");
  expect(screen.getByRole("status").textContent).toContain("The list has changed");
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
});

it("names the status of a story's own version, and of each piece that shares a file", async () => {
  const entry = (status?: string) => ({ file: "a.png", ...(status ? { status } : {}) });
  await asking({
    key: "assets:door",
    pieces: ["assets:door", "overrides.assets:hall"],
    mine: {
      id: "m",
      value: {
        "assets:door": entry("final"),
        "overrides.assets:hall": { op: "replace", value: entry("draft") },
      },
      commit: "m",
      files: ["a.png"],
    },
    theirs: { id: "t", value: { "assets:door": entry() }, commit: "t", files: ["a.png"] },
  });
  const [mine, theirs] = [...document.querySelectorAll(".publish-side")].map((side) =>
    [...side.querySelectorAll("small, p")].map((item) => item.textContent),
  );
  expect(mine).toEqual(["Final", "Draft"]);
  expect(theirs).toEqual(["No status: the game takes it for final", "Removed."]);
});

it("shows both versions of a file that no piece uses", async () => {
  const side = (id: string) => ({ id, value: null, commit: id, files: ["README.md"] });
  await asking({
    key: "file:README.md",
    pieces: ["file:README.md"],
    mine: side("m"),
    theirs: { ...side("t"), files: [] },
  });
  expect(screen.getAllByText("Removed.")).toHaveLength(1);
  expect(
    sent.some(({ url }) => url === "/api/publish/version?pack=base&commit=m&file=README.md"),
  ).toBe(true);
});

it("forgets what had no status once the author has given it one", async () => {
  answers.open = () => state({ unmarked: ["assets:door"] });
  const view = render(page());
  await later();
  answers.look = () => state({ changes: three.slice(1, 2) });
  view.rerender(page([]));
  await later();
  await open();
  expect(screen.queryByText(/Came from GitHub with no status/)).toBeNull();
});

it("keeps to the list it sent when something is saved while the question is worked out", async () => {
  answers.open = () => state({ changes: three.slice(0, 1) });
  const question: Question = {
    key: "assets:welcome",
    pieces: ["assets:welcome"],
    mine: words("m", "Mine."),
    theirs: words("t", "Theirs."),
  };
  // The answer's own state already holds the save, which the panel does not show beside a question.
  answers.publish = () =>
    Response.json({
      outcome: "questions",
      questions: [question],
      state: state({ changes: three, seen: "a.NEW" }),
    });
  render(page());
  await later();
  await open();
  await go(/^Publish 1 change$/);
  fireEvent.click(screen.getByRole("radio", { name: /Yours/ }));
  await go(/^Publish with these choices$/);
  expect(sent.findLast(({ url }) => url === "/api/publish")?.body.seen).toBe("a.b");
});

it("keeps the warning when only the words of a piece with no status change", async () => {
  answers.open = () => state({ unmarked: ["assets:door"] });
  const view = render(page());
  await later();
  answers.look = () =>
    state({ changes: [{ key: "assets:door", what: "changed", stillUnmarked: true }] });
  view.rerender(page([]));
  await later();
  await open();
  expect(screen.getByText(/Came from GitHub with no status/)).toBeTruthy();
});

it("asks about an order, a setting and a piece left out in words", async () => {
  await asking({
    key: "setting:order.beats",
    pieces: ["setting:order.beats"],
    mine: { id: "m", value: ["one", "two"], commit: "m", files: [] },
    theirs: { id: "t", value: ["two", "one"], commit: "t", files: [] },
  });
  expect(screen.getByRole("group", { name: "The order of the beats" })).toBeTruthy();
  const lists = [...document.querySelectorAll(".publish-side ol")].map((list) =>
    [...list.children].map((item) => item.textContent),
  );
  expect(lists).toEqual([
    ["One", "Two"],
    ["Two", "One"],
  ]);
  expect(screen.queryByText("As it is stored")).toBeNull();
});
