// A ride: a slider that moves with the song (what Part by part draws).
//
// A ride is one line per knob: points at seconds of the source, each an
// OFFSET on top of wherever the knob stands (dB for LEVEL, which has no
// knob of its own). It runs straight from point to point, and holds its
// first and last value outside them. Turn the knob afterwards and the
// whole ride comes along.
//
// The chain reads the lines at fixed places in the SONG (every RIDE_GRID
// samples from its start), never once per processing block: the preview's
// blocks and the export's turn every knob at the very same samples.
import { MACRO_RANGE, type MacroValues } from './params';

export type RideKey = keyof MacroValues | 'level';
/** One knob's line, flat: [second, offset, second, offset, …], in time order. */
export type RideLane = number[];
export type Rides = Partial<Record<RideKey, RideLane>>;

/** In the order the lanes are listed. */
export const RIDE_KEYS: readonly RideKey[] = [
  'level', 'tone', 'shape', 'air', 'smooth', 'character', 'density', 'impact', 'width',
];
/** The sliders a ride can move (LEVEL is a fader of the ride's own). */
export const RIDE_KNOBS: readonly (keyof MacroValues)[] = [
  'tone', 'shape', 'air', 'smooth', 'character', 'density', 'impact', 'width',
];
/** How far LEVEL rides, up or down. */
export const RIDE_LEVEL_DB = 6;
/** The knobs are turned this often, in samples of the song (2.7 ms at 48 kHz). */
export const RIDE_GRID = 128;
/** A pass that lets go of a knob hands it back over this long. */
export const RIDE_RELEASE_SEC = 0.25;
/** A pass that takes a knob away from its line gets there in this long. */
const RIDE_TAKE_SEC = 0.015;
/** The most points one lane keeps. */
const MAX_POINTS = 4000;

/** Where a knob can stand, its ride included. */
export function rideRange(key: RideKey): [number, number] {
  return key === 'level' ? [-RIDE_LEVEL_DB, RIDE_LEVEL_DB] : MACRO_RANGE[key];
}

/** The most an offset can be: from one end of the knob to the other. */
export function rideSpan(key: RideKey): number {
  if (key === 'level') return RIDE_LEVEL_DB;
  const [lo, hi] = MACRO_RANGE[key];
  return hi - lo;
}

/** Held to where the knob can go. */
export function rideClamp(key: RideKey, v: number): number {
  const [lo, hi] = rideRange(key);
  return v < lo ? lo : v > hi ? hi : v;
}

/** The offset a lane gives at `sec` (0 without one). */
export function rideAt(lane: RideLane | undefined, sec: number): number {
  if (!lane || lane.length < 2) return 0;
  const n = lane.length;
  if (sec <= lane[0]) return lane[1];
  if (sec >= lane[n - 2]) return lane[n - 1];
  // The last point at or before `sec`.
  let lo = 0, hi = n / 2 - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lane[2 * mid] <= sec) lo = mid; else hi = mid - 1;
  }
  const i = 2 * lo;
  return between(lane, i, sec);
}

/** On the line from point `i` to the next (which lies after `sec`). */
function between(lane: RideLane, i: number, sec: number): number {
  const t0 = lane[i], v0 = lane[i + 1];
  return v0 + (lane[i + 3] - v0) * ((sec - t0) / (lane[i + 2] - t0));
}

/** Reads a lane the way a song plays: each look starts from where the last one ended. */
export class RideReader {
  private i = 0;
  constructor(readonly lane: RideLane) {}

  at(sec: number): number {
    const a = this.lane, n = a.length;
    if (n < 2) return 0;
    let i = this.i;
    while (i + 2 < n && a[i + 2] <= sec) i += 2;
    while (i > 0 && a[i] > sec) i -= 2;
    this.i = i;
    return sec <= a[i] || i + 2 >= n ? a[i + 1] : between(a, i, sec);
  }
}

export function sameLane(a: RideLane | undefined, b: RideLane | undefined): boolean {
  if (a === b) return true;
  const n = a?.length ?? 0;
  if (n !== (b?.length ?? 0)) return false;
  for (let i = 0; i < n; i++) if (a![i] !== b![i]) return false;
  return true;
}

/** Whether a lane turns its knob at all (a point just set, still at nothing, doesn't). */
export function rideMoves(lane: RideLane | undefined): boolean {
  for (let i = 1; i < (lane?.length ?? 0); i += 2) if (Math.abs(lane![i]) >= 0.0005) return true;
  return false;
}

/** The knobs that have a lane, in listing order. */
export function riddenKeys(r: Rides | undefined): RideKey[] {
  return r ? RIDE_KEYS.filter((k) => (r[k]?.length ?? 0) >= 2) : [];
}

/** How far off its line a point may be left out: about a hundredth of the knob, a tenth of a dB. */
export function rideTolerance(key: RideKey): number {
  return key === 'level' ? 0.08 : 0.008;
}

/**
 * The same line with fewer points: any that lie within `tol` of the line
 * without them go (Ramer, Douglas and Peucker's way, down the value axis:
 * a ride is wrong by how far the knob is off, not by distance on a page).
 */
export function thinLane(lane: RideLane, tol: number): RideLane {
  const n = lane.length / 2;
  if (n <= 2) return lane.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ta = lane[2 * a], va = lane[2 * a + 1];
    const tb = lane[2 * b], vb = lane[2 * b + 1];
    let worst = tol, at = -1;
    for (let k = a + 1; k < b; k++) {
      const on = tb > ta ? va + (vb - va) * ((lane[2 * k] - ta) / (tb - ta)) : va;
      const off = Math.abs(lane[2 * k + 1] - on);
      if (off > worst) { worst = off; at = k; }
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  const out: RideLane = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(lane[2 * k], lane[2 * k + 1]);
  return out;
}

/** Thinned, rounded, and gone altogether when it no longer moves anything. */
export function tidyLane(key: RideKey, lane: RideLane): RideLane | undefined {
  let tol = rideTolerance(key);
  let out = thinLane(lane, tol);
  while (out.length > 2 * MAX_POINTS) { tol *= 2; out = thinLane(out, tol); }
  for (let i = 0; i < out.length; i += 2) {
    out[i] = +out[i].toFixed(4);
    out[i + 1] = +out[i + 1].toFixed(4);
  }
  for (let i = 1; i < out.length; i += 2) if (Math.abs(out[i]) >= 0.0005) return out;
  return undefined;
}

/**
 * Lays a pass (the points one take of a knob wrote) over what was there.
 * Everything under the pass goes; before it and after it the old line
 * stands, and the knob is handed back to it over RIDE_RELEASE_SEC. A pass
 * that ran to `endSec` (the end of what plays) has nothing to go back to.
 */
export function layPass(
  key: RideKey, old: RideLane | undefined, pass: RideLane, endSec = Infinity,
): RideLane | undefined {
  if (pass.length < 2) return old;
  const t0 = pass[0], t1 = pass[pass.length - 2];
  const out: RideLane = [];
  const had = old ?? [];
  const take = Math.max(0, t0 - RIDE_TAKE_SEC);
  for (let i = 0; i < had.length && had[i] < take; i += 2) out.push(had[i], had[i + 1]);
  if (take < t0) out.push(take, rideAt(old, take));
  for (let i = 0; i < pass.length; i++) out.push(pass[i]);
  const back = t1 + RIDE_RELEASE_SEC;
  if (t1 < endSec - 1e-3) {
    out.push(back, rideAt(old, back));
    for (let i = 0; i < had.length; i += 2) if (had[i] > back) out.push(had[i], had[i + 1]);
  }
  return tidyLane(key, out);
}

/**
 * A stretch of the line changed by `make`, the rest left as it was. The
 * knob gets there in the `rampSec` before the stretch starts and is back in
 * the `rampSec` before it ends: what starts at a bar line starts with the
 * knob already in place.
 */
function overStretch(
  key: RideKey, old: RideLane | undefined, startSec: number, endSec: number, rampSec: number, songSec: number,
  make: (offset: number) => number,
): RideLane | undefined {
  const a = Math.max(0, startSec), b = Math.min(songSec, Math.max(a, endSec));
  if (!(b > a)) return old;
  const span = rideSpan(key);
  const ramp = Math.max(0.001, Math.min(rampSec, (b - a) / 2));
  // Nothing plays before the song or after it: no way in or out to ramp.
  const fromStart = a <= 0.001, toEnd = b >= songSec - 0.001;
  const share = (t: number) => {
    const into = fromStart ? 1 : (t - (a - ramp)) / ramp;
    const out = toEnd ? 1 : (b - t) / ramp;
    return Math.max(0, Math.min(1, into, out));
  };
  const times = [a, b];
  if (!fromStart) times.push(Math.max(0, a - ramp));
  if (!toEnd) times.push(b - ramp);
  for (let i = 0; i < (old?.length ?? 0); i += 2) times.push(old![i]);
  times.sort((x, y) => x - y);
  const out: RideLane = [];
  let last = -1;
  for (const t of times) {
    if (t - last < 1e-6) continue;
    last = t;
    const was = rideAt(old, t), w = share(t);
    out.push(t, w === 0 ? was : Math.max(-span, Math.min(span, was + (make(was) - was) * w)));
  }
  return tidyLane(key, out);
}

/** A flat `offset` from start to end. */
export function layShape(
  key: RideKey, old: RideLane | undefined, startSec: number, endSec: number, offset: number, rampSec: number, songSec = Infinity,
): RideLane | undefined {
  return overStretch(key, old, startSec, endSec, rampSec, songSec, () => offset);
}

/** Everything from start to end moved by `delta`, its own shape kept. */
export function liftRide(
  key: RideKey, old: RideLane | undefined, startSec: number, endSec: number, delta: number, rampSec: number, songSec = Infinity,
): RideLane | undefined {
  return overStretch(key, old, startSec, endSec, rampSec, songSec, (v) => v + delta);
}

/** The whole line moved by `delta`: a ridden knob turned further than the knob itself can go. */
export function shiftLane(key: RideKey, lane: RideLane, delta: number): RideLane | undefined {
  const span = rideSpan(key);
  return tidyLane(key, lane.map((v, i) => (i % 2 ? Math.max(-span, Math.min(span, v + delta)) : v)));
}

/** Every time put through `map` (a drift repair moves the song under its rides). */
export function mapRides(r: Rides, map: (sec: number) => number): Rides {
  const out: Rides = {};
  for (const k of riddenKeys(r)) {
    const lane = r[k]!;
    const next: RideLane = [];
    let last = 0;
    for (let i = 0; i < lane.length; i += 2) {
      const t = map(lane[i]);
      last = Math.max(last, Number.isFinite(t) ? t : last);
      next.push(last, lane[i + 1]);
    }
    out[k] = next;
  }
  return out;
}

/** The rides as an excerpt that starts at `startSec` hears them. */
export function shiftRides(r: Rides, startSec: number): Rides {
  const out: Rides = {};
  for (const k of riddenKeys(r)) {
    const lane = r[k]!;
    const next: RideLane = [0, rideAt(lane, startSec)];
    for (let i = 0; i < lane.length; i += 2) if (lane[i] > startSec) next.push(lane[i] - startSec, lane[i + 1]);
    out[k] = next;
  }
  return out;
}

/** The rides of a song `durSec` long: points past its end go, the line up to it stays. */
export function fitRides(r: Rides, durSec: number): Rides {
  const out: Rides = {};
  for (const k of riddenKeys(r)) {
    const lane = r[k]!;
    if (lane[lane.length - 2] <= durSec) { out[k] = lane; continue; }
    const next: RideLane = [];
    for (let i = 0; i < lane.length && lane[i] < durSec; i += 2) next.push(lane[i], lane[i + 1]);
    next.push(durSec, rideAt(lane, durSec));
    out[k] = next;
  }
  return out;
}

/** Rides from a file: only knobs that exist, times in order, offsets within reach. */
export function cleanRides(raw: unknown): Rides {
  const out: Rides = {};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const k of RIDE_KEYS) {
    const v = r[k];
    if (!Array.isArray(v)) continue;
    const span = rideSpan(k);
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < v.length && pts.length < MAX_POINTS; i += 2) {
      const t = v[i], o = v[i + 1];
      if (typeof t !== 'number' || typeof o !== 'number' || !Number.isFinite(t) || !Number.isFinite(o)) continue;
      pts.push([Math.max(0, Math.min(36000, t)), Math.max(-span, Math.min(span, o))]);
    }
    if (pts.length === 0) continue;
    pts.sort((a, b) => a[0] - b[0]);
    out[k] = pts.flat();
  }
  return out;
}
