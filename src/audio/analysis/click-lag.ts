// The TIMING check: clicks played through the headphones and heard back by
// the microphone say how long the way out and back really is. No driver's
// own figure is as good (a Bluetooth pair can be a fifth of a second off it).
import { fft } from '../dsp/fft';

/**
 * How many samples after its place in `x` each click is heard: `at` are the
 * samples the clicks were due at, `click` is what they sound like. The same
 * lag must show for most of them. Null when they weren't heard, or not
 * alike: a room too loud, a microphone too far away. (No lag is looked for
 * past the next click, which would pass for this one come late.)
 */
export function clickLag(x: Float32Array, at: readonly number[], click: Float32Array, fs: number, mostSec = 0.42): number | null {
  let apart = Infinity;
  for (let i = 1; i < at.length; i++) apart = Math.min(apart, at[i] - at[i - 1]);
  const reach = Math.round(Math.min(mostSec * fs, apart - click.length)), size = 1 << Math.ceil(Math.log2(reach + 2 * click.length));
  const cr = new Float64Array(size), ci = new Float64Array(size);
  let ec = 0;
  for (let i = 0; i < click.length; i++) { cr[i] = click[i]; ec += click[i] * click[i]; }
  fft(cr, ci);
  const found: { lag: number; sure: number }[] = [];
  for (const start of at) {
    const from = Math.round(start);
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < reach + click.length; i++) re[i] = x[from + i] ?? 0;
    // How loud the sound under the click would be at each lag: a match is one of shape, not of loudness.
    const under = new Float64Array(reach);
    let e = 0;
    for (let i = 0; i < click.length; i++) e += re[i] * re[i];
    for (let k = 0; k < reach; k++) { under[k] = e; e += re[k + click.length] ** 2 - re[k] ** 2; }
    let loud = 0;
    for (let k = 0; k < reach; k++) loud = Math.max(loud, under[k]);
    if (!(loud > 1e-9)) continue;
    fft(re, im);
    for (let i = 0; i < size; i++) {
      const a = re[i] * cr[i] + im[i] * ci[i], b = im[i] * cr[i] - re[i] * ci[i];
      re[i] = a; im[i] = -b;
    }
    fft(re, im);
    let best = -1, top = 0;
    for (let k = 0; k < reach; k++) {
      // (Never judged on next to nothing: silence has every shape.)
      const v = Math.abs(re[k] / size) / Math.sqrt(ec * Math.max(under[k], loud * 0.02));
      if (v > top) { top = v; best = k; }
    }
    if (best >= 0 && top > 0.35) found.push({ lag: best, sure: top });
  }
  if (found.length < Math.max(2, Math.ceil(at.length / 2))) return null;
  const lags = found.map((f) => f.lag).sort((a, b) => a - b);
  const mid = lags[lags.length >> 1];
  const same = lags.filter((l) => Math.abs(l - mid) <= 0.004 * fs);
  if (same.length < Math.max(2, Math.ceil(at.length / 2))) return null;
  return same.reduce((s, l) => s + l, 0) / same.length;
}
