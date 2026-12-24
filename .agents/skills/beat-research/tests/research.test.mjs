import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { addressOf, find, look, main, problemsOf, shapeProblems } from "../research.mjs";

const AT = "http://gamefoundry.test:8000";
const SKILL = new URL("../", import.meta.url);

/** Recorded from GameFoundry 0.2.0 on 2026-12-24, cut to the fields the skill reads. */
const CROW = {
  id: 26836,
  title: "Crow caw",
  artType: "Sound Effect",
  modality: "sfx",
  description: "Crow caw recorded in Cairo somewhere close to the pyramids.",
  tags: ["crow", "caw", "animal", "bird"],
  licenses: ["CC0"],
  previewUrls: [],
  files: [{ name: "caw.wav", size: "210 Kb" }],
};
const TREE = {
  id: 3761,
  title: "Tree Spirit",
  artType: "Concept Art",
  modality: "image",
  description: "",
  tags: ["tree"],
  licenses: ["CC-BY 3.0"],
  previewUrls: ["https://opengameart.org/sites/default/files/treespirit_preview.png"],
  files: [],
};
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32)]);

/** A recorded GameFoundry. It fails the test if anything but open art is asked for. */
function recorded(items = [CROW, TREE]) {
  const asked = [];
  const fetcher = async (address) => {
    const url = new URL(address);
    asked.push(url.href);
    if (url.hostname === "opengameart.org") return new Response(PNG);
    assert.equal(url.origin, AT);
    assert.match(url.pathname, /^\/api\/art\/(search|assets\/\d+)$/);
    if (url.pathname.endsWith("/search")) {
      const type = url.searchParams.get("type");
      return Response.json({ items: items.filter((item) => item.artType === type) });
    }
    const item = items.find(({ id }) => url.pathname.endsWith(`/${id}`));
    return item ? Response.json(item) : Response.json({ detail: "no" }, { status: 404 });
  };
  return { fetcher, asked };
}
const stopped = async () => {
  throw new TypeError("fetch failed");
};

const block = (over = {}) => ({
  artdesignPicks: 1,
  pack: "ruined-keep",
  beat: "herald-village",
  clip: "crow",
  searches: ["crow"],
  picks: [{ source: "openart", id: "26836", reason: "One call over the empty road" }],
  ...over,
});
const problems = (over, kind = "effects", fetcher = recorded().fetcher) =>
  problemsOf({ at: AT, kind, block: block(over), fetcher });

describe("check", () => {
  it("passes a good block and prints it once", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "picks-")), "picks.json");
    await writeFile(file, JSON.stringify(block()));
    const said = [];
    await main(["check", "--at", AT, "--kind", "effects", file], {
      fetcher: recorded().fetcher,
      out: (text) => said.push(text),
    });
    assert.equal(said.length, 1);
    assert.deepEqual(JSON.parse(said[0]), block());
  });

  it("refuses a wrong shape", () => {
    assert.equal(shapeProblems([]).length, 1);
    for (const over of [
      { artdesignPicks: 2 },
      { pack: "" },
      { clip: undefined },
      { searches: [] },
      { picks: [] },
      {
        picks: Array.from({ length: 9 }, (_, i) => ({
          source: "openart",
          id: `${i}`,
          reason: "x",
        })),
      },
      { picks: [{ source: "openart", id: 26836, reason: "x" }] },
      { picks: [{ source: "openart", id: "26836", reason: "two\nlines" }] },
      { picks: [{ source: "openart", id: "26836", reason: "x", url: "https://example.com" }] },
      { picks: [null] },
      { extra: true },
    ])
      assert.ok(shapeProblems(block(over)).length > 0, JSON.stringify(over));
  });

  it("refuses a piece that is there twice", async () => {
    const [pick] = block().picks;
    assert.match((await problems({ picks: [pick, pick] })).join(), /twice/);
  });

  it("refuses an unknown source", async () => {
    const found = await problems({ picks: [{ source: "library", id: "26836", reason: "x" }] });
    assert.match(found.join(), /"library" is not a source/);
  });

  it("refuses museums until GameFoundry has them", async () => {
    const found = await problems({ picks: [{ source: "artic", id: "16718", reason: "x" }] });
    assert.match(found.join(), /no museums yet/);
  });

  it("refuses an id GameFoundry does not have", async () => {
    const found = await problems({ picks: [{ source: "openart", id: "99999999", reason: "x" }] });
    assert.deepEqual(found, ["Pick 1: GameFoundry does not have openart 99999999."]);
  });

  it("refuses a picture for a sound", async () => {
    const found = await problems({ picks: [{ source: "openart", id: "3761", reason: "x" }] });
    assert.match(found.join(), /not for effects/);
  });

  it("prints no block when GameFoundry is stopped", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "picks-")), "picks.json");
    await writeFile(file, JSON.stringify(block()));
    const said = [];
    await assert.rejects(
      main(["check", "--at", AT, "--kind", "effects", file], {
        fetcher: stopped,
        out: (text) => said.push(text),
      }),
      /not answering/,
    );
    assert.deepEqual(said, []);
  });
});

describe("find and look", () => {
  it("lists each piece once, whatever found it", async () => {
    const { fetcher } = recorded();
    const items = await find({ at: AT, kind: "effects", queries: ["crow", "caw"], fetcher });
    assert.deepEqual(
      items.map(({ id }) => id),
      [26836],
    );
  });

  it("says a stopped GameFoundry in words", async () => {
    await assert.rejects(
      find({ at: AT, kind: "picture", queries: ["well"], fetcher: stopped }),
      /GameFoundry is not answering/,
    );
  });

  it("saves a preview, and says why another has none", async () => {
    const seen = await look({ at: AT, ids: ["3761", "26836", "7"], fetcher: recorded().fetcher });
    assert.deepEqual(await readFile(seen[0].file), PNG);
    assert.equal(seen[1].why, "it has no preview");
    assert.equal(seen[2].why, "GameFoundry does not have it");
  });

  it("never follows a preview to another host", async () => {
    const odd = { ...TREE, previewUrls: ["https://example.com/a.png", "http://localhost/a.png"] };
    const { fetcher, asked } = recorded([odd]);
    const [seen] = await look({ at: AT, ids: ["3761"], fetcher });
    assert.equal(seen.why, "it has no preview");
    assert.equal(asked.length, 1);
  });

  it("takes only a web address", () => {
    assert.equal(addressOf("http://localhost:8000/anything"), "http://localhost:8000");
    for (const bad of ["file:///etc/passwd", "localhost", "http://a:b@localhost"])
      assert.throws(() => addressOf(bad));
  });
});

it("never names the reference library's address", async () => {
  for (const name of ["SKILL.md", "research.mjs"])
    assert.doesNotMatch(await readFile(new URL(name, SKILL), "utf8"), /api\/references/);
});
