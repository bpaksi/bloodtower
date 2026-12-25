import { describe, expect, it } from "vitest";
import { tone } from "./fixtures-wav.ts";
import { doubtOf, heardIn, joinWavs, readWav } from "./wav.ts";

describe("a WAV recording", () => {
  it("is measured from its samples", () => {
    const wav = readWav(tone({ ms: 1500 }), "a.wav");
    expect(wav).toMatchObject({ rate: 24000, channels: 1, bits: 16 });
    expect(wav.ms).toBeCloseTo(1500);
    expect(heardIn(wav)).toEqual({ silent: false, stops: false });
  });

  it("is refused when it is shorter than it says, or not a WAV", () => {
    const whole = tone({ ms: 1000 });
    expect(() => readWav(whole.subarray(0, whole.length / 2), "b.wav")).toThrow(
      /b\.wav is cut off: 50%/,
    );
    expect(() => readWav(new Uint8Array(60), "c.wav")).toThrow(/not a WAV/);
    expect(() => readWav(tone({ ms: 0 }), "d.wav")).toThrow(/no sound/);
  });

  it("takes a length its writer did not know as the rest of the file", () => {
    const bytes = tone({ ms: 1000 });
    new DataView(bytes.buffer).setUint32(40, 0xffffffff, true);
    expect(readWav(bytes, "e.wav").ms).toBeCloseTo(1000);
  });

  it("hears silence, and a voice that stops in the middle", () => {
    expect(heardIn(readWav(tone({ ms: 500, level: 0 }), "f.wav"))).toMatchObject({ silent: true });
    const cut = heardIn(readWav(tone({ ms: 500, tailMs: 0 }), "g.wav"));
    expect(cut).toEqual({ silent: false, stops: true });
    expect(doubtOf(500, "Winter", true)).toMatch(/still speaking/);
    expect(doubtOf(500, "Winter is here, and it is long and cold.", false)).toMatch(/very short/);
    expect(doubtOf(3000, "Winter is here, and it is long and cold.", false)).toBeUndefined();
  });

  it("joins parts and says when each is spoken", () => {
    const part = (ms: number) => ({ name: `${ms}.wav`, wav: readWav(tone({ ms }), `${ms}.wav`) });
    const { bytes, times } = joinWavs([part(1000), part(500), part(250)]);
    expect(times).toEqual([
      { startMs: 0, endMs: 1000 },
      { startMs: 1000, endMs: 1500 },
      { startMs: 1500, endMs: 1750 },
    ]);
    expect(readWav(bytes, "all.wav").ms).toBeCloseTo(1750);
    const other = { name: "h.wav", wav: readWav(tone({ ms: 500, rate: 48000 }), "h.wav") };
    expect(() => joinWavs([part(500), other])).toThrow(/h\.wav is 48000 Hz/);
  });
});
