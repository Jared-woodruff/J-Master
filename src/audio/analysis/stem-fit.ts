// Laying a generator's stems over the song they are of. For a fader to turn
// a part of the song down it has to be the part that is IN the song: at the
// same moment, to a fraction of a sample, and at the same level. Files don't
// always arrive that way (an MP3 of the song starts a frame late; stems are
// often levelled on their own), so where they belong is measured: the lag by
// correlation, the levels by least squares over the whole set at once.
import { fft } from '../dsp/fft';
import { mixdown, packLayer, type Layer } from '../layers';

/** A lane's waveform: the lowest and highest sample of every `spb`, from the lane's own first one on. */
export interface LaneWave { spb: number; mins: Float32Array; maxs: Float32Array }
/** As close as the waveform zooms: a pixel to every one of these. */
export const LANE_SPB = 128;

/** How one stem was laid: moved by `lag` samples, and turned by `gain`. A project keeps it, so its stems lie as they lay. */
export interface Laid { lag: number; gain: number }

export interface StemFit {
  /** The stems as they lie in the song: moved, and at the level they have there. */
  layers: Layer[];
  /** What was done to each for that. */
  laid: Laid[];
  /** For each: is it in the song at all, just as it is in its file? */
  inSong: boolean[];
  /** For each: is it the whole song, rather than a part of it? */
  whole: boolean[];
  /** How far the stems lay from the song, in samples (positive: the song starts later). */
  lag: number;
  /** 0..1: with the phase left aside, how alike the stems together and the song rise and fall. */
  alike: number;
  /** What the stems leave of the song, dB under the song itself. */
  restDb: number;
}

/** Songs and stems from one place start within this of each other, s. */
const REACH_SEC = 0.6;
const WINDOW = 1 << 16;
const PLACES = 6;
/** What of a stem has to be found in the song for it to be one of its stems. */
const IN_SONG = 0.3;

/** Both sides of the stems together, or of the song, as one, with its highs brought up: a sharper peak to find. */
function bright(x: (i: number) => number, from: number, n: number, out: Float64Array): number {
  let prev = x(from - 1), e = 0;
  for (let i = 0; i < n; i++) {
    const v = x(from + i), d = v - 0.95 * prev;
    prev = v;
    out[i] = d;
    e += d * d;
  }
  return e;
}

/** Where the stems, taken together, lie in the song (in samples and parts of one), and how surely; null when they are not in it as they are. */
export function findLag(songL: Float32Array, songR: Float32Array, stems: readonly Layer[], fs: number): { lag: number; sure: number } | null {
  const reach = Math.round(REACH_SEC * fs), size = 1 << Math.ceil(Math.log2(WINDOW + 2 * reach + 2));
  const len = songL.length;
  const song = (i: number) => (i >= 0 && i < len ? songL[i] + songR[i] : 0);
  const all = (i: number) => {
    let v = 0;
    for (const s of stems) if (i >= 0 && i < s.l.length) v += (s.l[i] + s.r[i]) * s.scale;
    return v;
  };
  // The loudest place of the stems in each sixth of the song.
  const hop = WINDOW >> 1;
  const places: number[] = [];
  for (let p = 0; p < PLACES; p++) {
    let at = -1, best = 0;
    for (let k = Math.ceil((p * len) / PLACES / hop) * hop; k < ((p + 1) * len) / PLACES; k += hop) {
      let e = 0;
      for (let i = 0; i < WINDOW; i += 32) { const v = all(k + i); e += v * v; }
      if (e > best) { best = e; at = k; }
    }
    if (at >= 0) places.push(at);
  }
  const sum = new Float64Array(2 * reach + 1);
  const a = new Float64Array(size), ai = new Float64Array(size), b = new Float64Array(size), bi = new Float64Array(size);
  let used = 0;
  for (const at of places) {
    a.fill(0); ai.fill(0); b.fill(0); bi.fill(0);
    const ea = bright(all, at, WINDOW, a), eb = bright(song, at - reach, WINDOW + 2 * reach, b);
    if (!(ea > 0) || !(eb > 0)) continue;
    fft(a, ai); fft(b, bi);
    // conj(A)·B, then back (a forward transform of the conjugate).
    for (let i = 0; i < size; i++) {
      const re = a[i] * b[i] + ai[i] * bi[i], im = a[i] * bi[i] - ai[i] * b[i];
      b[i] = re; bi[i] = -im;
    }
    fft(b, bi);
    const k = 1 / (size * Math.sqrt(ea * eb));
    for (let i = 0; i <= 2 * reach; i++) sum[i] += b[i] * k;
    used++;
  }
  if (used === 0) return null;
  let top = 0;
  for (let i = 0; i < sum.length; i++) if (Math.abs(sum[i]) > Math.abs(sum[top])) top = i;
  // Two songs with nothing to do with each other come nowhere near this.
  const sure = Math.abs(sum[top]) / used;
  if (sure < 0.06) return null;
  // Between the samples: the correlation of band-limited sounds is one itself.
  const at = (x: number) => {
    let v = 0;
    const c = Math.round(x);
    for (let i = Math.max(0, c - 24); i <= Math.min(sum.length - 1, c + 24); i++) {
      const d = x - i;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / 25);
      v += sum[i] * w * (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d));
    }
    return Math.abs(v);
  };
  let lo = top - 0.75, hi = top + 0.75;
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618;
    if (at(m1) > at(m2)) hi = m2; else lo = m1;
  }
  return { lag: (lo + hi) / 2 - reach, sure };
}

/** The set's own lag; when a stranger among them drowns it out, that of the stem that shows it best. */
function lagOf(songL: Float32Array, songR: Float32Array, stems: readonly Layer[], fs: number): number | null {
  let best = findLag(songL, songR, stems, fs);
  if (!best && stems.length > 1) {
    for (const s of stems) {
      const one = findLag(songL, songR, [s], fs);
      if (one && (!best || one.sure > best.sure)) best = one;
    }
  }
  return best?.lag ?? null;
}

/** A sound moved later by part of a sample (−0.5..0.5). */
function moved(x: Float32Array, by: number): Float32Array {
  const HALF = 32;
  const taps = new Float64Array(2 * HALF + 1);
  for (let k = -HALF; k <= HALF; k++) {
    const d = k - by;
    const w = 0.42 + 0.5 * Math.cos((Math.PI * d) / (HALF + 1)) + 0.08 * Math.cos((2 * Math.PI * d) / (HALF + 1));
    taps[k + HALF] = (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * w;
  }
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let v = 0;
    for (let k = Math.max(-HALF, i - x.length + 1); k <= Math.min(HALF, i); k++) v += x[i - k] * taps[k + HALF];
    out[i] = v;
  }
  return out;
}

const floats = (x: Int16Array, scale: number): Float32Array => {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] * scale;
  return out;
};

/** The stem `lag` samples later than its file has it. */
function shifted(s: Layer, lag: number): Layer {
  const whole = Math.round(lag), part = lag - whole;
  if (Math.abs(part) < 0.02) return { ...s, at: s.at + whole };
  const l = moved(floats(s.l, s.scale), part);
  const r = s.r === s.l ? l : moved(floats(s.r, s.scale), part);
  return packLayer(s.id, l, r, s.at + whole);
}

/** Solves a small symmetric system; the ridge keeps two stems that are one and the same from running off. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    if (Math.abs(m[c][c]) < 1e-30) continue;
    for (let r = c + 1; r < n; r++) {
      const k = m[r][c] / m[c][c];
      if (k !== 0) for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let v = m[r][n];
    for (let j = r + 1; j < n; j++) v -= m[r][j] * x[j];
    x[r] = Math.abs(m[r][r]) < 1e-30 ? 0 : v / m[r][r];
  }
  return x;
}

/**
 * The level each stem has in the song, against its file: the set that leaves
 * the least of the song over. `whole`: this one is all of the song by itself,
 * and takes no part in the levelling beside others.
 */
export function findLevels(
  songL: Float32Array, songR: Float32Array, stems: readonly Layer[],
): { gains: number[]; whole: boolean[]; restDb: number } {
  const n = stems.length, BLOCK = 4096;
  const g = stems.map(() => new Array<number>(n).fill(0)), b = new Array<number>(n).fill(0);
  let song = 0;
  const xs = stems.map(() => new Float64Array(2 * BLOCK));
  const y = new Float64Array(2 * BLOCK);
  // Every other block of a short song, every fourth of a long one: plenty for a dozen numbers.
  const step = songL.length > 48000 * 90 ? 4 : songL.length > 48000 * 30 ? 2 : 1;
  for (let at = 0; at < songL.length; at += step * BLOCK) {
    const m = Math.min(BLOCK, songL.length - at);
    for (let i = 0; i < m; i++) { y[2 * i] = songL[at + i]; y[2 * i + 1] = songR[at + i]; }
    for (let i = 0; i < 2 * m; i++) song += y[i] * y[i];
    const here: number[] = [];
    stems.forEach((s, k) => {
      const x = xs[k];
      let e = 0;
      for (let i = 0; i < m; i++) {
        const j = at + i - s.at;
        const inside = j >= 0 && j < s.l.length;
        x[2 * i] = inside ? s.l[j] * s.scale : 0;
        x[2 * i + 1] = inside ? s.r[j] * s.scale : 0;
        e += x[2 * i] * x[2 * i] + x[2 * i + 1] * x[2 * i + 1];
      }
      if (e > 0) here.push(k);
    });
    for (const k of here) {
      const x = xs[k];
      let v = 0;
      for (let i = 0; i < 2 * m; i++) v += x[i] * y[i];
      b[k] += v;
      for (const j of here) {
        if (j < k) continue;
        const z = xs[j];
        let c = 0;
        for (let i = 0; i < 2 * m; i++) c += x[i] * z[i];
        g[k][j] += c;
      }
    }
  }
  for (let k = 0; k < n; k++) for (let j = 0; j < k; j++) g[k][j] = g[j][k];
  // All but 2% of the song's energy explained by one file: that is no part of it.
  const whole = b.map((v, k) => g[k][k] > 0 && song > 0 && (v * v) / (g[k][k] * song) > 0.98);
  const part = b.map((_, k) => !whole[k]);
  let trace = 0;
  for (let k = 0; k < n; k++) if (part[k]) trace += g[k][k];
  const ridge = Math.max(1e-30, (1e-5 * trace) / Math.max(1, n));
  const gains = solve(
    g.map((row, k) => row.map((v, j) => (j === k ? v + ridge : part[k] && part[j] ? v : 0))),
    b.map((v, k) => (part[k] ? v : 0)),
  );
  let rest = song;
  for (let k = 0; k < n; k++) {
    rest -= 2 * gains[k] * b[k];
    for (let j = 0; j < n; j++) rest += gains[k] * gains[j] * g[k][j];
  }
  return { gains, whole, restDb: song > 0 ? 10 * Math.log10(Math.max(1e-12, rest / song)) : 0 };
}

/** How alike two sounds rise and fall, 0..1: the same song made twice does, another one doesn't. */
function likeness(songL: Float32Array, songR: Float32Array, stems: readonly Layer[], fs: number): number {
  const hop = Math.round(0.05 * fs), n = Math.floor(songL.length / hop);
  if (n < 20) return 0;
  const a = new Float64Array(n), b = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let ea = 0, eb = 0;
    for (let i = k * hop; i < (k + 1) * hop; i += 4) {
      const v = songL[i] + songR[i];
      let w = 0;
      for (const s of stems) { const j = i - s.at; if (j >= 0 && j < s.l.length) w += (s.l[j] + s.r[j]) * s.scale; }
      ea += v * v; eb += w * w;
    }
    a[k] = Math.sqrt(ea); b[k] = Math.sqrt(eb);
  }
  let ma = 0, mb = 0;
  for (let k = 0; k < n; k++) { ma += a[k] / n; mb += b[k] / n; }
  let ab = 0, aa = 0, bb = 0;
  for (let k = 0; k < n; k++) { const x = a[k] - ma, y = b[k] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa > 0 && bb > 0 ? Math.max(0, ab / Math.sqrt(aa * bb)) : 0;
}

/** A stem laid the way it was once found to lie. */
export function layAs(s: Layer, { lag, gain }: Laid): Layer {
  const moved = lag === 0 ? s : shifted(s, lag);
  return { ...moved, scale: moved.scale * gain };
}

/**
 * Lays `stems` over the song. `placed` are the ones that lie there already:
 * they take part in the levelling and stay as they are.
 */
export function fitStems(
  songL: Float32Array, songR: Float32Array, stems: readonly Layer[], placed: readonly Layer[], fs: number,
): StemFit {
  const lag = lagOf(songL, songR, stems, fs);
  const laid = lag === null ? [...stems] : stems.map((s) => shifted(s, lag));
  const { gains, whole, restDb } = findLevels(songL, songR, [...laid, ...placed]);
  const inSong = laid.map((_, i) => lag !== null && Math.abs(gains[i]) >= IN_SONG && Math.abs(gains[i]) <= 4);
  return {
    // A stem that isn't in the song just as it is keeps the level of its file.
    layers: laid.map((s, i) => (inSong[i] ? { ...s, scale: s.scale * gains[i] } : { ...stems[i] })),
    laid: laid.map((_, i) => (inSong[i] ? { lag: lag!, gain: gains[i] } : { lag: 0, gain: 1 })),
    inSong,
    whole: whole.slice(0, laid.length),
    lag: lag ?? 0,
    alike: inSong.some(Boolean) || whole.some(Boolean) ? 1 : likeness(songL, songR, stems, fs),
    restDb,
  };
}

const emptyWave = (length: number, spb: number): LaneWave => {
  const n = Math.max(1, Math.ceil(length / spb));
  return { spb, mins: new Float32Array(n), maxs: new Float32Array(n) };
};

/** A lane as it is drawn. */
export function laneWave(s: Pick<Layer, 'l' | 'r' | 'scale'>, spb = LANE_SPB): LaneWave {
  const w = emptyWave(s.l.length, spb), k = Math.abs(s.scale), flip = s.scale < 0;
  for (let i = 0; i < w.mins.length; i++) {
    const b = Math.min(s.l.length, (i + 1) * spb);
    let lo = 0, hi = 0;
    for (let j = i * spb; j < b; j++) {
      const l = s.l[j], r = s.r[j];
      if (l < lo) lo = l; if (r < lo) lo = r;
      if (l > hi) hi = l; if (r > hi) hi = r;
    }
    w.mins[i] = (flip ? -hi : lo) * k;
    w.maxs[i] = (flip ? -lo : hi) * k;
  }
  return w;
}

/** What is left of the song with every stem taken out of it, drawn the same way. */
export function restWave(songL: Float32Array, songR: Float32Array, stems: readonly Layer[], spb = LANE_SPB): LaneWave {
  const w = emptyWave(songL.length, spb);
  const layers = new Map(stems.map((s) => [s.id, s]));
  const mix = { base: 1, gains: Object.fromEntries(stems.map((s) => [s.id, -1])) };
  const CHUNK = spb * 512;
  for (let from = 0; from < songL.length; from += CHUNK) {
    const n = Math.min(CHUNK, songL.length - from);
    const { l, r } = mixdown(songL, songR, layers, mix, from, n);
    for (let i = 0; i < n; i++) {
      const s = Math.floor((from + i) / spb);
      if (l[i] < w.mins[s]) w.mins[s] = l[i]; if (r[i] < w.mins[s]) w.mins[s] = r[i];
      if (l[i] > w.maxs[s]) w.maxs[s] = l[i]; if (r[i] > w.maxs[s]) w.maxs[s] = r[i];
    }
  }
  return w;
}
