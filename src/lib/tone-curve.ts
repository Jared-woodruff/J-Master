// The settings' tone as one response: what Tone, Shape, Air, a matched song
// and the equaliser's bands add up to, in dB at each frequency. Tuned by the
// chain's own filter functions, so the curve on screen is the curve you hear.
// (What moves with the music, Smooth and the parts among it, has no fixed
// response to draw.)
import { Biquad } from '../audio/dsp/biquad';
import {
  MATCH_MIN_DB, biquadDb, tuneAir, tuneBand, tuneMatch, tuneShape, tuneTone,
} from '../audio/dsp/eqband';
import { eqBandActive, type AdvEqBand } from '../audio/dsp/params';

export interface ToneSettings {
  tone: number;
  shape: number;
  air: number;
  matchEqGains: readonly number[];
  advEq: readonly AdvEqBand[];
}

export interface ToneCurves {
  /** Everything together, as the MID and as the SIDE hear it. */
  mid: Float32Array;
  side: Float32Array;
  /** The EQ's own bands alone (the line its handles sit on). */
  eqMid: Float32Array;
  eqSide: Float32Array;
  /** A band treats the MID and the SIDE apart. */
  split: boolean;
}

/** `n` frequencies from `lo` to `hi`, evenly spaced by ear (logarithmically). */
export function logFreqs(n: number, lo: number, hi: number): Float32Array {
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = lo * Math.pow(hi / lo, i / (n - 1));
  return f;
}

export function toneCurves(s: ToneSettings, freqs: Float32Array, fs: number): ToneCurves {
  const n = freqs.length;
  const eqMid = new Float32Array(n);
  const eqSide = new Float32Array(n);
  let split = false;
  const a = new Biquad(), b = new Biquad();
  for (const band of s.advEq) {
    if (!eqBandActive(band)) continue;
    const ch = band.ch ?? 'stereo';
    if (ch !== 'stereo') split = true;
    tuneBand(a, fs, band);
    for (let i = 0; i < n; i++) {
      const db = biquadDb(a, fs, freqs[i]);
      if (ch !== 'side') eqMid[i] += db;
      if (ch !== 'mid') eqSide[i] += db;
    }
  }
  const shared = new Float32Array(n);
  const add = (bq: Biquad) => { for (let i = 0; i < n; i++) shared[i] += biquadDb(bq, fs, freqs[i]); };
  if (s.tone !== 0) { tuneTone(a, b, fs, s.tone); add(a); add(b); }
  if (s.shape !== 0) { tuneShape(a, b, fs, s.shape); add(a); add(b); }
  if (s.air !== 0) { tuneAir(a, fs, s.air); add(a); }
  s.matchEqGains.forEach((g, i) => {
    if (Math.abs(g) < MATCH_MIN_DB) return;
    tuneMatch(a, fs, i, g);
    add(a);
  });
  const mid = shared.slice(), side = shared.slice();
  for (let i = 0; i < n; i++) { mid[i] += eqMid[i]; side[i] += eqSide[i]; }
  return { mid, side, eqMid, eqSide, split };
}
