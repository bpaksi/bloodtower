import { expect, it } from "vitest";
import { readTakes } from "./pasted.ts";

const run = "k3f9k3f9k3f9k3f9";
const block = (takes: unknown[], more: object = {}) => ({
  artdesignTakes: 1,
  run,
  pack: "ruined-keep",
  beat: "herald",
  takes,
  ...more,
});
const by = { model: "m", note: "one line" };
const read = (value: unknown) => readTakes(JSON.stringify(value));

it("finds the block in a whole answer, with braces in its words", () => {
  const good = block([{ clip: "pic-1", file: "a.png", model: "m", note: 'a "}" in {words' }]);
  const text = `Here it is {as asked}.\n\n\`\`\`json\n${JSON.stringify(good, null, 2)}\n\`\`\`\n`;
  expect(readTakes(text)).toMatchObject({
    run,
    beat: "herald",
    takes: [{ ok: true, take: { is: "file", file: "a.png", note: 'a "}" in {words' } }],
  });
});

it("reads every kind of take, and one clip for all of them", () => {
  const { takes } = read(
    block(
      [
        { file: "a.png", ...by },
        { files: ["Sky", "Road", "Trees"].map((name) => ({ name, file: `${name}.webp` })), ...by },
        { clip: "line-2", parts: [{ part: "a", file: "a.wav" }], ...by },
        { image: { name: "Trees", file: "t.webp" }, ...by },
      ],
      { clip: "pic-1" },
    ),
  );
  expect(takes.map((item) => item.ok && [item.take.clip, item.take.is])).toEqual([
    ["pic-1", "file"],
    ["pic-1", "stack"],
    ["line-2", "parts"],
    ["pic-1", "image"],
  ]);
});

it("keeps the good takes beside the bad ones, and says what is wrong with each", () => {
  const stack = (more: object) => ({
    files: ["Sky", "Road", "Trees"].map((name) => ({ name, file: "s.png", ...more })),
  });
  const cases: [object, RegExp][] = [
    [{ file: "a.png", files: [] }, /exactly one of/],
    [{}, /exactly one of/],
    [{ files: [{ name: "Sky", file: "s.png" }] }, /3 or 4 images/],
    [
      { files: ["Sky", "Sky", "Road"].map((name) => ({ name, file: "s.png" })) },
      /have the same name/,
    ],
    [stack({ foot: 1.2 }), /foot that is not a height/],
    [stack({ foot: "low" }), /foot that is not a height/],
    [stack({ ground: { top: 0.4 } }), /ground without its top, far and near/],
    [{ parts: [{ part: "a", file: "a.wav", words: "W-winter" }] }, /“words” does not belong/],
    [{ parts: [{ part: "a", file: "a.wav", who: "tomas" }] }, /“who” does not belong/],
    [{ file: "a.png", status: "final" }, /“status” does not belong/],
    [{ file: "a.png", model: "" }, /which model/],
    [{ file: 7 }, /does not name a file/],
  ];
  const { takes } = read(
    block([
      { clip: "ok", file: "a.png", ...by },
      ...cases.map(([take]) => ({ clip: "x", ...by, ...take })),
    ]),
  );
  expect(takes[0]).toMatchObject({ ok: true });
  for (const [at, [, why]] of cases.entries())
    expect(takes[at + 1]).toMatchObject({ ok: false, clip: "x", why: expect.stringMatching(why) });
  expect(read(block([{ file: "a.png", ...by }])).takes[0]).toMatchObject({
    ok: false,
    why: expect.stringMatching(/which piece/),
  });
});

it("says what is wrong with a block it cannot read", () => {
  const good = JSON.stringify(block([{ clip: "a", file: "a.png", ...by }]));
  const cases: [string, RegExp][] = [
    ["hello", /no block of takes/],
    [good.slice(0, -4), /cut short/],
    [good.replace('"takes":', '"takes";'), /damaged/],
    ['{"artdesignPicks": 1}', /Paste it under Research/],
    [good.replace('"artdesignTakes":1', '"artdesignTakes":2'), /does not know/],
    [good.replace(run, "../../etc"), /which prompt/],
    [good.replace('"beat":"herald"', '"beat":""'), /which pack and beat/],
    [JSON.stringify(block([])), /no takes/],
  ];
  for (const [text, why] of cases)
    expect(() => readTakes(text), String(why)).toThrow(
      expect.objectContaining({ code: "GF_PASTE", message: expect.stringMatching(why) }),
    );
});
