// Makes the workshop campfire loop (#1347) from nothing but arithmetic: no recording and no model.
// Everything wraps round the end of the minute, so the last sample runs into the first.
//
//   node packs/workshop/sources/campfire-sound.mjs campfire.wav
//   afconvert campfire.wav campfire.m4a -f m4af -d aac -b 192000 -q 127
import { writeFileSync } from "node:fs";
import process from "node:process";

const RATE = 48_000;
const SECONDS = 60;
const N = RATE * SECONDS;
const TARGET_LUFS = -30;

/** A seeded generator (mulberry32), so the same minute comes out every time. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const random = seeded(1347);
const between = (low, high) => low + random() * (high - low);

/** A biquad from the RBJ cookbook. */
function biquad(type, hz, q) {
  const w = (2 * Math.PI * hz) / RATE;
  const alpha = Math.sin(w) / (2 * q);
  const cos = Math.cos(w);
  const [b0, b1, b2] = {
    low: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2],
    high: [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2],
    band: [alpha, 0, -alpha],
  }[type];
  const a0 = 1 + alpha;
  return [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
}

function filter(input, [b0, b1, b2, a1, a2], lead = 0) {
  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  // `lead` runs the end of a loop through first, so the filter is already moving at sample 0.
  for (let i = -lead; i < input.length; i++) {
    const x = input[(i + input.length) % input.length];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    if (i >= 0) out[i] = y;
  }
  return out;
}
const looped = (input, ...filters) =>
  filters.reduce((signal, next) => filter(signal, next, RATE), input);

const rms = (signal) => Math.sqrt(signal.reduce((sum, v) => sum + v * v, 0) / signal.length);
const noise = (length) => Float64Array.from({ length }, () => random() * 2 - 1);

/** A slow unevenness whose every wave fits the minute a whole number of times. */
function drift(depth, cycles) {
  const waves = cycles.map((count) => [count, random() * 2 * Math.PI]);
  return (i) =>
    1 +
    (depth / waves.length) *
      waves.reduce((sum, [count, at]) => sum + Math.sin((2 * Math.PI * count * i) / N + at), 0);
}

const left = new Float64Array(N);
const right = new Float64Array(N);

/** The steady burn: a low soft roar and a faint hiss, each ear with its own noise. */
for (const channel of [left, right]) {
  const roar = looped(noise(N), biquad("low", 320, 0.6), biquad("high", 70, 0.7));
  const flutter = looped(noise(N), biquad("low", 7, 0.7));
  const hiss = looped(noise(N), biquad("high", 2500, 0.7), biquad("low", 7000, 0.7));
  const roarGain = 0.011 / rms(roar);
  const flutterGain = 0.35 / rms(flutter);
  const hissGain = 0.0022 / rms(hiss);
  const swell = drift(0.35, [5, 8, 13]);
  const breathe = drift(0.6, [7, 11, 17]);
  for (let i = 0; i < N; i++) {
    const lick = Math.max(0.2, 1 + flutter[i] * flutterGain);
    channel[i] += roar[i] * roarGain * swell(i) * lick + hiss[i] * hissGain * breathe(i);
  }
}

/** Add a short sound at a time and a place between the ears, carrying over the end to the start. */
function place(signal, at, pan, level) {
  let peak = 0;
  for (const v of signal) peak = Math.max(peak, Math.abs(v));
  const angle = ((pan + 1) * Math.PI) / 4;
  for (let i = 0; i < signal.length; i++) {
    const v = (signal[i] / peak) * level;
    const j = (Math.round(at * RATE) + i) % N;
    left[j] += v * Math.cos(angle);
    right[j] += v * Math.sin(angle);
  }
}

/** Noise that starts at once and dies away, rung through a band. */
function tick(seconds, hz, q) {
  const length = Math.ceil(seconds * RATE * 6);
  const burst = noise(length);
  for (let i = 0; i < length; i++) {
    burst[i] *= Math.min(1, i / 12) * Math.exp(-i / (seconds * RATE));
  }
  return filter(burst, biquad("band", hz, q));
}
const pitch = (low, high) => low * (high / low) ** random();

/** Dry crackle: uneven, in little flurries with quiet between. */
for (let at = between(0, 0.3); at < SECONDS; at += -Math.log(1 - random()) * 0.38) {
  const flurry = random() < 0.25 ? 3 + Math.floor(random() * 9) : 1;
  const pan = between(-0.45, 0.45);
  const level = 0.012 + 0.11 * random() ** 4;
  for (let n = 0, t = at; n < flurry; n++, t += between(0.008, 0.09)) {
    const snap = tick(between(0.0006, 0.004), pitch(1200, 6500), between(0.8, 3));
    place(snap, t, pan + between(-0.1, 0.1), level * between(0.35, 1));
  }
}

/** A sap pop now and then, lower and rounder. */
for (let at = between(1, 4); at < SECONDS; at += between(3, 8)) {
  const pan = between(-0.3, 0.3);
  place(tick(between(0.006, 0.014), pitch(350, 900), between(3, 6)), at, pan, between(0.07, 0.15));
  place(tick(0.001, pitch(2500, 5000), 1.2), at, pan, between(0.04, 0.09));
}

/** A log settling: a soft knock, a shifting rustle and a few embers let loose. */
for (const at of [11.4, 29.8, 47.1]) {
  const pan = between(-0.25, 0.25);
  place(tick(0.05, between(110, 160), 2.5), at, pan, 0.11);
  place(tick(0.03, between(230, 320), 3), at + between(0.09, 0.18), pan, 0.06);
  const rustle = filter(noise(RATE), biquad("band", 900, 0.7));
  for (let i = 0; i < rustle.length; i++) {
    rustle[i] *= Math.sin((Math.PI * i) / rustle.length) ** 2 * random();
  }
  place(rustle, at + 0.05, pan, 0.03);
  for (let n = 0; n < 22; n++) {
    const after = 0.1 + random() ** 2 * 1.6;
    const ember = tick(between(0.0005, 0.003), pitch(1500, 6000), 1.5);
    place(ember, at + after, pan + between(-0.3, 0.3), between(0.01, 0.055));
  }
}

/** Integrated loudness after ITU-R BS.1770: K weighting, 400 ms blocks, both gates. */
function lufs(channels) {
  const weighted = channels.map((channel) =>
    looped(
      channel,
      [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
      [1, -2, 1, -1.99004745483398, 0.99007225036621],
    ),
  );
  const size = RATE * 0.4;
  const blocks = [];
  for (let start = 0; start + size <= N; start += RATE * 0.1) {
    let power = 0;
    for (const channel of weighted) {
      let sum = 0;
      for (let i = start; i < start + size; i++) sum += channel[i] * channel[i];
      power += sum / size;
    }
    blocks.push(power);
  }
  const loudness = (power) => -0.691 + 10 * Math.log10(power);
  const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
  const audible = blocks.filter((power) => loudness(power) > -70);
  const gate = loudness(mean(audible)) - 10;
  return loudness(mean(audible.filter((power) => loudness(power) > gate)));
}

const gain = 10 ** ((TARGET_LUFS - lufs([left, right])) / 20);
let peak = 0;
const data = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  for (const [c, channel] of [left, right].entries()) {
    const v = channel[i] * gain;
    peak = Math.max(peak, Math.abs(v));
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32_767), i * 4 + c * 2);
  }
}

const head = Buffer.alloc(44);
head.write("RIFF", 0);
head.writeUInt32LE(36 + data.length, 4);
head.write("WAVEfmt ", 8);
head.writeUInt32LE(16, 16);
head.writeUInt16LE(1, 20);
head.writeUInt16LE(2, 22);
head.writeUInt32LE(RATE, 24);
head.writeUInt32LE(RATE * 4, 28);
head.writeUInt16LE(4, 32);
head.writeUInt16LE(16, 34);
head.write("data", 36);
head.writeUInt32LE(data.length, 40);

const out = process.argv[2];
if (!out) throw new Error("Say where to write the WAV.");
writeFileSync(out, Buffer.concat([head, data]));
console.log(
  `${out}: ${SECONDS} s, ${TARGET_LUFS} LUFS, peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`,
);
