import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";
import { CHARGE, dollarsOf, estimateOf, make, voiceCharge, voiceCommand } from "../sound.mjs";

const never = () => assert.fail("nothing may be sent");
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(2000)]);
const answer = (status, body) => new Response(body, { status });
const made = (bytes) =>
  JSON.stringify({
    steps: [
      { type: "thought" },
      {
        type: "model_output",
        content: [
          { type: "text", text: "notes" },
          { type: "audio", data: bytes.toString("base64") },
        ],
      },
    ],
  });

let out;
let words;
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), "beat-make-"));
  words = join(out, "words.txt");
  await writeFile(words, "low strings, slow, cold");
});

const ask = (kind, parts, ...more) =>
  make([kind, "--words", words, "--out", out, ...more], {
    key: "secret",
    fetcher: never,
    run: never,
    ...parts,
  });

describe("sound", () => {
  it("names a missing key and sends nothing, even with a yes", async () => {
    for (const kind of ["voice", "music", "ambience"])
      await assert.rejects(ask(kind, { key: undefined }, "--yes"), {
        message: `GEMINI_API_KEY is not set in this thread, so no ${kind} can be made. ${CHARGE.none}`,
      });
  });

  it("says the estimate and sends nothing without a yes", async () => {
    for (const kind of ["voice", "music", "ambience"])
      assert.match(await ask(kind, {}), /^Estimate for one .*\$0\.\d+.*\nNothing was sent/);
  });

  it("says when it does not know a price", () => {
    assert.match(estimateOf("music", "lyria-9"), /price of this model is not known/);
  });

  it("starts the voice skill with no retries", async () => {
    let command;
    const run = async (given) => {
      command = given;
      return { code: 0, errors: "" };
    };
    await ask("voice", { run }, "--yes", "--voice", "Kore", "--style", "weary");
    assert.match(command[0], /google-tts\/scripts\/generate\.mjs$/);
    assert.deepEqual(command.slice(1), [
      ...["--input", words, "--out", join(out, "voice-1.wav")],
      ...["--model", "gemini-3.8-flash-tts", "--max-retries", "0"],
      ...["--voice", "Kore", "--style", "weary"],
    ]);
    assert.ok(voiceCommand({}).includes("--max-retries"));
  });

  it("says what a failed voice may have cost", () => {
    assert.equal(voiceCharge(2, "Input error"), CHARGE.none);
    assert.equal(voiceCharge(3, "API rejected request (HTTP 400)."), CHARGE.refused);
    assert.equal(voiceCharge(3, "Rate limit (429) and retries exhausted."), CHARGE.refused);
    assert.equal(voiceCharge(3, "API error (HTTP 503). busy"), CHARGE.maybe);
    assert.equal(voiceCharge(3, "API error (HTTP 408)."), CHARGE.maybe);
    assert.equal(voiceCharge(3, "Request timed out after 1 ms"), CHARGE.maybe);
    assert.equal(voiceCharge(4, "disk full"), CHARGE.made);
  });

  it("saves music once and never over an earlier take", async () => {
    let calls = 0;
    const fetcher = async (url, init) => {
      calls += 1;
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
      assert.match(JSON.parse(init.body).input, /^low strings.*Instrumental only, no vocals\.$/s);
      return answer(200, made(MP3));
    };
    assert.match(await ask("music", { fetcher }, "--yes"), /music-1\.mp3\nNobody has heard it yet/);
    assert.match(await ask("music", { fetcher }, "--yes"), /music-2\.mp3/);
    assert.equal(calls, 2);
  });

  const failures = [
    ["a refusal", async () => answer(400, "bad secret"), CHARGE.refused],
    ["a server error", async () => answer(500, "oops"), CHARGE.maybe],
    [
      "no answer",
      async () => Promise.reject(new DOMException("late", "TimeoutError")),
      CHARGE.maybe,
    ],
    [
      "no connection",
      async () => Promise.reject(new TypeError("x", { cause: { code: "ECONNREFUSED" } })),
      CHARGE.none,
    ],
    ["an answer without sound", async () => answer(200, '{"steps":[]}'), CHARGE.maybe],
    ["an answer that is not JSON", async () => answer(200, "<html>"), CHARGE.maybe],
    ["bytes that are not sound", async () => answer(200, made(Buffer.alloc(3000))), CHARGE.made],
  ];
  for (const [name, respond, charge] of failures)
    it(`asks once and saves nothing after ${name}`, async () => {
      let calls = 0;
      const fetcher = () => {
        calls += 1;
        return respond();
      };
      await assert.rejects(ask("music", { fetcher }, "--yes"), (error) => {
        assert.ok(error.message.endsWith(charge), error.message);
        assert.ok(!error.message.includes("secret"));
        return true;
      });
      assert.equal(calls, 1);
      assert.deepEqual(await readdir(out), ["words.txt"]);
    });
});

describe("a list of sounds", () => {
  const items = [
    { name: "line-1", kind: "voice", words: "They came at dusk.", voice: "Kore" },
    { name: "low-wind", kind: "ambience", words: "Low wind" },
    { name: "cello", kind: "music", words: "One low cello" },
  ];
  let list;
  beforeEach(async () => {
    list = join(out, "list.json");
    await writeFile(list, JSON.stringify(items));
  });
  const run = (parts = {}, ...more) =>
    make(["list", "--list", list, "--out", out, ...more], {
      key: "secret",
      fetcher: never,
      run: never,
      ...parts,
    });
  const codeIn = (text) => /--yes ([0-9a-f]{8})/.exec(text)[1];
  const voice = async (command) => {
    await writeFile(command[command.indexOf("--out") + 1], "sound");
    return { code: 0, errors: "" };
  };

  it("prices each sound and the total, and sends nothing without a yes", async () => {
    const text = await run();
    assert.match(text, /- line-1: voice .*about \$0\.03/);
    assert.match(text, /Total: about \$0\.23/);
    assert.match(text, /Nothing was sent/);
    assert.equal(
      dollarsOf({ kind: "voice", model: "gemini-3.8-flash-tts", words: "a ".repeat(250) }),
      0.09,
    );
    await writeFile(list, JSON.stringify([{ ...items[0], model: "new-voice" }]));
    assert.match(await run(), /price not known.*\nThe total is not known/s);
  });

  it("makes exactly the list the yes was for, once", async () => {
    const code = codeIn(await run());
    await writeFile(list, JSON.stringify([{ ...items[0], words: "Changed." }, items[1]]));
    await assert.rejects(run({}, "--yes", code), /yes was for another list/);
    await writeFile(list, JSON.stringify(items));
    let calls = 0;
    const parts = {
      run: voice,
      fetcher: async () => {
        calls += 1;
        return answer(200, made(MP3));
      },
    };
    assert.match(
      await run(parts, "--yes", code),
      /line-1-1\.wav\n.*low-wind-1\.mp3\n.*cello-1\.mp3/,
    );
    assert.equal(calls, 2);
    assert.match(await run(), /cello is made already.*Nothing is left to make/s);
    await assert.doesNotReject(run({}, "--yes", code));
  });

  it("stops at a failure, and never sends what may have been charged again", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return answer(500, "oops");
    };
    const code = codeIn(await run());
    await assert.rejects(run({ run: voice, fetcher }, "--yes", code), (error) => {
      assert.match(error.message, /^low-wind: .*may have been charged/);
      assert.match(error.message, /Made before that: .*line-1-1\.wav/);
      return true;
    });
    assert.equal(calls, 1);
    const after = await run();
    assert.match(after, /low-wind was sent before.*left out/);
    assert.match(after, /- cello: music/);
    assert.doesNotMatch(after, /- low-wind|- line-1/);
    await assert.rejects(run({ fetcher }, "--yes", code), /another list/);
  });

  it("may be asked again for what surely cost nothing", async () => {
    await writeFile(list, JSON.stringify([items[2]]));
    const code = codeIn(await run());
    const refusing = async () => answer(400, "no");
    await assert.rejects(run({ fetcher: refusing }, "--yes", code), /should not be charged/);
    assert.equal(codeIn(await run()), code);
  });

  it("lets only one of two runs send a sound", async () => {
    await writeFile(list, JSON.stringify([items[2]]));
    const code = codeIn(await run());
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return answer(200, made(MP3));
    };
    const both = await Promise.allSettled([1, 2].map(() => run({ fetcher }, "--yes", code)));
    assert.equal(calls, 1);
    assert.ok(both.some(({ status }) => status === "fulfilled"));
    assert.match(await readFile(join(out, "cello.started"), "utf8"), /One low cello/);
  });

  it("refuses a list it cannot be sure of", async () => {
    for (const bad of [
      [],
      [items[0], items[0]],
      [{ ...items[0], name: "../x" }],
      [{ ...items[0], key: "x" }],
    ]) {
      await writeFile(list, JSON.stringify(bad));
      await assert.rejects(run(), /list|same name|needs a "name"|does not belong/);
    }
  });
});
