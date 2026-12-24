import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";
import { CHARGE, estimateOf, make, voiceCharge, voiceCommand } from "../sound.mjs";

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
