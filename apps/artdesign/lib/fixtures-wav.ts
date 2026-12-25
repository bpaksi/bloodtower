// A made-up recording for tests: a hum that dies away, as a voice does at the end of a line.
export function tone(options: {
  ms: number;
  rate?: number;
  level?: number;
  /** How long it takes to die away. Nought stops it at full loudness. */
  tailMs?: number;
}): Uint8Array<ArrayBuffer> {
  const { ms, rate = 24000, level = 0.4, tailMs = 200 } = options;
  const count = Math.round((ms / 1000) * rate);
  const bytes = new Uint8Array(44 + count * 2);
  const view = new DataView(bytes.buffer);
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, count * 2, true);
  const tail = (tailMs / 1000) * rate;
  for (let at = 0; at < count; at++) {
    const fade = tail === 0 ? 1 : Math.min(1, (count - at) / tail);
    const value = Math.sin((at / rate) * 2 * Math.PI * 180) * level * fade ** 2;
    view.setInt16(44 + at * 2, Math.round(value * 32767), true);
  }
  return bytes;
}
