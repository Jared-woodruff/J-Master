// What a song is like at a glance, for putting an album in order: its
// pace, how bright it is, and how it starts and stops. Pure: numbers in,
// numbers out.
import { measureOver, type Measures } from '../audio/analysis/measures';

/** What the running order goes by, measured in the queue's background scan. */
export interface SongFeel {
  /** 0 when it has no steady pulse. */
  bpm: number;
  /** Its highs over its lows, dB: brighter is higher. */
  tiltDb: number;
  /** How far its first and last seconds sit under the song as a whole, dB (0 = as loud). */
  openDb: number;
  closeDb: number;
}

/** Seconds of the start and of the end that say how a song comes in and goes out. */
const EDGE_SEC = 8;

/** A song's feel from what the tempo analysis measured; null when there was nothing to measure. */
export function songFeel(bpm: number, m: Measures | null | undefined, durationSec: number): SongFeel | null {
  if (!m || m.mid.length === 0) return null;
  const power = (a: number, z: number) => {
    let e = 0, n = 0;
    for (let i = Math.max(0, a); i < Math.min(m.mid.length, z); i++) { e += m.mid[i] + m.side[i]; n++; }
    return n > 0 ? e / n : 0;
  };
  const whole = power(0, m.mid.length);
  if (whole <= 0) return null;
  const edge = Math.max(1, Math.round(EDGE_SEC / m.stepSec));
  const under = (p: number) => +Math.max(-40, 10 * Math.log10(Math.max(1e-12, p / whole))).toFixed(1);
  const tilt = measureOver(m, 'tilt', 0, durationSec);
  return {
    bpm: bpm > 0 ? +bpm.toFixed(2) : 0,
    tiltDb: Number.isFinite(tilt) ? +tilt.toFixed(1) : 0,
    openDb: under(power(0, edge)),
    closeDb: under(power(m.mid.length - edge, m.mid.length)),
  };
}

// ── putting an album in order ─────────────────────────────────────────────

/** What is known of a song when an album is put in order. */
export interface OrderSong {
  /** How loud it is, LUFS. */
  lufs?: number;
  feel?: SongFeel | null;
}

export interface OrderPick {
  /** Its place in the list it came in, from 0. */
  from: number;
  /** Why it goes there, in a few words. */
  reason: string;
  /** How much of a push it is beside the others, 0 to 1. */
  energy: number;
}

/** A song beside the others of its album: everything from 0 to 1. */
interface Read {
  known: boolean;
  loud: number;
  /** Null without a steady pulse. */
  pace: number | null;
  /** Octaves of tempo, for how far two songs are apart. */
  octave: number | null;
  tone: number;
  energy: number;
  /** Energy with the songs spread evenly from the calmest to the most driven. */
  place: number;
  openDb: number;
  closeDb: number;
  /** How loud it is as it comes in and as it goes out, LUFS. */
  inLufs: number;
  outLufs: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * A tempo read this high (BPM) may be twice what a listener taps along to, as
 * when a ballad's eighths were counted for beats, and the number can't say
 * which it is. From the one to the other its pace is taken nearer and nearer
 * to half way between the two.
 */
const TWICE_FROM = 135, TWICE_BY = 165;

/** Where a tempo sits as a pace, in octaves. */
function paceOf(bpm: number): number {
  const u = clamp01((bpm - TWICE_FROM) / (TWICE_BY - TWICE_FROM));
  return Math.log2(bpm) - 0.5 * u * u * (3 - 2 * u);
}

const mayBeTwice = (octave: number) => octave > Math.log2(TWICE_FROM);

/** How much faster one song is than another, in octaves, as far as that holds however the two were counted (0 when it depends). */
function fasterBy(a: Read, b: Read): number {
  if (a.octave === null || b.octave === null) return 0;
  const ways = (o: number) => (mayBeTwice(o) ? [o, o - 1] : [o]);
  const all = ways(a.octave).flatMap((x) => ways(b.octave!).map((y) => x - y));
  if (!all.every((d) => d > 0) && !all.every((d) => d < 0)) return 0;
  return all.reduce((least, d) => (Math.abs(d) < Math.abs(least) ? d : least));
}

/** Reads a value from 0 to 1 across the set; a set all alike is not stretched to fill it. */
function across(values: number[], least: number): (v: number) => number {
  if (values.length === 0) return () => 0.5;
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = Math.max(least, hi - lo), mid = (lo + hi) / 2;
  return (v) => clamp01(0.5 + (v - mid) / span);
}

/** Each value's rank from 0 to 1; equal values share theirs. */
function ranks(values: number[]): number[] {
  const n = values.length;
  if (n < 2) return values.map(() => 0.5);
  return values.map((v) => {
    let under = 0, same = 0;
    for (const w of values) { if (w < v) under++; else if (w === v) same++; }
    return (under + (same - 1) / 2) / (n - 1);
  });
}

function readSongs(songs: OrderSong[]): Read[] {
  const measured = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v) && v > -70;
  const heard = songs.map((s) => s.lufs).filter(measured);
  const loudest = heard.length > 0 ? Math.max(...heard) : -14;
  // One very quiet song would squeeze all the others together.
  const lufsOf = (s: OrderSong) => Math.max(loudest - 12, measured(s.lufs) ? s.lufs : loudest);
  const loud = across(songs.filter((s) => measured(s.lufs)).map(lufsOf), 4);
  const octaves = songs.map((s) => (s.feel && s.feel.bpm > 0 ? Math.log2(s.feel.bpm) : null));
  const paces = songs.map((s) => (s.feel && s.feel.bpm > 0 ? paceOf(s.feel.bpm) : null));
  const pace = across(paces.filter((o): o is number => o !== null), 0.5);
  const tone = across(songs.flatMap((s) => (s.feel ? [s.feel.tiltDb] : [])), 4);
  const energies = songs.map((s, i) => {
    const o = paces[i];
    return 0.45 * (measured(s.lufs) ? loud(lufsOf(s)) : 0.5)
      // A song without a pulse is a calm one.
      + 0.35 * (o !== null ? pace(o) : s.feel ? 0.25 : 0.5)
      + 0.2 * (s.feel ? tone(s.feel.tiltDb) : 0.5);
  });
  const rank = ranks(energies.map((e) => +e.toFixed(3)));
  return songs.map((s, i) => ({
    known: !!s.feel && measured(s.lufs),
    loud: measured(s.lufs) ? loud(lufsOf(s)) : 0.5,
    pace: paces[i] !== null ? pace(paces[i]!) : null,
    octave: octaves[i],
    tone: s.feel ? tone(s.feel.tiltDb) : 0.5,
    energy: energies[i],
    place: rank[i],
    openDb: s.feel?.openDb ?? -3,
    closeDb: s.feel?.closeDb ?? -9,
    inLufs: lufsOf(s) + (s.feel?.openDb ?? 0),
    outLufs: lufsOf(s) + (s.feel?.closeDb ?? 0),
  }));
}

/**
 * How driven a record is from its first song to its last, 0 to 1: it opens
 * strong but not at the top, keeps that up for a song, takes a breath about
 * a third of the way in, peaks two thirds in and comes down to a quiet end.
 * A long one breathes twice.
 */
export function energyArc(n: number): number[] {
  if (n <= 1) return new Array<number>(n).fill(0.5);
  if (n === 2) return [0.7, 0.2];
  if (n === 3) return [0.7, 1, 0.1];
  const last = n - 1;
  const at = (part: number) => Math.round(last * part);
  const points: [number, number][] = [[0, 0.75]];
  if (n >= 6) points.push([1, 0.86]);
  if (n >= 12) points.push([at(0.25), 0.4], [at(0.42), 0.85], [at(0.55), 0.5], [at(0.72), 1]);
  else points.push([at(0.35), 0.4], [at(0.67), 1]);
  points.push([last, 0.1]);
  const arc: number[] = [];
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, va] = points[k], [b, vb] = points[k + 1];
    for (let p = a; p < b; p++) arc[p] = va + ((vb - va) * (p - a)) / (b - a);
  }
  arc[last] = 0.1;
  return arc;
}

/** Two tempos this close (an octave is 1) count as the same pace: about 5%. */
const SAME_PACE = 0.07;
/** …and two songs this close in tone, of the whole set's range, as the same colour. */
const SAME_TONE = 0.12;

/** What two songs cost each other side by side. */
function besideCost(a: Read, b: Read): number {
  if (!a.known || !b.known) return 0;
  let c = 0;
  let alike = 0;
  if (a.octave !== null && b.octave !== null) {
    const apart = Math.abs(a.octave - b.octave);
    alike = Math.max(0, 1 - apart / SAME_PACE);
    c += 0.5 * alike;
    // From a crawl to a sprint is a change of record, not of song.
    c += 0.25 * clamp01((apart - 0.8) / 0.6);
  } else if (a.octave === null && b.octave === null) {
    alike = 0.5;
    c += 0.25;
  }
  const sameTone = Math.max(0, 1 - Math.abs(a.tone - b.tone) / SAME_TONE);
  c += 0.35 * sameTone + 0.3 * alike * sameTone;
  c += 0.3 * clamp01((Math.abs(a.energy - b.energy) - 0.6) / 0.3);
  // One goes out at a whisper and the next comes in at full tilt, or the other way about.
  c += 0.2 * clamp01((Math.abs(a.outLufs - b.inLufs) - 12) / 24);
  return c;
}

/** What a song costs at each place. */
function placeCosts(reads: Read[]): number[][] {
  const n = reads.length;
  const arc = energyArc(n);
  const arcRank = ranks(arc);
  const top = Math.max(...reads.map((r) => r.place));
  const summit = arc.indexOf(Math.max(...arc));
  return reads.map((r, i) => arc.map((want, p) => {
    // Half by where it stands among the songs there are, half by how driven
    // it is: an album of nothing but bangers still gets its breath.
    const d = 0.5 * (r.place - arcRank[p]) + 0.5 * (r.energy - want);
    let c = r.known ? 1.6 * d * d : 0;
    // The most driven song of all belongs where the record peaks.
    if (n > 3 && r.place === top) c += (0.5 * Math.abs(p - summit)) / (n - 1);
    if (p === 0) {
      // The first song is strong and there at once, and leaves something to come.
      if (n > 2 && r.place === top) c += 0.6;
      c += 0.5 * clamp01((-r.openDb - 8) / 16);
    }
    // The last one ends.
    if (p === n - 1) c += 0.8 * clamp01((r.closeDb + 18) / 18);
    // Between two orders as good as each other, the one that moves less;
    // a song nobody could measure stays about where it was put.
    return c + ((r.known ? 0.004 : 0.4) * Math.abs(p - i)) / n;
  }));
}

/** Up to here every order there is gets weighed (as 16 thousand sets of songs, not 87 billion orders). */
const EXACT_UP_TO = 14;
/** On a very long album, runs of songs are only moved this far at a time. */
const REACH = 24;

function costs(reads: Read[]): { place: number[][]; beside: number[][] } {
  return { place: placeCosts(reads), beside: reads.map((a) => reads.map((b) => (a === b ? 0 : besideCost(a, b)))) };
}

/** What an order costs in all: the lower, the better it runs. (For the tests: the search against the exact answer.) */
export function orderCost(songs: OrderSong[], order: number[]): number {
  const { place, beside } = costs(readSongs(songs));
  return costOf(order, 0, order.length - 1, place, beside);
}

/** The cheapest order of all: for every set of songs already played and the last of them, the best way there. */
function bestOrder(place: number[][], beside: number[][]): number[] {
  const n = place.length;
  const sets = 1 << n;
  const cost = new Float64Array(sets * n).fill(Infinity);
  const from = new Int8Array(sets * n).fill(-1);
  for (let i = 0; i < n; i++) cost[(1 << i) * n + i] = place[i][0];
  for (let set = 1; set < sets; set++) {
    let p = 0;
    for (let b = set; b; b &= b - 1) p++;
    if (p === n) break;
    for (let i = 0; i < n; i++) {
      const c = cost[set * n + i];
      if (c === Infinity) continue;
      for (let j = 0; j < n; j++) {
        if (set & (1 << j)) continue;
        const to = (set | (1 << j)) * n + j;
        const d = c + beside[i][j] + place[j][p];
        if (d < cost[to] - 1e-12) { cost[to] = d; from[to] = i; }
      }
    }
  }
  const order: number[] = [];
  let set = sets - 1, at = 0;
  for (let i = 1; i < n; i++) if (cost[set * n + i] < cost[set * n + at] - 1e-12) at = i;
  while (at >= 0) {
    order.unshift(at);
    const before = from[set * n + at];
    set &= ~(1 << at);
    at = before;
  }
  return order;
}

/** The cost of the places `a` to `b` of an order, and of every join that touches one of them. */
function costOf(order: number[], a: number, b: number, place: number[][], beside: number[][]): number {
  let c = 0;
  for (let p = a; p <= b; p++) c += place[order[p]][p];
  for (let p = Math.max(0, a - 1); p <= b && p + 1 < order.length; p++) c += beside[order[p]][order[p + 1]];
  return c;
}

/**
 * A long album: from a first draft that follows the arc and one that keeps
 * what was there, swap songs, move runs of up to three and turn stretches
 * around for as long as any of it helps; the better of the two. Always the
 * same answer for the same songs.
 */
function goodOrder(place: number[][], beside: number[][], reads: Read[]): number[] {
  const n = place.length;
  const settle = (order: number[]): number[] => {
    const tryIt = (next: number[], a: number, b: number): boolean => {
      if (costOf(next, a, b, place, beside) >= costOf(order, a, b, place, beside) - 1e-9) return false;
      order = next;
      return true;
    };
    for (let better = true, round = 0; better && round < 60; round++) {
      better = false;
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const swap = order.slice();
          [swap[a], swap[b]] = [swap[b], swap[a]];
          if (tryIt(swap, a, b)) { better = true; continue; }
          if (b - a > REACH) continue;
          const turned = [...order.slice(0, a), ...order.slice(a, b + 1).reverse(), ...order.slice(b + 1)];
          if (tryIt(turned, a, b)) { better = true; continue; }
          for (let run = 1; run <= 3 && a + run <= b; run++) {
            // The run at `a` goes after `b`…
            const later = [...order.slice(0, a), ...order.slice(a + run, b + 1), ...order.slice(a, a + run), ...order.slice(b + 1)];
            if (tryIt(later, a, b)) { better = true; break; }
            // …or the run that ends at `b` before `a`.
            const sooner = [...order.slice(0, a), ...order.slice(b + 1 - run, b + 1), ...order.slice(a, b + 1 - run), ...order.slice(b + 1)];
            if (tryIt(sooner, a, b)) { better = true; break; }
          }
        }
      }
    }
    return order;
  };
  const arc = energyArc(n);
  const byWant = arc.map((_, p) => p).sort((a, b) => arc[b] - arc[a] || a - b);
  const byDrive = reads.map((_, i) => i).sort((a, b) => reads[b].energy - reads[a].energy || a - b);
  const draft = new Array<number>(n);
  byWant.forEach((p, k) => { draft[p] = byDrive[k]; });
  const a = settle(draft), b = settle(reads.map((_, i) => i));
  return costOf(a, 0, n - 1, place, beside) < costOf(b, 0, n - 1, place, beside) - 1e-9 ? a : b;
}

const no = (p: number) => String(p).padStart(2, '0');

/** What makes a song a strong one (or a calm one) beside the others, in two words at most; null when nothing does. */
function looks(r: Read, strong: boolean): string | null {
  const said: [number, string][] = [];
  const say = (v: number, high: string, low: string) => {
    if (strong ? v >= 0.65 : v <= 0.35) said.push([Math.abs(v - 0.5), strong ? high : low]);
  };
  if (r.pace !== null && !mayBeTwice(r.octave!)) say(r.pace, 'FAST', 'SLOW');
  say(r.loud, 'LOUD', 'SOFT');
  say(r.tone, 'BRIGHT', 'WARM');
  const [a, b] = said.map((s, i) => ({ s, i })).sort((x, y) => y.s[0] - x.s[0] || x.i - y.i).slice(0, 2)
    .sort((x, y) => x.i - y.i).map((x) => x.s[1]);
  return !a ? null : b ? `${a} AND ${b}` : a;
}

function reasonFor(order: number[], p: number, reads: Read[], peak: number): string {
  const r = reads[order[p]];
  const n = order.length;
  if (n < 2) return '';
  if (p === 0) {
    const l = r.known ? looks(r, true) : null;
    return `OPENS THE RECORD: ${l ?? (r.openDb > -8 ? 'THERE FROM THE FIRST BAR' : 'IT BUILDS FROM A QUIET START')}`;
  }
  if (p === n - 1) {
    const how = !r.known ? null
      : r.closeDb <= -14 ? 'IT FADES AWAY'
        : r.closeDb <= -7 ? 'IT ENDS QUIETLY'
          : looks(r, false);
    return `CLOSES THE RECORD${how ? `: ${how}` : ''}`;
  }
  if (!r.known) return 'NOT MEASURED: LEFT ABOUT WHERE IT WAS';
  if (order[p] === peak) return 'THE PEAK OF THE RECORD';
  const before = reads[order[p - 1]];
  const step = r.energy - before.energy;
  if (step < -0.15) return order[p - 1] === peak ? 'COMES DOWN FROM THE PEAK' : `A BREATH AFTER ${no(p)}`;
  if (step > 0.05 && order[p + 1] === peak) return 'BUILDS TO THE PEAK';
  if (step > 0.15) return `PICKS IT UP AFTER ${no(p)}`;
  // Much the same push: what is different about it.
  const paces = fasterBy(r, before);
  const tones = r.tone - before.tone;
  if (Math.abs(paces) >= SAME_PACE && Math.abs(paces) * 2 >= Math.abs(tones)) return `${paces > 0 ? 'FASTER' : 'SLOWER'} THAN ${no(p)}`;
  if (Math.abs(tones) >= SAME_TONE) return `${tones > 0 ? 'BRIGHTER' : 'WARMER'} THAN ${no(p)}`;
  return `CARRIES ON FROM ${no(p)}`;
}

/**
 * A running order for these songs, from how fast, how loud and how bright
 * each is beside the others and how it opens and closes: a strong opener
 * that isn't the peak, a breath, a peak two thirds in, a last song that
 * ends, and no two of the same pace or colour in a row where that can be
 * helped. Always the same answer for the same songs in the same order.
 */
export function suggestOrder(songs: OrderSong[], exactUpTo = EXACT_UP_TO): OrderPick[] {
  const n = songs.length;
  if (n === 0) return [];
  const reads = readSongs(songs);
  let order = [0];
  if (n > 1) {
    const { place, beside } = costs(reads);
    order = n <= exactUpTo ? bestOrder(place, beside) : goodOrder(place, beside, reads);
  }
  // Which song is the peak: the most driven one that is neither first nor
  // last, if it stands out at all.
  let peak = -1;
  for (const i of order.slice(1, -1)) if (reads[i].known && (peak < 0 || reads[i].energy > reads[peak].energy)) peak = i;
  const usual = [...reads].sort((a, b) => a.energy - b.energy)[n >> 1].energy;
  if (peak >= 0 && reads[peak].energy - usual < 0.1) peak = -1;
  return order.map((from, p) => ({
    from, reason: reasonFor(order, p, reads, peak), energy: +reads[from].energy.toFixed(3),
  }));
}
