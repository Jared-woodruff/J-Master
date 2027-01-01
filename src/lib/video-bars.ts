// What moves in a song's video: how loud each range of it is at a moment,
// from the bass on the left to the highs on the right. The window reads the
// sound card's last samples with it, the file the master's own.
import { FftPlan } from '../audio/dsp/fft';

export const BARS_FFT = 2048;
const LOWEST = 45, HIGHEST = 13000;
/** Music gets quieter towards the highs by about this much an octave: without it only the bass would move. */
const TILT_DB = 4.8;
/** From resting to full height, in dB. */
const REACH_DB = 38;
/** A bar stands at full height this far under the song's loudness: no single range is ever as loud as all of them. */
const FULL_DB = -12;
/** How fast a bar sinks back, in heights a second. */
const FALL = 2.1;

export class Bars {
  /** 0..1 each. */
  readonly at: Float32Array;
  private readonly plan = new FftPlan(BARS_FFT);
  private readonly re = new Float64Array(BARS_FFT);
  private readonly im = new Float64Array(BARS_FFT);
  private readonly window: Float64Array;
  private readonly edges: Float64Array;
  private readonly tilt: Float64Array;

  constructor(count: number, sampleRate: number) {
    this.at = new Float32Array(count);
    this.window = Float64Array.from({ length: BARS_FFT }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / BARS_FFT)) * (2 / BARS_FFT));
    const hz = (i: number) => LOWEST * (HIGHEST / LOWEST) ** (i / count);
    this.edges = Float64Array.from({ length: count + 1 }, (_, i) => (hz(i) * BARS_FFT) / sampleRate);
    this.tilt = Float64Array.from({ length: count }, (_, i) => TILT_DB * Math.log2(hz(i + 0.5) / 1000));
  }

  /**
   * The BARS_FFT samples from `from` on, of a song this loud (LUFS), `sec`
   * after the last reading. Before the song and after it is silence.
   */
  read(l: Float32Array, r: Float32Array, from: number, lufs: number, sec: number): Float32Array {
    for (let i = 0; i < BARS_FFT; i++) {
      this.re[i] = ((l[from + i] ?? 0) + (r[from + i] ?? 0)) * 0.5 * this.window[i];
      this.im[i] = 0;
    }
    this.plan.forward(this.re, this.im);
    const top = lufs + FULL_DB;
    for (let b = 0; b < this.at.length; b++) {
      const db = 20 * Math.log10(this.loudest(this.edges[b], this.edges[b + 1]) + 1e-9) + this.tilt[b];
      const to = Math.max(0, Math.min(1, 1 + (db - top) / REACH_DB));
      this.at[b] = Math.max(to, this.at[b] - FALL * sec);
    }
    return this.at;
  }

  /** How they stand while nothing plays: the song's balance on average (dB per bin, from 0 Hz to half the sample rate). */
  rest(db: Float32Array | null, lufs: number): Float32Array {
    if (!db) return this.at.fill(0);
    const k = (db.length * 2) / BARS_FFT;
    for (let b = 0; b < this.at.length; b++) {
      const from = Math.floor(this.edges[b] * k), to = Math.max(from + 1, Math.ceil(this.edges[b + 1] * k));
      let top = -200;
      for (let i = from; i < to && i < db.length; i++) top = Math.max(top, db[i]);
      // An average lies this far under the moments it is made of.
      this.at[b] = Math.max(0, Math.min(1, 1 + (top + 9 + this.tilt[b] - lufs - FULL_DB) / REACH_DB));
    }
    return this.at;
  }

  /** The largest magnitude between two places on the line of bins, which may both lie within one. */
  private loudest(a: number, b: number): number {
    const mag = (k: number) => Math.hypot(this.re[k], this.im[k]);
    const between = (x: number) => { const k = Math.floor(x), f = x - k; return mag(k) * (1 - f) + mag(k + 1) * f; };
    let m = Math.max(between(a), between(b));
    for (let k = Math.ceil(a); k < b; k++) m = Math.max(m, mag(k));
    return m;
  }
}
