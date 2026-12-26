import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { check, kindOf } from "../check.mjs";

/** The header of a WebP with the extended format, as Pillow writes one with transparency. */
function webp(width, height, clear) {
  const bytes = Buffer.alloc(40);
  bytes.write("RIFF", 0, "latin1");
  bytes.write("WEBPVP8X", 8, "latin1");
  bytes[20] = clear ? 0x10 : 0;
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}
function png(width, height, colour) {
  const bytes = Buffer.alloc(40);
  bytes.write("\x89PNG\r\n\x1a\n", 0, "latin1");
  bytes.write("IHDR", 12, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[25] = colour;
  return bytes;
}

let folder;
before(async () => {
  const outside = await mkdtemp(join(tmpdir(), "beat-check-"));
  folder = join(outside, "results");
  await mkdir(folder);
  await writeFile(join(outside, "secret.webp"), webp(1920, 1080, false));
  await writeFile(join(folder, "back.webp"), webp(1920, 1080, false));
  await writeFile(join(folder, "near.webp"), webp(1920, 1080, true));
  await writeFile(join(folder, "front.png"), png(1920, 1080, 6));
  await writeFile(join(folder, "small.webp"), webp(880, 495, true));
  await writeFile(join(folder, "voice.wav"), Buffer.from("RIFF0000WAVEfmt 00000"));
  await writeFile(join(folder, "notes.txt"), "not a picture");
  await symlink(join(outside, "secret.webp"), join(folder, "link.webp"));
});

const names = ["Sky", "Road", "Trees", "Leaves", "More"];
const stack = (...files) => ({
  files: files.map((file, index) => ({ name: names[index], file, travel: 0.1 })),
  model: "claude-opus-5-6",
  note: "three distances",
});
const RUN = "k3f9k3f9k3f9";
const block = (...takes) => ({
  artdesignTakes: 1,
  run: RUN,
  pack: "p",
  beat: "b",
  clip: "c",
  takes,
});
const single = (file) => ({ file, model: "m", note: "n" });
const refuses = async (given, words) => {
  const problems = await check(folder, given);
  assert.ok(problems.length, "it must refuse");
  assert.match(problems.join("\n"), words);
};

describe("check", () => {
  it("accepts a stack, a picture and a sound", async () => {
    const good = block(
      stack("back.webp", "near.webp", "front.png"),
      single("back.webp"),
      single("voice.wav"),
    );
    assert.deepEqual(await check(folder, good), []);
  });

  it("takes the drift the pack takes, and no more", async () => {
    const drifting = (drift) => {
      const take = stack("back.webp", "near.webp", "front.png");
      take.files[1].drift = drift;
      return block(take);
    };
    assert.deepEqual(await check(folder, drifting(0.1)), []);
    await refuses(drifting(0.11), /drift/);
  });

  it("refuses a wrong shape", async () => {
    await refuses([], /one JSON object/);
    await refuses({ ...block(single("voice.wav")), artdesignTakes: 2 }, /must be 1/);
    await refuses({ ...block(single("voice.wav")), clip: "" }, /"clip" is not a name/);
    await refuses(block(), /1 to 40 takes/);
    await refuses(block({ ...single("voice.wav"), files: [] }), /exactly one of/);
    await refuses(block({ ...single("voice.wav"), note: "a\nb" }), /one line/);
    await refuses(block({ ...single("voice.wav"), final: true }), /"final" does not belong/);
    await refuses(block(stack("back.webp", "near.webp")), /3 or 4 images/);
    await refuses(block(stack(...Array(5).fill("near.webp"))), /3 or 4 images/);
  });

  it("needs the run it answers, and a clip for every take", async () => {
    const { run, ...without } = block(single("voice.wav"));
    assert.equal(run, RUN);
    await refuses(without, /"run" is missing/);
    const { clip, ...many } = block({ ...single("voice.wav"), clip: "a1" }, single("voice.wav"));
    assert.equal(clip, "c");
    await refuses(many, /^Take 2: "clip" is missing/);
  });

  it("takes a line in parts, and one image of a stack", async () => {
    const { model, note } = single("");
    const parts = (...list) => block({ parts: list, model, note });
    const image = (file) => block({ image: { name: "Trees", file }, model, note });
    const good = { part: "A", file: "voice.wav" };
    assert.deepEqual(await check(folder, parts(good, { ...good, part: "B" })), []);
    await refuses(parts(good, good), /same part/);
    await refuses(parts({ ...good, words: "New words" }), /"words" does not belong/);
    await refuses(parts({ ...good, file: "back.webp" }), /not a sound/);
    assert.deepEqual(await check(folder, image("near.webp")), []);
    await refuses(image("voice.wav"), /not a PNG or WebP/);
  });

  it("refuses a picture ArtDesign would find too big", async () => {
    await writeFile(
      join(folder, "huge.webp"),
      Buffer.concat([webp(1920, 1080, false), Buffer.alloc(16 * 1024 * 1024)]),
    );
    await refuses(block(single("huge.webp")), /over 16 MB/);
  });

  it("refuses more travel than the spare edge", async () => {
    const wide = stack("back.webp", "near.webp", "front.png");
    wide.files[2].travel = 0.36;
    await refuses(block(wide), /image 3: "travel" must be 0 to 0\.35/);
    wide.files[2] = { ...wide.files[2], travel: 0.3, drift: 0.01 };
    await refuses(block(wide), /0 to 0\.25/);
    wide.files[2].travel = 0.25;
    assert.deepEqual(await check(folder, block(wide)), []);
  });

  it("takes a ground and what stands on it, as the pack does", async () => {
    const ground = { top: 0.5, far: 0.04, near: 0.24 };
    const rooted = (road, trees) => {
      const take = stack("back.webp", "near.webp", "front.png");
      take.files[1] = { name: "Road", file: "near.webp", ...road };
      take.files[2] = { name: "Trees", file: "front.png", ...trees };
      return block(take);
    };
    assert.deepEqual(await check(folder, rooted({ ground }, { foot: 0.7 })), []);
    await refuses(rooted({ ground }, { foot: 0.7, travel: 0.2 }), /image 3: leave "travel" out/);
    await refuses(rooted({ travel: 0.1 }, { foot: 0.7 }), /no image is the ground/);
    await refuses(rooted({ ground }, { ground }), /image 3: it is a second ground/);
    await refuses(rooted({ ground, foot: 1 }, { foot: 0.7 }), /the ground has no foot/);
    await refuses(rooted({ ground }, { foot: 0.7, drift: 0.01 }), /it is rooted/);
    await refuses(rooted({ ground }, { foot: 1.2 }), /a height from 0 to 1/);
    await refuses(rooted({ ground: { ...ground, near: 0.4 } }, { foot: 0.7 }), /0 to 0\.35/);
    await refuses(rooted({ ground: { ...ground, near: 0.02 } }, { foot: 0.7 }), /the opposite/);
  });

  it("refuses a missing file, a wrong size and a wrong type", async () => {
    await refuses(block(single("gone.webp")), /cannot be read \(ENOENT\)/);
    await refuses(block(single("small.webp")), /880 x 495, not 1920 x 1080/);
    await refuses(block(single("notes.txt")), /not a picture or sound/);
    await refuses(block(stack("back.webp", "voice.wav", "near.webp")), /not a PNG or WebP/);
  });

  it("refuses a file outside the folder, a full path and a link", async () => {
    await refuses(block(single("../secret.webp")), /outside the results folder/);
    await refuses(block(single(join(folder, "back.webp"))), /name it from the results folder/);
    await refuses(block(single("link.webp")), /is a link/);
  });

  it("refuses a clear back and a solid near image", async () => {
    await refuses(block(stack("near.webp", "near.webp", "front.png")), /must be solid/);
    await refuses(block(stack("back.webp", "back.webp", "front.png")), /no transparent part/);
  });

  it("reads a PNG's transparency", () => {
    assert.equal(kindOf(png(10, 20, 2)).clear, false);
    assert.deepEqual(kindOf(png(10, 20, 4)), { type: "image", width: 10, height: 20, clear: true });
  });
});
