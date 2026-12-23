// A lane's waveform as columns of pixels, on the waveform's own time axis.
// Pure: no DOM, no store.
import type { LaneWave } from '../audio/analysis/stem-fit';
import type { LiveWave } from '../audio/recorder';

/** From this many pieces to a pixel on, a coarser copy says the same. */
const COARSE = 16;
const kept = new WeakMap<LaneWave, { peak: number; wide: LaneWave }>();

function summed(w: LaneWave): { peak: number; wide: LaneWave } {
  let got = kept.get(w);
  if (!got) {
    const n = Math.ceil(w.mins.length / COARSE);
    const wide = { spb: w.spb * COARSE, mins: new Float32Array(n), maxs: new Float32Array(n) };
    let peak = 0;
    for (let k = 0; k < w.mins.length; k++) {
      const i = Math.floor(k / COARSE);
      if (w.mins[k] < wide.mins[i]) wide.mins[i] = w.mins[k];
      if (w.maxs[k] > wide.maxs[i]) wide.maxs[i] = w.maxs[k];
      peak = Math.max(peak, w.maxs[k], -w.mins[k]);
    }
    kept.set(w, got = { peak, wide });
  }
  return got;
}

/** The loudest sample of a lane. */
export const lanePeak = (w: LaneWave): number => summed(w).peak;

/**
 * How far a lane is blown up to be seen: the loudest one fills its row, a
 * quieter one gets some help, and one with next to nothing on it looks it.
 */
export const laneZoom = (peak: number, loudest: number): number => (loudest > 0 ? 1 / Math.max(peak, loudest * 0.22) : 0);

/** The lowest and highest sample under each of `n` pixels, the first of which begins `from` samples into the lane. */
export function laneColumns(w: LaneWave, from: number, perPx: number, n: number, lo: Float32Array, hi: Float32Array): void {
  const { spb, mins, maxs } = perPx >= w.spb * COARSE ? summed(w).wide : w;
  for (let x = 0; x < n; x++) {
    const a = Math.floor((from + x * perPx) / spb), b = Math.max(a + 1, Math.ceil((from + (x + 1) * perPx) / spb));
    let l = 0, h = 0;
    for (let k = Math.max(0, a); k < Math.min(mins.length, b); k++) {
      if (mins[k] < l) l = mins[k];
      if (maxs[k] > h) h = maxs[k];
    }
    lo[x] = l;
    hi[x] = h;
  }
}

/** Where in a recording the lap under way begins: the song only ever jumps back at a loop's end. */
export function lapStart(at: readonly number[]): number {
  let k = at.length - 1;
  while (k > 0 && at[k] > at[k - 1]) k--;
  return Math.max(0, k);
}

/** The same columns from pieces [a, b) of a recording that is still coming in; `from` is a sample of the song. */
export function liveColumns(w: LiveWave, a: number, b: number, from: number, perPx: number, n: number, lo: Float32Array, hi: Float32Array): void {
  lo.fill(0, 0, n);
  hi.fill(0, 0, n);
  for (let k = a; k < b; k++) {
    const x0 = Math.floor((w.at[k] - from) / perPx), x1 = Math.max(x0 + 1, Math.ceil((w.at[k] + w.piece - from) / perPx));
    for (let x = Math.max(0, x0); x < Math.min(n, x1); x++) {
      if (w.lo[k] < lo[x]) lo[x] = w.lo[k];
      if (w.hi[k] > hi[x]) hi[x] = w.hi[k];
    }
  }
}
