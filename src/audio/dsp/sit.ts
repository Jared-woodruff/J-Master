// What you record over a song: a voice or a guitar in a room, made to sit in a
// finished song. What a mix engineer does first to any such track, worked out from
// the recording itself: the rumble under it cut, the hiss between the
// phrases turned down, the words evened out, its level set against the song
// it is sung over, and a little room around it.
//
// It works on the whole recording at once, so nothing in it has to guess:
// the gain is there before the word is.
import { Biquad } from './biquad';
import { measureIntegratedLufs } from './loudness';

export interface SitOptions {
  /** 0 (dry) .. 1. */
  room: number;
  /** How loud the song is where this is sung, LUFS; null leaves the level it came with. */
  songLufs: number | null;
  /** Leave the sound as it was recorded: only its level is set. */
  raw?: boolean;
}

export interface Sat {
  l: Float32Array;
  r: Float32Array;
  /** What was turned up or down to put it there, dB. */
  gainDb: number;
}

/** A voice stands about this far under the whole song it leads. */
const UNDER_SONG_DB = 5;
/** However quietly it was recorded, it is not turned up by more. */
const MOST_DB = 45;
const FRAME_SEC = 0.01;

const db = (e: number): number => 10 * Math.log10(Math.max(e, 1e-20));
const lin = (d: number): number => Math.pow(10, d / 20);

/**
 * One microphone is one sound, however many channels its input has: a side
 * with nothing on it takes the other's, and two that are all but the same
 * become one. A true stereo recording stays as it is.
 */
export function oneSound(l: Float32Array, r: Float32Array): { l: Float32Array; r: Float32Array } {
  if (l === r) return { l, r };
  let ll = 0, rr = 0, lr = 0;
  for (let i = 0; i < l.length; i++) { ll += l[i] * l[i]; rr += r[i] * r[i]; lr += l[i] * r[i]; }
  if (ll === 0 && rr === 0) return { l, r: l };
  // An interface with a microphone in one socket and nothing in the other.
  if (rr < ll * 1e-3) return { l, r: l };
  if (ll < rr * 1e-3) return { l: r, r };
  if (lr / Math.sqrt(ll * rr) > 0.98 && Math.abs(db(ll) - db(rr)) < 1) {
    const one = new Float32Array(l.length);
    for (let i = 0; i < l.length; i++) one[i] = 0.5 * (l[i] + r[i]);
    return { l: one, r: one };
  }
  return { l, r };
}

/** Energy per 10 ms, both sides together. */
function frames(l: Float32Array, r: Float32Array, hop: number): Float64Array {
  const n = Math.max(1, Math.ceil(l.length / hop));
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const a = k * hop, b = Math.min(l.length, a + hop);
    let e = 0;
    for (let i = a; i < b; i++) e += l[i] * l[i] + r[i] * r[i];
    out[k] = e / Math.max(1, 2 * (b - a));
  }
  return out;
}

const share = (x: Float64Array, q: number): number => {
  const s = Float64Array.from(x).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))];
};

function filtered(x: Float32Array, set: (f: Biquad) => void, twice: boolean): Float32Array {
  const out = new Float32Array(x);
  for (let k = 0; k < (twice ? 2 : 1); k++) {
    const f = new Biquad();
    set(f);
    f.processBlock(out, 0, out.length);
  }
  return out;
}

/**
 * Where the recording's own lowest notes end, Hz: from 90 for a voice down
 * to 28 for a bass. Judged where it is being played, less what is there
 * between the notes too: a rumbling room doesn't pass for a bass.
 */
export function lowEdge(l: Float32Array, r: Float32Array, fs: number): number {
  const hop = Math.round(FRAME_SEC * fs);
  const all = frames(l, r, hop);
  const loud = share(all, 0.95);
  if (!(loud > 0)) return 90;
  const between = (e: Float64Array): number => {
    let sum = 0, n = 0;
    for (let k = 0; k < all.length; k++) if (all[k] < loud * 0.1) { sum += e[k]; n++; }
    return n > 0 ? sum / n : 0;
  };
  const played = (e: Float64Array): number => {
    const floor = between(e);
    let sum = 0;
    for (let k = 0; k < all.length; k++) if (all[k] >= loud * 0.1) sum += Math.max(0, e[k] - floor);
    return sum;
  };
  const whole = played(all);
  /** What of the played parts lies under an edge. */
  const under = (hz: number): number => {
    const low = (x: Float32Array) => filtered(x, (f) => f.setLowpass(fs, hz, 0.707), true);
    const a = low(l), b = l === r ? a : low(r);
    return whole > 0 ? played(frames(a, b, hop)) / whole : 0;
  };
  // A bass keeps most of itself down there, a low guitar some, a voice next to nothing.
  if (under(75) > 0.12) return 28;
  if (under(90) > 0.03) return 60;
  return 90;
}

/** A gain per frame, drawn through the samples in straight lines. */
function applyGain(l: Float32Array, r: Float32Array, g: Float64Array, hop: number): void {
  const one = l === r;
  for (let i = 0; i < l.length; i++) {
    const p = i / hop - 0.5, k = Math.max(0, Math.min(g.length - 1, Math.floor(p)));
    const a = g[k], b = g[Math.min(g.length - 1, k + 1)];
    const v = a + (b - a) * Math.max(0, Math.min(1, p - k));
    l[i] *= v;
    if (!one) r[i] *= v;
  }
}

/** The quickest `up` and the slowest `down` a gain may move, from frame to frame, looking a little ahead. */
function glide(want: Float64Array, down: number, up: number, ahead: number): Float64Array {
  const n = want.length, out = new Float64Array(n);
  let g = want[0];
  for (let k = 0; k < n; k++) {
    let to = want[k];
    for (let j = 1; j <= ahead && k + j < n; j++) to = Math.min(to, want[k + j]);
    g += (to - g) * (to < g ? down : up);
    out[k] = g;
  }
  return out;
}

const per = (sec: number): number => 1 - Math.exp(-FRAME_SEC / sec);

/** The hiss between the phrases, turned down by as much as 12 dB. Null when there is nothing to tell it by. */
function quietGain(e: Float64Array): Float64Array | null {
  const loud = db(share(e, 0.9)), floor = db(share(e, 0.1));
  // Hardly a pause in it, or a clean one: nothing to do.
  if (loud - floor < 18 || floor < -78) return null;
  const from = Math.min(floor + 9, loud - 14);
  const want = new Float64Array(e.length);
  for (let k = 0; k < e.length; k++) want[k] = Math.max(-12, Math.min(0, (db(e[k]) - from) * 1.5));
  // Open before the word starts, shut slowly after it ends.
  const n = want.length, out = new Float64Array(n);
  let g = want[0];
  for (let k = 0; k < n; k++) {
    let to = want[k];
    for (let j = 1; j <= 3 && k + j < n; j++) to = Math.max(to, want[k + j]);
    g += (to - g) * (to > g ? per(0.012) : per(0.18));
    out[k] = g;
  }
  return out.map(lin);
}

/** Each frame with its neighbours: a low string's own swing is longer than one. */
function wider(e: Float64Array, by: number): Float64Array {
  const out = new Float64Array(e.length);
  for (let i = 0; i < e.length; i++) {
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - by); j <= Math.min(e.length - 1, i + by); j++) { sum += e[j]; n++; }
    out[i] = sum / n;
  }
  return out;
}

/** Whole phrases brought towards each other first, then the peaks of the words. */
function evenGain(e: Float64Array): Float64Array {
  const loud = db(share(e, 0.9));
  const n = e.length, slow = new Float64Array(n);
  const sung = e.map((x) => (db(x) > loud - 22 ? 1 : 0));
  // How loud the phrase around each moment is (about half a second), read forwards and back.
  const near = new Float64Array(n);
  const k = per(0.35);
  let v = share(e, 0.7);
  for (let i = 0; i < n; i++) { if (sung[i]) v += (e[i] - v) * k; near[i] = v; }
  for (let i = n - 1; i >= 0; i--) { if (sung[i]) v += (e[i] - v) * k; near[i] = 0.5 * (near[i] + v); }
  let sum = 0, count = 0;
  for (let i = 0; i < n; i++) if (sung[i]) { sum += e[i]; count++; }
  const mid = db(sum / Math.max(1, count));
  for (let i = 0; i < n; i++) slow[i] = Math.max(-6, Math.min(6, (mid - db(near[i])) * 0.6));
  // 3:1 from a little over the middle, with a soft start.
  const want = new Float64Array(n);
  const from = mid + 1, KNEE = 6;
  for (let i = 0; i < n; i++) {
    const over = db(e[i]) + slow[i] - from;
    const past = over <= -KNEE / 2 ? 0 : over >= KNEE / 2 ? over : ((over + KNEE / 2) ** 2) / (2 * KNEE);
    want[i] = -past * (2 / 3);
  }
  const fast = glide(want, per(0.004), per(0.12), 1);
  return fast.map((g, i) => lin(g + slow[i]));
}

/** Mutually prime delays, in ms, for a small room that doesn't ring at one note. */
const DELAYS = [23.1, 28.7, 33.9, 38.3, 44.9, 51.1, 57.7, 63.5];

/**
 * A small room: eight delays that feed each other, each losing some of its
 * highs on every trip. Both sides get their own reflections, so a single
 * voice stands in the middle with the room to either side of it.
 */
function room(x: Float32Array, fs: number, decaySec: number, length: number): { l: Float32Array; r: Float32Array } {
  const lines = DELAYS.map((ms) => new Float64Array(Math.round((ms / 1000) * fs)));
  const loss = lines.map((d) => Math.pow(10, (-3 * d.length) / fs / decaySec));
  const pos = lines.map(() => 0), dark = lines.map(() => 0);
  const damp = 1 - Math.exp((-2 * Math.PI * 5200) / fs);
  const l = new Float32Array(length), r = new Float32Array(length);
  const pre = Math.round(0.014 * fs);
  const thin = new Biquad();
  thin.setHighpass(fs, 220, 0.707);
  const v = new Float64Array(8);
  for (let i = 0; i < length; i++) {
    const at = i - pre;
    const dry = at >= 0 && at < x.length ? thin.process(x[at]) : thin.process(0);
    for (let k = 0; k < 8; k++) {
      const d = lines[k];
      dark[k] += damp * (d[pos[k]] - dark[k]);
      v[k] = dark[k] * loss[k];
    }
    l[i] = 0.5 * (v[0] - v[2] + v[4] - v[6]);
    r[i] = 0.5 * (v[1] - v[3] + v[5] - v[7]);
    // An 8×8 Hadamard: every delay goes into every other, at no gain.
    for (let s = 4; s > 0; s >>= 1) {
      for (let a = 0; a < 8; a += 2 * s) for (let b = a; b < a + s; b++) { const p = v[b], q = v[b + s]; v[b] = p + q; v[b + s] = p - q; }
    }
    for (let k = 0; k < 8; k++) {
      const d = lines[k];
      d[pos[k]] = v[k] * 0.35355339059327373 + (k & 1 ? -dry : dry) * 0.35355339059327373;
      if (++pos[k] === d.length) pos[k] = 0;
    }
  }
  return { l, r };
}

/** The recording, sat in the song. It comes out longer than it went in by as long as the room rings. */
export function sitIn(l0: Float32Array, r0: Float32Array, fs: number, o: SitOptions): Sat {
  const src = oneSound(l0, r0);
  const hop = Math.round(FRAME_SEC * fs);
  let l: Float32Array, r: Float32Array;
  if (o.raw) {
    l = new Float32Array(src.l);
    r = src.r === src.l ? l : new Float32Array(src.r);
  } else {
    const edge = lowEdge(src.l, src.r, fs);
    const cut = (x: Float32Array) => filtered(x, (f) => f.setHighpass(fs, edge, 0.707), edge >= 60);
    l = cut(src.l);
    r = src.r === src.l ? l : cut(src.r);
    const quiet = quietGain(frames(l, r, hop));
    if (quiet) applyGain(l, r, quiet, hop);
    applyGain(l, r, evenGain(wider(frames(l, r, hop), edge < 60 ? 3 : 1)), hop);
  }

  const lufs = measureIntegratedLufs(l, r, fs);
  // Next to nothing was recorded: it stays that, rather than hiss turned up to a voice.
  const gainDb = o.songLufs === null || lufs <= -60 ? 0 : Math.max(-24, Math.min(MOST_DB, o.songLufs - UNDER_SONG_DB - lufs));
  const g = lin(gainDb);
  for (let i = 0; i < l.length; i++) { l[i] *= g; if (r !== l) r[i] *= g; }
  // It starts and ends on silence, wherever it was cut.
  const edgeLen = Math.min(l.length >> 1, Math.round(0.01 * fs));
  for (let i = 0; i < edgeLen; i++) {
    const k = i / edgeLen, j = l.length - 1 - i;
    l[i] *= k; l[j] *= k;
    if (r !== l) { r[i] *= k; r[j] *= k; }
  }
  if (o.raw || !(o.room > 0)) return { l, r, gainDb };

  const decay = 0.45 + 1.15 * o.room;
  const length = l.length + Math.round((decay * 1.1 + 0.1) * fs);
  let send = l;
  if (r !== l) { send = new Float32Array(l.length); for (let i = 0; i < l.length; i++) send[i] = 0.5 * (l[i] + r[i]); }
  const wet = room(send, fs, decay, length);
  // From barely there to standing well back.
  const k = lin(-25 + 19 * o.room) * 2.2;
  const outL = new Float32Array(length), outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    outL[i] = (i < l.length ? l[i] : 0) + k * wet.l[i];
    outR[i] = (i < r.length ? r[i] : 0) + k * wet.r[i];
  }
  return { l: outL, r: outR, gainDb };
}
