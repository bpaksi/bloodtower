import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkRun, readRuns, repositoryOf } from "./check-run.ts";
import { type Clones, makeClones } from "./test-clones.ts";

let at: Clones;
beforeEach(() => {
  at = makeClones();
});
afterEach(() => {
  at.cleanup();
  vi.restoreAllMocks();
});

it("knows a repository on GitHub by its address, and nothing else", () => {
  for (const address of [
    "https://github.com/a/b.git",
    "https://user@github.com/a/b",
    "git@github.com:a/b.git",
    "ssh://git@github.com/a/b.git",
  ])
    expect(repositoryOf(address)).toBe("a/b");
  for (const address of [
    "/tmp/b.git",
    "https://example.com/github.com/a/b",
    "https://github.com/a",
  ])
    expect(repositoryOf(address)).toBeUndefined();
});

it("reads a run's state", () => {
  const url = "https://github.com/a/b/actions/runs/1";
  expect(readRuns([], "f")).toEqual({ state: "waiting", url: "f" });
  expect(readRuns([{ status: "in_progress", conclusion: "", url }], "f").state).toBe("running");
  expect(readRuns([{ status: "completed", conclusion: "success", url }], "f")).toEqual({
    state: "passed",
    url,
  });
  expect(readRuns([{ status: "completed", conclusion: "cancelled", url }], "f").state).toBe(
    "failed",
  );
  expect(readRuns({}, "f").state).toBe("unknown");
});

it("asks gh for the published commit, and never for a folder that is not on GitHub", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const gh = vi.fn(async (_args: string[]) => "[]");
  expect(await checkRun(at.config, "base", gh)).toMatchObject({ state: "unknown", url: null });
  expect(gh).not.toHaveBeenCalled();
  at.author.git("remote", "set-url", "origin", "https://github.com/a/b.git");
  expect(await checkRun(at.config, "base", gh)).toMatchObject({ state: "waiting" });
  const args = gh.mock.calls[0]?.[0] ?? [];
  expect(args.join(" ")).toContain(`-R a/b --commit ${at.author.git("rev-parse", "HEAD")}`);
  gh.mockRejectedValue(new Error("gh: not found"));
  expect(await checkRun(at.config, "base", gh)).toMatchObject({
    state: "unknown",
    url: "https://github.com/a/b/actions",
  });
});
