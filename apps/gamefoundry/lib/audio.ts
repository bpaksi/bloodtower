// Waveform peaks and integrated loudness (ITU-R BS.1770-4, LUFS) of decoded audio. Pure: the audio
// editor decodes with Web Audio and hands the channel data here. A value that cannot be measured is
// `undefined` (shown as unavailable), never 0.

/** Max absolute sample per bucket, 0..1, across channels. */
export function peaks(channels: readonly Float32Array[], buckets: number): number[] {
  const length = channels[0]?.length ?? 0;
  if (length === 0 || buckets <= 0) return [];
  const size = Math.max(1, Math.floor(length / buckets));
  const out: number[] = [];
  for (let start = 0; start < length && out.length < buckets; start += size) {
    let max = 0;
    for (const data of channels) {
      const end = Math.min(length, start + size);
      for (let i = start; i < end; i++) {
        const v = Math.abs(data[i] ?? 0);
        if (v > max) max = v;
      }
    }
    out.push(Math.min(1, max));
  }
  return out;
}

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** The two K-weighting stages for a sample rate (libebur128's derivation of the BS.1770 filters). */
function kWeighting(rate: number): [Biquad, Biquad] {
  // Stage 1: high shelf.
  let k = Math.tan((Math.PI * 1681.974450955533) / rate);
  let q = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf: Biquad = {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
  // Stage 2: high pass.
  k = Math.tan((Math.PI * 38.13547087602444) / rate);
  q = 0.5003270373238773;
  a0 = 1 + k / q + k * k;
  const highPass: Biquad = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
  return [shelf, highPass];
}

function filter(data: ArrayLike<number>, f: Biquad): Float64Array {
  const out = new Float64Array(data.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i] ?? 0;
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

const loudness = (power: number): number => -0.691 + 10 * Math.log10(power);

/**
 * Integrated loudness in LUFS for mono or stereo audio (every channel weighted 1). `undefined`
 * when there is less than one 400 ms block or every block is gated out (silence).
 */
export function integratedLufs(
  channels: readonly Float32Array[],
  rate: number,
): number | undefined {
  const length = channels[0]?.length ?? 0;
  const block = Math.round(rate * 0.4);
  const step = Math.round(rate * 0.1);
  if (channels.length === 0 || rate <= 0 || length < block) return undefined;
  const [shelf, highPass] = kWeighting(rate);
  const weighted = channels.map((data) => filter(filter(data, shelf), highPass));
  const powers: number[] = [];
  for (let start = 0; start + block <= length; start += step) {
    let sum = 0;
    for (const data of weighted) {
      let ms = 0;
      for (let i = start; i < start + block; i++) ms += (data[i] ?? 0) ** 2;
      sum += ms / block;
    }
    powers.push(sum);
  }
  const absolute = powers.filter((p) => p > 0 && loudness(p) > -70);
  if (absolute.length === 0) return undefined;
  const mean = (list: number[]) => list.reduce((s, p) => s + p, 0) / list.length;
  const relativeGate = loudness(mean(absolute)) - 10;
  const gated = absolute.filter((p) => loudness(p) > relativeGate);
  if (gated.length === 0) return undefined;
  return loudness(mean(gated));
}

/** `-16.2 LUFS`, or `unavailable` (never 0). */
export const formatLufs = (value: number | undefined): string =>
  value === undefined || !Number.isFinite(value) ? "unavailable" : `${value.toFixed(1)} LUFS`;
