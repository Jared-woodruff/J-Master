// Remove shimmer: finds the metallic flicker in a generated song's top end.
//
// A generator (and any starved codec) guesses the highs in small tiles of
// time and frequency, and its guesses jump: narrow stripes of a cymbal or a
// voice go up and down dozens of times a second while the ones beside them
// stand still. Real highs move together: a hat lights the whole top end at
// once, a cymbal dies away evenly.
//
// The whole song is at hand, so the finding is done once, looking both ways
// in time. Each tile's level is held against what its stripe usually does
// just before and after, less what the top end does as a whole. What is left
// is the stripe moving by itself. Some of that is natural (noise jitters,
// partials beat), so every stretch of the song first says how much: only the
// share of the movement beyond what noise does by itself is taken back.
//
// What comes out is a SIGNAL: what would have to go. The knob takes away as
// much of it as it says, live, and at 0 nothing has touched the song.
// SMOOTH, by contrast, turns the whole harsh band down.
//
// Steady things are left alone by design, whatever their pattern: this
// evens out jumps, it does not disguise where a song came from.
import { FftPlan } from '../dsp/fft';

const N = 512, HOP = N / 4;
/** Where it works (Hz), with this much more on each side to listen to. */
const FROM_HZ = 4300, TO_HZ = 16500, EDGE_HZ = 1500;
/** A tile's level is read over this width (Hz). */
const TILE_HZ = 420;
/** What a stripe usually does: this long before and after (s). */
const USUAL_SEC = 0.16;
/** The top end as a whole (Hz around a stripe), and the movement of it that counts as none (dB). */
const TOP_HZ = 12000, TOP_DEAD_DB = 1;
/** When everything jumps at once, a stripe may stand this much further out per dB of it. */
const ONSET = 0.08;
/** The stretch of song that says how much of the movement is more than natural. */
const PROOF_SEC = 1.6, PROOF_HZ = 800;
/** Never more than this taken from a flare, or given to a dropout (dB). */
const MAX_CUT_DB = 16, MAX_LIFT_DB = 10;
/** How far noise's own tiles stray (dB², both sides different), and how much further as the sides become one (really 2.15 times: less than that, so a flicker on a centred voice is not taken for noise). */
const NOISE_VAR = 2.7, NOISE_MONO = 1.4;
/** Tiles under this (dB, of an FFT bin) are as good as silent. */
const FLOOR_DB = -45;
/** The song is worked through in stretches of this many frames (about 16 s). */
const STRETCH = 6144;
/** How the sides relate is read over cells of this many frames and bins. */
const CELL_T = 96, CELL_F = 8;

export interface Shimmer {
  /** What would have to go, as long as the song. */
  l: Float32Array;
  r: Float32Array;
}

interface Stretch {
  /** Rows of the song's frames from `first` on, `cols` tiles each. */
  first: number;
  cols: number;
  /** How far each stripe moves by itself (dB), and the share of that to take back (0..1). */
  alone: Float32Array;
  share: Float32Array;
  level: Float32Array;
}

/** The mean over ±h rows, at the ends over what there is. */
function overTime(a: Float32Array, rows: number, cols: number, h: number, out: Float32Array): void {
  const run = new Float64Array(cols);
  let from = 0, to = -1;
  for (let t = 0; t < rows; t++) {
    const lo = Math.max(0, t - h), hi = Math.min(rows - 1, t + h);
    while (to < hi) { to++; const o = to * cols; for (let k = 0; k < cols; k++) run[k] += a[o + k]; }
    while (from < lo) { const o = from * cols; for (let k = 0; k < cols; k++) run[k] -= a[o + k]; from++; }
    const n = hi - lo + 1, o = t * cols;
    for (let k = 0; k < cols; k++) out[o + k] = run[k] / n;
  }
}

/** The mean over ±h tiles of each row, at the ends over what there is. */
function overTiles(a: Float32Array, rows: number, cols: number, h: number, out: Float32Array): void {
  const sum = new Float64Array(cols + 1);
  for (let t = 0; t < rows; t++) {
    const o = t * cols;
    for (let k = 0; k < cols; k++) sum[k + 1] = sum[k] + a[o + k];
    for (let k = 0; k < cols; k++) {
      const lo = Math.max(0, k - h), hi = Math.min(cols, k + h + 1);
      out[o + k] = (sum[hi] - sum[lo]) / (hi - lo);
    }
  }
}

/** Goes through [startFrame, endFrame) of the song and hands over what it found, stretch by stretch. */
class Finder {
  private readonly plan = new FftPlan(N);
  private readonly win = new Float64Array(N);
  readonly k0: number;
  readonly cols: number;
  readonly edge: number;
  private readonly hTile: number;
  private readonly hTop: number;
  private readonly hUsual: number;
  private readonly hProofT: number;
  private readonly hProofF: number;
  readonly margin: number;
  /** The spectra of the rows at hand: re and im of a bin and of its mirror (left and right in one transform). */
  readonly spec: Float32Array;
  private readonly power: Float32Array;
  private readonly a: Float32Array;
  private readonly b: Float32Array;
  private readonly c: Float32Array;
  private readonly d: Float32Array;
  private readonly e: Float32Array;
  private readonly rowsMax: number;
  private readonly re = new Float64Array(N);
  private readonly im = new Float64Array(N);

  constructor(private readonly L: Float32Array, private readonly R: Float32Array, fs: number, private readonly stretch = STRETCH) {
    const hz = fs / N, fps = fs / HOP;
    for (let i = 0; i < N; i++) this.win[i] = Math.sin((Math.PI * (i + 0.5)) / N);
    this.edge = Math.ceil(EDGE_HZ / hz);
    this.k0 = Math.round(FROM_HZ / hz) - this.edge;
    const top = Math.min(N / 2 - 1, Math.round(TO_HZ / hz) + this.edge);
    this.cols = top - this.k0;
    this.hTile = Math.round(TILE_HZ / hz / 2);
    this.hTop = Math.round(TOP_HZ / hz / 2);
    this.hUsual = Math.round(USUAL_SEC * fps);
    this.hProofT = Math.round(PROOF_SEC * fps);
    this.hProofF = Math.round(PROOF_HZ / hz / 2);
    this.margin = this.hUsual + this.hProofT;
    this.rowsMax = stretch + 2 * this.margin;
    const cells = this.rowsMax * this.cols;
    this.spec = new Float32Array(4 * cells);
    this.power = new Float32Array(cells);
    this.a = new Float32Array(cells);
    this.b = new Float32Array(cells);
    this.c = new Float32Array(cells);
    this.d = new Float32Array(cells);
    this.e = new Float32Array(cells);
  }

  /** One transform for both sides: left goes in as the real part, right as the imaginary one. */
  private read(row: number, frame: number): void {
    const { re, im, win, L, R, spec, power, k0, cols } = this;
    const s = frame * HOP - N + HOP, n = L.length;
    for (let i = 0; i < N; i++) {
      const q = s + i;
      if (q >= 0 && q < n) { re[i] = L[q] * win[i]; im[i] = R[q] * win[i]; } else { re[i] = 0; im[i] = 0; }
    }
    this.plan.forward(re, im);
    const o = row * cols;
    for (let k = 0; k < cols; k++) {
      const q = k0 + k, m = N - q, z = 4 * (o + k);
      const ar = re[q], ai = im[q], br = re[m], bi = im[m];
      spec[z] = ar; spec[z + 1] = ai; spec[z + 2] = br; spec[z + 3] = bi;
      power[o + k] = ar * ar + ai * ai + br * br + bi * bi;
    }
  }

  /**
   * How far noise as wide as this would stray (dB²), for every tile: two
   * sides that differ even each other out, one sound on both does not.
   */
  private natural(rows: number, out: Float32Array): void {
    const { spec, cols } = this;
    const ct = Math.ceil(rows / CELL_T), cf = Math.ceil(cols / CELL_F);
    const ll = new Float64Array(ct * cf), rr = new Float64Array(ct * cf), xr = new Float64Array(ct * cf), xi = new Float64Array(ct * cf);
    for (let t = 0; t < rows; t++) {
      for (let k = 0; k < cols; k++) {
        const z = 4 * (t * cols + k), c = Math.floor(t / CELL_T) * cf + (k >> 3);
        // The two sides out of the one transform.
        const lr = spec[z] + spec[z + 2], li = spec[z + 1] - spec[z + 3];
        const rRe = spec[z + 1] + spec[z + 3], rIm = spec[z + 2] - spec[z];
        ll[c] += lr * lr + li * li;
        rr[c] += rRe * rRe + rIm * rIm;
        xr[c] += lr * rRe + li * rIm;
        xi[c] += li * rRe - lr * rIm;
      }
    }
    const v = new Float64Array(cf);
    for (let t = 0; t < rows; t++) {
      if (t % CELL_T === 0) {
        const c = Math.floor(t / CELL_T);
        for (let f = 0; f < cf; f++) {
          let a = 1e-20, b = 1e-20, x = 0, y = 0;
          for (let u = Math.max(0, c - 2); u <= Math.min(ct - 1, c + 2); u++) { const i = u * cf + f; a += ll[i]; b += rr[i]; x += xr[i]; y += xi[i]; }
          // 1 when one sound feeds both sides (however they are set), 2 when each has its own.
          const sides = ((a + b) * (a + b)) / (a * a + b * b + 2 * (x * x + y * y));
          v[f] = NOISE_VAR * (1 + (NOISE_MONO - 1) * Math.max(0, 2 / sides - 1));
        }
      }
      const o = t * cols;
      for (let k = 0; k < cols; k++) out[o + k] = v[k >> 3];
    }
  }

  /** The rows [first, first + rows) are in: works out what each stripe does by itself. */
  private find(first: number, rows: number): Stretch {
    const { power, a, b, c, d, e: natural, cols } = this;
    const cells = rows * cols;
    const level = a;
    overTiles(power, rows, cols, this.hTile, level);
    for (let i = 0; i < cells; i++) level[i] = 10 * Math.log10(level[i] + 1e-7);
    const usual = b;
    overTime(level, rows, cols, this.hUsual, usual);
    for (let i = 0; i < cells; i++) usual[i] = level[i] - usual[i];
    const alone = usual;                 // (from here on: its own rise and fall)
    const top = c;
    overTiles(alone, rows, cols, this.hTop, top);
    const sq = d;
    this.natural(rows, natural);
    for (let i = 0; i < cells; i++) {
      const v = top[i];
      const whole = v > TOP_DEAD_DB ? v - TOP_DEAD_DB : v < -TOP_DEAD_DB ? v + TOP_DEAD_DB : 0;
      const x = alone[i] - whole;
      const y = Math.max(0, Math.abs(x) - ONSET * Math.abs(whole));
      alone[i] = x > 0 ? y : -y;
      sq[i] = level[i] < FLOOR_DB ? natural[i] : Math.min(200, y * y);
    }
    overTiles(sq, rows, cols, this.hProofF, top);
    const share = sq;
    overTime(top, rows, cols, this.hProofT, share);
    for (let i = 0; i < cells; i++) share[i] = level[i] < FLOOR_DB ? 0 : Math.max(0, 1 - natural[i] / share[i]);
    return { first, cols, alone, share, level };
  }

  /** `each` gets every frame of [start, end) once, in order, with the row of `found` (and of `spec`) it is. */
  run(start: number, end: number, each: (found: Stretch, row: number, frame: number) => void, onProgress?: (part: number) => void): void {
    const { margin, cols, spec, power, rowsMax } = this;
    const frames = Math.ceil((this.L.length + N) / HOP);
    end = Math.min(end, frames);
    let first = Math.max(0, start - margin), have = 0;
    for (let core = start; core < end; core += this.stretch) {
      const stop = Math.min(end, core + this.stretch);
      const lo = Math.max(0, core - margin), hi = Math.min(frames, stop + margin);
      // The rows this stretch shares with the last one move up.
      const drop = lo - first;
      if (drop > 0 && have > drop) {
        spec.copyWithin(0, 4 * drop * cols, 4 * have * cols);
        power.copyWithin(0, drop * cols, have * cols);
        have -= drop;
      } else if (drop > 0) have = 0;
      first = lo;
      for (let t = first + have; t < hi; t++) this.read(t - first, t);
      have = hi - first;
      if (have > rowsMax) throw new Error('the shimmer couldn’t be worked out');
      const found = this.find(first, have);
      for (let t = core; t < stop; t++) each(found, t - first, t);
      onProgress?.((stop - start) / (end - start));
    }
  }

  private readonly outRe = new Float64Array(N);
  private readonly outIm = new Float64Array(N);
  /** The part of a row that would have to go, added into l and r. */
  taken(found: Stretch, row: number, frame: number, l: Float32Array, r: Float32Array): void {
    const { cols, k0, edge, spec, win, outRe: re, outIm: im } = this;
    const { alone, share } = found;
    let any = false;
    const o = row * cols;
    for (let k = edge; k < cols - edge; k++) {
      const s = share[o + k];
      if (s === 0) continue;
      const x = alone[o + k];
      const db = x > 0 ? -Math.min(MAX_CUT_DB, x * s) : Math.min(MAX_LIFT_DB, -x * s);
      if (db === 0) continue;
      if (!any) { re.fill(0); im.fill(0); any = true; }
      const m = 1 - Math.pow(10, db / 20), q = k0 + k, u = N - q, z = 4 * (o + k);
      // (Conjugated going in and coming out: a forward transform run backwards.)
      re[q] = spec[z] * m; im[q] = -spec[z + 1] * m;
      re[u] = spec[z + 2] * m; im[u] = -spec[z + 3] * m;
    }
    if (!any) return;
    this.plan.forward(re, im);
    const at = frame * HOP - N + HOP, n = l.length, g = 1 / (2 * N);
    for (let i = Math.max(0, -at); i < N && at + i < n; i++) {
      const w = win[i] * g;
      l[at + i] += re[i] * w;
      r[at + i] -= im[i] * w;
    }
  }
}

/** What Remove shimmer takes from a song at full: source − amount × this is the song with less of its flicker. */
export function findShimmer(L: Float32Array, R: Float32Array, fs: number, onProgress?: (part: number) => void): Shimmer {
  const l = new Float32Array(L.length), r = new Float32Array(L.length);
  const f = new Finder(L, R, fs);
  f.run(0, Infinity, (found, row, frame) => f.taken(found, row, frame, l, r), onProgress);
  return { l, r };
}

/** The song is sampled in this many places, this long each. */
const LOOKS = 4, LOOK_SEC = 4;

/**
 * How much of the movement in a song's top end is stripes jumping by
 * themselves, 0..1: up to about 0.45 for clean songs, 0.8 where the
 * flicker is plain to hear. Null when there is hardly any top end to judge.
 */
export function measureShimmer(L: Float32Array, R: Float32Array, fs: number): number | null {
  const frames = Math.floor(L.length / HOP), look = Math.round((LOOK_SEC * fs) / HOP);
  const f = new Finder(L, R, fs, Math.min(STRETCH, LOOKS * look));
  let sum = 0, n = 0, seen = 0;
  const one = (from: number, to: number) => f.run(from, to, (found, row, frame) => {
    if (frame % 4) return;
    seen += found.cols - 2 * f.edge;
    const o = row * found.cols;
    for (let k = f.edge; k < found.cols - f.edge; k++) {
      if (found.level[o + k] < FLOOR_DB + 12) continue;
      sum += found.share[o + k];
      n++;
    }
  });
  if (frames <= LOOKS * look) one(0, frames);
  else for (let i = 0; i < LOOKS; i++) { const at = Math.round(((i + 0.5) / LOOKS) * frames - look / 2); one(at, at + look); }
  return seen > 0 && n / seen > 0.1 ? sum / n : null;
}
