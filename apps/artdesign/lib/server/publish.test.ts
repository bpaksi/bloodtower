// Publishing a pack with real git and Git LFS on a local bare repository (#1358).
import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Choices, Question } from "../sync-state.ts";
import { fileAt } from "./pack-folder.ts";
import { publishPack } from "./publish.ts";
import { lookPack, openPack } from "./sync.ts";
import { type Clones, image, type Json, makeClones, picture } from "./test-clones.ts";

vi.setConfig({ testTimeout: 60_000 });

let at: Clones;
beforeEach(() => {
  at = makeClones();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  at.cleanup();
  vi.restoreAllMocks();
});

const seen = async () => (await lookPack(at.config, "base")).seen ?? "";
const publish = async (choices?: Choices, shown?: string) =>
  publishPack(at.config, "base", shown ?? (await seen()), choices);
const onGitHub = (): Json => JSON.parse(at.published("pack.json"));
const main = () =>
  execFileSync("git", ["-C", at.remote, "rev-parse", "main"], { encoding: "utf8" }).trim();
const say = (words: string) =>
  at.author.edit((pack) => {
    pack.assets.welcome.text = words;
  });
const otherSays = (words: string) => {
  at.other.edit((pack) => {
    pack.assets.welcome.text = words;
  });
  return at.other.push();
};
const newPicture = (who: Clones["author"], id: string, status?: string, bytes = id) => {
  who.write(`img/${id}.png`, picture(bytes));
  who.edit((pack) => {
    pack.assets[id] = image(`img/${id}.png`, status);
  });
};
const keep = (side: "mine" | "theirs", questions: Question[]): Choices =>
  Object.fromEntries(
    questions.map(({ key, mine, theirs }) => [
      key,
      { keep: side, mine: mine.id, theirs: theirs.id },
    ]),
  );
/** Both folders and GitHub hold the same, and nothing is left to do. */
const settled = async () => {
  expect(at.author.git("rev-parse", "HEAD")).toBe(main());
  expect(at.author.git("status", "--short")).toBe("");
  expect(await lookPack(at.config, "base")).toMatchObject({
    changes: [],
    waiting: 0,
    trouble: null,
  });
  at.other.git("pull", "-q");
  expect(at.other.files()).toEqual(at.author.files());
};

describe("publishing", () => {
  it("puts exactly the listed changes on main, with their pictures", async () => {
    say("Come in.");
    newPicture(at.author, "well", "draft");
    at.author.edit((pack) => {
      pack.assets.door.status = "final";
    });
    const state = await lookPack(at.config, "base");
    expect(state.changes).toEqual([
      { key: "assets:door", what: "changed", mark: "final" },
      { key: "assets:welcome", what: "changed" },
      { key: "assets:well", what: "new" },
    ]);
    const result = await publish();
    expect(result).toMatchObject({ outcome: "published", questions: [], state: { changes: [] } });
    expect(onGitHub().assets.door.status).toBe("final");
    expect(at.published("img/well.png")).toContain("git-lfs.github.com");
    await settled();
    expect(at.author.git("log", "-1", "--format=%an %s")).toBe(
      "Test Author chore(base): publish 3 changes from ArtDesign",
    );
    expect(await publish()).toMatchObject({ outcome: "nothing" });
  });

  it("brings in what somebody else published, piece by piece", async () => {
    say("Come in.");
    newPicture(at.other, "well", "draft");
    at.other.push();
    expect((await openPack(at.config, "base")).waiting).toBe(1);
    expect(await publish()).toMatchObject({ outcome: "published" });
    expect(onGitHub().assets).toMatchObject({
      welcome: { text: "Come in." },
      well: { status: "draft" },
    });
    await settled();
    // The author's commit first: the check reads the first line of parents.
    expect(at.author.git("log", "--first-parent", "--format=%s", "-2")).toContain(
      "publish 1 change",
    );
  });

  it.each(["mine", "theirs"] as const)(
    "asks about a piece changed on both sides: %s",
    async (side) => {
      say("Mine.");
      otherSays("Theirs.");
      const before = main();
      const first = await publish();
      expect(first.outcome).toBe("questions");
      expect(first.questions).toMatchObject([
        {
          key: "assets:welcome",
          mine: { value: { text: "Mine." } },
          theirs: { value: { text: "Theirs." } },
        },
      ]);
      expect(main()).toBe(before);
      expect(at.author.pack().assets.welcome.text).toBe("Mine.");
      const done = await publish(keep(side, first.questions));
      expect(done.outcome).toBe("published");
      expect(onGitHub().assets.welcome.text).toBe(side === "mine" ? "Mine." : "Theirs.");
      await settled();
      // Both versions stay in the history.
      const all = at.author.git("log", "-p", "-m", "--format=", "--", "pack.json");
      expect(all).toContain("Mine.");
      expect(all).toContain("Theirs.");
    },
  );

  it("a choice does not count for a version that was not shown", async () => {
    say("Mine.");
    otherSays("Theirs.");
    const first = await publish();
    otherSays("Theirs, again.");
    const second = await publish(keep("mine", first.questions));
    expect(second.outcome).toBe("questions");
    expect(second.questions[0]?.theirs.value).toMatchObject({ text: "Theirs, again." });
  });

  it("never puts an approval on a picture its author has not seen", async () => {
    at.author.edit((pack) => {
      pack.assets.door.status = "final";
    });
    at.other.write("img/door.png", picture("another door"));
    at.other.push();
    const { outcome, questions } = await publish();
    expect(outcome).toBe("questions");
    const [question] = questions;
    expect(question?.key).toBe("assets:door");
    const bytes = (side: "mine" | "theirs") =>
      fileAt(at.author.dir, question?.[side].commit ?? "", "img/door.png");
    expect(await bytes("mine")).toEqual(picture("door"));
    expect(await bytes("theirs")).toEqual(picture("another door"));
    await publish(keep("theirs", questions));
    expect(onGitHub().assets.door.status).toBe("draft");
    await settled();
  });

  it("keeps the order somebody else gave the beats, which the game reads", async () => {
    const beat = (id: string) => ({
      id,
      beat: "space.arrive",
      scope: {},
      pool: { refs: ["welcome"] },
    });
    at.other.edit((pack) => {
      pack.beats = [beat("old"), beat("last")];
    });
    at.other.push();
    await openPack(at.config, "base");
    at.other.edit((pack) => {
      pack.beats.unshift(beat("better"));
    });
    at.other.push();
    say("Come in.");
    expect(await publish()).toMatchObject({ outcome: "published" });
    expect(onGitHub().beats.map(({ id }: Json) => id)).toEqual(["better", "old", "last"]);
  });

  it("asks about a file that no piece uses, and shows both versions", async () => {
    at.author.write("README.md", "mine");
    at.other.write("README.md", "theirs");
    at.other.push();
    const { questions } = await publish();
    const [question] = questions;
    expect(question).toMatchObject({ key: "file:README.md", pieces: ["file:README.md"] });
    for (const side of ["mine", "theirs"] as const) {
      const [file] = question?.[side].files ?? [];
      const bytes = await fileAt(at.author.dir, question?.[side].commit ?? "", file ?? "");
      expect(bytes.toString()).toBe(side);
    }
  });

  it("refuses a file and a folder of one name, and keeps a tab in a name", async () => {
    at.author.write("notes/a.md", "mine");
    at.author.write("img/a\tb.md", "tab");
    at.other.write("notes", "theirs");
    at.other.push();
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_CHECK",
      more: { files: ["notes", "notes/a.md"] },
    });
    at.author.git("mv", "notes/a.md", "a.md");
    expect(await publish()).toMatchObject({ outcome: "published" });
    await settled();
    expect(at.author.read("img/a\tb.md")).toBe("tab");
  });

  it("does not take a save that landed while the question was worked out", async () => {
    say("Mine.");
    otherSays("Theirs.");
    const shown = await seen();
    const first = await publish({}, shown);
    at.author.edit((pack) => {
      pack.assets.door.status = "final";
    });
    const second = await publish(keep("mine", first.questions), shown);
    expect(second.outcome).toBe("changed");
    expect(onGitHub().assets.door.status).toBe("draft");
    // Without a save, the list that was sent still stands, though its commit is made by now.
    at.author.edit((pack) => {
      pack.assets.door.status = "draft";
    });
    expect(await publish(keep("mine", first.questions), shown)).toMatchObject({
      outcome: "published",
    });
  });

  it("takes nothing but what was shown", async () => {
    say("One.");
    const shown = await seen();
    say("Two.");
    const before = main();
    const result = await publish({}, shown);
    expect(result).toMatchObject({
      outcome: "changed",
      state: { changes: [{ key: "assets:welcome" }] },
    });
    expect(main()).toBe(before);
    expect(result.state.seen).not.toBe(shown);
  });

  it("tries again when somebody pushes in between", async () => {
    say("Come in.");
    newPicture(at.other, "well", "draft");
    at.other.git("add", "-A");
    at.other.git("commit", "-q", "-m", "in between");
    at.other.git("lfs", "push", "origin", "main");
    const commit = at.other.git("rev-parse", "HEAD");
    // Between the fetch and the push: when Git LFS has sent the pictures.
    writeFileSync(
      join(at.author.dir, ".git/hooks/pre-push"),
      `#!/bin/sh\nif [ ! -e "${at.root}/once" ]; then touch "${at.root}/once"; env -u GIT_DIR git -C "${at.other.dir}" push -q origin ${commit}:refs/heads/main; fi\n`,
      { mode: 0o755 },
    );
    expect(await publish()).toMatchObject({ outcome: "published" });
    expect(onGitHub().assets).toMatchObject({ welcome: { text: "Come in." }, well: {} });
    await settled();
  });
});

describe("a publish that cannot be done", () => {
  /** The work is in the folder as it was, and still listed. */
  const safe = async (before: Record<string, string>) => {
    expect(at.author.files()).toEqual(before);
    expect((await lookPack(at.config, "base")).changes.length).toBeGreaterThan(0);
  };

  it("keeps the work without a connection, and continues later", async () => {
    say("Come in.");
    const before = at.author.files();
    renameSync(at.remote, `${at.remote}.away`);
    await expect(publish()).rejects.toMatchObject({ code: "GF_SYNC_OFFLINE" });
    await safe(before);
    renameSync(`${at.remote}.away`, at.remote);
    // The commit is there already. It counts as unpublished until GitHub has it.
    expect(await openPack(at.config, "base")).toMatchObject({ moved: false });
    expect(await publish()).toMatchObject({ outcome: "published" });
    await settled();
  });

  it("keeps the work when GitHub refuses it", async () => {
    say("Come in.");
    const before = at.author.files();
    at.hook("pre-receive", "echo 'GH013: not like this' >&2; exit 1");
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_REFUSED",
      more: { details: expect.stringContaining("not like this") },
    });
    await safe(before);
    at.hook("pre-receive", "exit 0");
    expect(await publish()).toMatchObject({ outcome: "published" });
  });

  it("stops at a mistake in the pack, and lets GitHub's correction through", async () => {
    at.other.edit((pack) => {
      pack.assets.chain = { type: "chain", steps: [{ ref: "nothing" }] };
    });
    at.other.push();
    await openPack(at.config, "base");
    say("Come in.");
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_CHECK",
      message: expect.stringContaining("nothing"),
    });
    expect(onGitHub().assets.welcome.text).toBe("Welcome.");
    at.other.edit((pack) => {
      delete pack.assets.chain;
    });
    at.other.push();
    expect(await publish()).toMatchObject({ outcome: "published" });
    await settled();
  });

  it("refuses the author's own picture with no status, and only names somebody else's", async () => {
    newPicture(at.author, "well");
    expect((await lookPack(at.config, "base")).changes).toEqual([
      { key: "assets:well", what: "new", mark: "unmarked" },
    ]);
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_CHECK",
      message: expect.stringContaining("well"),
    });
    at.author.edit((pack) => {
      pack.assets.well.status = "draft";
    });
    newPicture(at.other, "gate");
    at.other.push();
    expect(await publish()).toMatchObject({
      outcome: "published",
      state: { unmarked: ["assets:gate"] },
    });
  });

  it("refuses a picture that would not go through Git LFS", async () => {
    at.author.write("img/odd.jpg", picture("odd"));
    at.author.edit((pack) => {
      pack.assets.odd = image("img/odd.jpg", "draft");
    });
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_LFS",
      message: expect.stringContaining("img/odd.jpg"),
    });
  });

  it("refuses a file the pack uses and git ignores", async () => {
    at.author.write(".gitignore", "img/secret.png\n");
    newPicture(at.author, "secret", "draft");
    await expect(publish()).rejects.toMatchObject({
      code: "GF_SYNC_CHECK",
      message: expect.stringContaining("img/secret.png"),
    });
  });

  it("asks for a name before it commits anything", async () => {
    say("Come in.");
    const head = at.author.git("rev-parse", "HEAD");
    execFileSync("git", ["config", "--file", join(at.root, "gitconfig"), "--unset", "user.email"]);
    await expect(publish()).rejects.toMatchObject({ code: "GF_SYNC_IDENTITY" });
    expect(at.author.git("rev-parse", "HEAD")).toBe(head);
  });

  it("stops when Git LFS is not there", async () => {
    say("Come in.");
    const shown = await seen();
    const bin = join(at.root, "bin");
    execFileSync("mkdir", [bin]);
    writeFileSync(join(bin, "git-lfs"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      await expect(publish({}, shown)).rejects.toMatchObject({ code: "GF_SYNC_LFS" });
    } finally {
      process.env.PATH = path;
    }
    expect(onGitHub().assets.welcome.text).toBe("Welcome.");
  });

  it("stops when something is saved while GitHub is asked", async () => {
    say("One.");
    const before = main();
    writeFileSync(
      join(at.root, "late"),
      `#!/bin/sh\necho '{}' > "${at.author.dir}/late.json"\nexec git-upload-pack "$@"\n`,
      { mode: 0o755 },
    );
    at.author.git("config", "remote.origin.uploadpack", join(at.root, "late"));
    await expect(publish()).rejects.toMatchObject({ code: "GF_SYNC_STALE" });
    expect(main()).toBe(before);
    expect((await lookPack(at.config, "base")).changes.map((change) => change.key)).toEqual([
      "assets:welcome",
      "file:late.json",
    ]);
  });
});

it("reads the index again after a crash between main and the index", async () => {
  say("Come in.");
  const tree = (await seen()).split(".")[1] ?? "";
  const head = at.author.git("rev-parse", "HEAD");
  const commit = at.author.git("commit-tree", tree, "-p", head, "-m", "crashed here");
  at.author.git("update-ref", "refs/heads/main", commit, head);
  expect(await publish()).toMatchObject({ outcome: "published" });
  await settled();
  expect(main()).toBe(commit);
});
