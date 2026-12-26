// What `pnpm beat shots` says about a shot (#1328). The pictures themselves need a browser.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { defaultMoments, effectsAt, effectWords, sheetTitle } from "./beat-shots.mjs";

const timeline = {
  type: "timeline",
  durationMs: 10_000,
  clips: [
    { id: "road", track: "picture", ref: "painting.road", startMs: 0, durationMs: 10_000 },
    { id: "fire", track: "visual", kind: "fire", picture: "road" },
    {
      ...{ id: "far", track: "visual", kind: "mist", picture: "road" },
      ...{ startMs: 2000, durationMs: 3000 },
    },
    { id: "bats", track: "visual", kind: "bats", picture: "road" },
  ],
  ending: { kind: "go-to", beat: "beat.keep", in: { kind: "flash", durationMs: 500 } },
};
const road = { clip: "road", opacity: 1, living: true };

describe("effectsAt", () => {
  it("lists each effect that is on, up to the moment it ends", () => {
    const at = (ms) => effectsAt(timeline, ms, [road]).map((one) => one.clip);
    assert.deepEqual(at(1999), ["fire", "bats"]);
    assert.deepEqual(at(2000), ["fire", "far", "bats"]);
    assert.deepEqual(at(5000), ["fire", "bats"]);
    assert.ok(effectsAt(timeline, 0, [road]).every((one) => one.drawn));
  });

  it("says why one was not drawn", () => {
    const why = (pictures, problems) =>
      effectsAt(timeline, 0, pictures, problems).map((one) => [one.clip, one.drawn, one.why]);
    const flat = "the picture was drawn without its effects";
    assert.deepEqual(why([{ ...road, living: false }]), [
      ["fire", false, flat],
      ["bats", false, flat],
    ]);
    assert.match(why([])[0][2], /road is not on show/);
    const message = "stage-player: the bats' paths `/x` did not load: it answered 404.";
    assert.deepEqual(why([road], [{ code: "STAGE_PICTURE", message }]), [
      ["fire", true, undefined],
      ["bats", false, message],
    ]);
  });
});

it("puts a shot's effects in words", () => {
  assert.equal(effectWords([]), "");
  assert.equal(
    effectWords(effectsAt(timeline, 3000, [road])),
    "effects: fire, far (mist), bats now and then",
  );
  assert.match(
    effectWords(effectsAt(timeline, 3000, [])),
    /^NOT DRAWN: fire, its picture road is not on show {2}NOT DRAWN: far \(mist\)/,
  );
});

it("says on the sheet what happens at the end", () => {
  assert.equal(
    sheetTitle("campfire", "beat.campfire", timeline),
    "campfire (beat.campfire, 10 s, then it goes to beat.keep with a flash of 0.5 s)",
  );
  const { ending: _ending, ...still } = timeline;
  assert.match(sheetTitle("a", "b", still), /then it holds\)$/);
});

it("stands at the start, the middle and the end of each picture", () => {
  assert.deepEqual(defaultMoments(timeline), [0, 5000, 9999]);
});

it("keeps every beat command and skill away from the Tower itself", () => {
  const root = resolve(import.meta.dirname, "..");
  const inside = (folder) =>
    readdirSync(join(root, folder), { recursive: true })
      .filter((name) => /\.(?:mjs|ts|py)$/.test(name))
      .map((name) => join(folder, name));
  const files = [
    "scripts/beat.mjs",
    "scripts/beat-shots.mjs",
    ...inside("packages/pack-core/src/studio/beat"),
    ...["beat-build", "beat-make", "beat-research"].flatMap((name) =>
      inside(join(".agents/skills", name)),
    ),
  ];
  assert.ok(files.length > 12);
  const reaches =
    /(?:from|import|require)\s*\(?\s*["'](?:@dark-tower\/tower|ultimatedarktower|[^"']*packages\/tower)|\/api\/tower/;
  const found = files.filter((file) => reaches.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(found, []);
});
