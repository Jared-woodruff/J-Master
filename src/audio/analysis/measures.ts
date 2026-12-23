// What a song does along the way: how much bottom, middle, top end and width
// it has, every half second. RIDE draws these lines (so you can see what you
// are riding) and works its suggestions out from them.
import { FftPlan } from '../dsp/fft';

export interface Measures {
  /** Seconds from one step to the next; step i covers [i, i + 1) × stepSec. */
  stepSec: number;
  /** Energy per step in each of MEASURE_BANDS (both sides together). */
  bands: number[][];
  /** Energy per step of what the sides share, and of what they don't. */
  mid: number[];
  side: number[];
}

/** Hz. The gaps between them keep one band's edge out of the next. */
export const MEASURE_BANDS: readonly (readonly [number, number])[] = [
  [60, 250], [250, 1000], [1000, 4000], [4500, 9000], [10000, 16000],
];
const LOW = 0, BODY = 1, MIDS = 2, HARSH = 3, TOP = 4;

export type MeasureLine = 'tilt' | 'presence' | 'top' | 'harsh' | 'width';

/** What each line is called where it is drawn. */
export const MEASURE_NAME: Record<MeasureLine, string> = {
  tilt: 'BRIGHTNESS', presence: 'PRESENCE', top: 'TOP END', harsh: 'HARSHNESS', width: 'WIDTH',
};

const STEP_SEC = 0.5;
const SIZE = 2048;
/** Windows looked at per step. */
const LOOKS = 4;
/** Below this mean power (about −80 dBFS) a step is silence: it has no balance to measure. */
const SILENT = 1e-8;

export function measureTrack(L: Float32Array, R: Float32Array, fs: number): Measures {
  const n = L.length;
  const step = Math.max(SIZE, Math.round(STEP_SEC * fs));
  const steps = Math.max(1, Math.ceil(n / step));
  const plan = new FftPlan(SIZE);
  const win = new Float64Array(SIZE);
  let power = 0;
  for (let i = 0; i < SIZE; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE);
    power += win[i] * win[i];
  }
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  const edges = MEASURE_BANDS.map(([a, b]) => [
    Math.max(1, Math.round((a * SIZE) / fs)),
    Math.min(SIZE / 2 - 1, Math.round((b * SIZE) / fs)),
  ]);
  const bands = MEASURE_BANDS.map(() => new Array<number>(steps).fill(0));
  const mid = new Array<number>(steps).fill(0), side = new Array<number>(steps).fill(0);
  // One transform carries both sides (left as the real part, right as the
  // imaginary): a bin and its mirror together hold the energy of the two,
  // and a side that is out of phase is counted, not cancelled.
  const scale = 1 / (2 * power * SIZE * LOOKS);
  for (let s = 0; s < steps; s++) {
    const from = s * step, to = Math.min(n, from + step);
    let m = 0, d = 0;
    for (let i = from; i < to; i++) {
      const a = 0.5 * (L[i] + R[i]), b = 0.5 * (L[i] - R[i]);
      m += a * a;
      d += b * b;
    }
    mid[s] = m / step;
    side[s] = d / step;
    for (let k = 0; k < LOOKS; k++) {
      const at = from + Math.floor(((step - SIZE) * k) / Math.max(1, LOOKS - 1));
      for (let i = 0; i < SIZE; i++) {
        const j = at + i;
        re[i] = j < n ? L[j] * win[i] : 0;
        im[i] = j < n ? R[j] * win[i] : 0;
      }
      plan.forward(re, im);
      for (let b = 0; b < edges.length; b++) {
        let e = 0;
        for (let q = edges[b][0]; q <= edges[b][1]; q++) {
          const z = SIZE - q;
          e += re[q] * re[q] + im[q] * im[q] + re[z] * re[z] + im[z] * im[z];
        }
        bands[b][s] += e * scale;
      }
    }
  }
  return { stepSec: step / fs, bands, mid, side };
}

const db = (x: number) => 10 * Math.log10(x);

/** The energies behind a line, per band: what goes over what. */
export function bandRatio(line: Exclude<MeasureLine, 'width'>, e: ArrayLike<number>): number {
  switch (line) {
    case 'top': return e[TOP] / e[MIDS];
    case 'harsh': return e[HARSH] / (e[BODY] + e[MIDS]);
    case 'tilt': return (e[MIDS] + e[HARSH] + e[TOP]) / (e[LOW] + e[BODY]);
    case 'presence': return e[MIDS] / e[BODY];
  }
}

function ratioOf(m: Measures, line: MeasureLine, over: (x: readonly number[]) => number): number {
  return line === 'width' ? over(m.side) / over(m.mid) : bandRatio(line, m.bands.map(over));
}

/**
 * A line in dB, one value per step, each from the energies of the step and
 * its `reach` neighbours either side (a second and a half when it is one).
 * Silence has no value (NaN).
 */
export function measureLine(m: Measures, line: MeasureLine, reach = 1): Float32Array {
  const n = m.mid.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - reach), z = Math.min(n, i + reach + 1);
    const sum = (x: readonly number[]) => { let e = 0; for (let k = a; k < z; k++) e += x[k]; return e; };
    if ((sum(m.mid) + sum(m.side)) / (z - a) < SILENT) { out[i] = NaN; continue; }
    out[i] = db(Math.max(1e-9, ratioOf(m, line, (x) => sum(x) + 1e-15)));
  }
  return out;
}

/**
 * The same over a stretch of the song: from the energies together, so the
 * loud moments in it say what it sounds like, as they do by ear.
 */
export function measureOver(m: Measures, line: MeasureLine, startSec: number, endSec: number): number {
  const n = m.mid.length;
  const a = Math.max(0, Math.min(n - 1, Math.ceil(startSec / m.stepSec)));
  const z = Math.max(a + 1, Math.min(n, Math.floor(endSec / m.stepSec)));
  const sum = (x: readonly number[]) => { let e = 0; for (let k = a; k < z; k++) e += x[k]; return e; };
  if ((sum(m.mid) + sum(m.side)) / (z - a) < SILENT) return NaN;
  return db(Math.max(1e-9, ratioOf(m, line, (x) => sum(x) + 1e-15)));
}
