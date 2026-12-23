/** The metronome's click: 20 ms of a high C, or of the G above it on the first beat of a bar. */
export function makeClick(fs: number, accent: boolean): Float32Array {
  const len = Math.round(fs * 0.02), freq = accent ? 1568 : 1047;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / fs) * Math.exp(-i / (len * 0.28)) * 0.24;
  return out;
}
