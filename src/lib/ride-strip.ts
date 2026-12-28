// The arithmetic behind the strip in Part by part: the measured line it draws, how much
// of the scale to show, which point is under the pointer, and what a drag
// does to a line. Pure: no DOM, no store.
import { liftRide, rideAt, rideClamp, rideRange, rideSpan, type RideKey, type RideLane } from '../audio/dsp/ride';
import { measureLine, type MeasureLine, type Measures } from '../audio/analysis/measures';
import { RIDE_LINE } from './ride-view';

/** The measured line of the song a knob is drawn against. */
export interface StripLine {
  /** dB (LUFS for loudness) at each step; NaN where the song is silent. */
  values: Float32Array;
  stepSec: number;
  /** The moment the first value stands for. */
  firstSec: number;
  /** The stretch of the scale it is drawn on: its middle, and all but its extremes. */
  mid: number;
  lo: number;
  hi: number;
}

/** Below this the loudness lane says "nothing playing". */
const SILENT_LUFS = -69;
/** The scale never opens further than this under the line's top: a quiet intro runs along the floor. */
const DEEPEST_DB = 12, DEEPEST_BALANCE_DB = 7;
/** Nor does a crash of a second or two set that top: it runs along the ceiling, this far over what the song holds this long. */
const HELD_SEC = 8, OVER_HELD_DB = 3;

/** The highest the line stays over for `steps` in a row; nothing when it never sounds that long. */
function heldOver(v: Float32Array, steps: number): number | null {
  let best = -Infinity;
  for (let i = 0; i + steps <= v.length; i++) {
    let least = Infinity;
    for (let k = i; k < i + steps && least > best; k++) least = Number.isNaN(v[k]) ? -Infinity : Math.min(least, v[k]);
    if (least > best) best = least;
  }
  return best === -Infinity ? null : best;
}

/** Each value with its neighbours, `reach` either side; silence stays silence. */
function smooth(v: ArrayLike<number>, reach: number): Float32Array {
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) { out[i] = NaN; continue; }
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - reach); k <= Math.min(v.length - 1, i + reach); k++) {
      if (!Number.isNaN(v[k])) { sum += v[k]; n++; }
    }
    out[i] = sum / n;
  }
  return out;
}

export function stripLine(
  key: RideKey, m: Measures | null, loud: { stepSec: number; values: ArrayLike<number> } | null,
): StripLine | null {
  const which = RIDE_LINE[key];
  let values: Float32Array, stepSec: number, firstSec: number;
  if (which === 'loudness') {
    if (!loud || loud.values.length < 2) return null;
    values = Float32Array.from(loud.values, (v) => (v <= SILENT_LUFS ? NaN : v));
    stepSec = loud.stepSec;
    firstSec = 0;
  } else {
    if (!m || m.mid.length < 2) return null;
    // Half-second steps jump with every beat, and fall away in every gap
    // between two hats: read over the 3 s loudness is read over, so the
    // sounding part of it says how it sounds.
    values = smooth(measureLine(m, which as MeasureLine, 3), 1);
    stepSec = m.stepSec;
    firstSec = m.stepSec / 2;
  }
  const known = values.filter((v) => !Number.isNaN(v)).sort();
  if (known.length < 2) return null;
  const at = (q: number) => known[Math.round(q * (known.length - 1))];
  const held = which === 'loudness' ? null : heldOver(values, Math.round(HELD_SEC / stepSec));
  const hi = held === null ? at(0.97) : Math.min(at(0.97), held + OVER_HELD_DB);
  const lo = Math.max(Math.min(hi, at(0.06)), hi - (which === 'loudness' ? DEEPEST_DB : DEEPEST_BALANCE_DB));
  return { values, stepSec, firstSec, mid: Math.max(lo, Math.min(hi, at(0.5))), lo, hi };
}

/** The line at `sec`: straight between its steps, NaN in silence. */
export function lineAt(line: StripLine, sec: number): number {
  const n = line.values.length;
  const x = Math.max(0, Math.min(n - 1, (sec - line.firstSec) / line.stepSec));
  const i = Math.floor(x);
  const a = line.values[i], b = line.values[Math.min(n - 1, i + 1)];
  if (Number.isNaN(a)) return x - i > 0.5 ? b : NaN;
  if (Number.isNaN(b)) return x - i < 0.5 ? a : NaN;
  return a + (b - a) * (x - i);
}

/**
 * The line as it is drawn, and as a ride on it is drawn and dragged: what
 * leaves the scale runs along its edge, and silence along its middle.
 */
export function groundAt(line: StripLine | null, sec: number): number {
  if (!line) return 0;
  const v = lineAt(line, sec);
  return Number.isNaN(v) ? line.mid : Math.max(line.lo, Math.min(line.hi, v));
}

/** How far the ride moves the line at an offset: 0 with the knob where it stands. */
export function rideLift(effect: (v: number) => number, key: RideKey, base: number, offset: number): number {
  return effect(rideClamp(key, base + offset)) - effect(base);
}

/** The least of the scale the strip shows, and the room it keeps clear of the lines. */
const LEAST_DB = 8, CLEAR_DB = 1.2;

/** The stretch of the scale that shows the song's line and everything the ride does to it. */
export function stripRange(
  line: StripLine | null, effect: (v: number) => number, key: RideKey, base: number, lanes: (RideLane | undefined)[],
): [number, number] {
  let lo = line ? line.lo : -LEAST_DB / 2, hi = line ? line.hi : LEAST_DB / 2;
  for (const lane of lanes) {
    if (!lane) continue;
    for (let i = 0; i < lane.length; i += 2) {
      const lift = rideLift(effect, key, base, lane[i + 1]);
      if (Math.abs(lift) < 1e-6) continue;
      const v = groundAt(line, lane[i]) + lift;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  lo -= CLEAR_DB;
  hi += CLEAR_DB;
  const short = LEAST_DB - (hi - lo);
  return short > 0 ? [lo - short / 2, hi + short / 2] : [lo, hi];
}

/** The point of a lane nearest to a place on the plate, if one is within reach. */
export function pointUnder(
  lane: RideLane | undefined, x: number, y: number, xOf: (sec: number) => number, yOf: (i: number) => number, reach = 9,
): number | null {
  let best: number | null = null, near = reach;
  for (let i = 0; i < (lane?.length ?? 0); i += 2) {
    const dx = xOf(lane![i]) - x;
    if (Math.abs(dx) > near) continue;
    const d = Math.hypot(dx, yOf(i) - y);
    if (d <= near) { near = d; best = i; }
  }
  return best;
}

/** A point put somewhere else: between its neighbours in time, within the knob's reach. */
export function movePoint(key: RideKey, lane: RideLane, i: number, sec: number, offset: number, songSec: number): RideLane {
  const out = lane.slice();
  const lo = i >= 2 ? lane[i - 2] + 0.005 : 0;
  const hi = i + 2 < lane.length ? lane[i + 2] - 0.005 : songSec;
  const span = rideSpan(key);
  out[i] = +Math.max(lo, Math.min(Math.max(lo, hi), sec)).toFixed(4);
  out[i + 1] = +Math.max(-span, Math.min(span, offset)).toFixed(4);
  return out;
}

/** A point set on the line where it runs, and its place in the lane. */
export function addPoint(lane: RideLane | undefined, sec: number): { lane: RideLane; at: number } {
  const old = lane ?? [];
  let i = 0;
  while (i < old.length && old[i] < sec) i += 2;
  return { lane: [...old.slice(0, i), +sec.toFixed(4), +rideAt(lane, sec).toFixed(4), ...old.slice(i)], at: i };
}

/** A lane with one point gone; nothing when it was the last. */
export function dropPoint(lane: RideLane, i: number): RideLane | undefined {
  const out = [...lane.slice(0, i), ...lane.slice(i + 2)];
  return out.length >= 2 ? out : undefined;
}

/** A part moved up or down gets there in this long. */
export const LIFT_RAMP_SEC = 0.12;

/**
 * The line with one part (from `a` to `b`) moved so that the setting stands
 * at `value` at the moment `atSec`. What the part does within itself is kept.
 */
export function partTo(
  key: RideKey, lane: RideLane | undefined, a: number, b: number, atSec: number, base: number, value: number, songSec: number,
): RideLane | undefined {
  return liftRide(key, lane, a, b, value - base - roomFor(key, base, rideAt(lane, atSec)), LIFT_RAMP_SEC, songSec);
}

/** What of an offset the knob has room for, standing at `base`. */
export function roomFor(key: RideKey, base: number, offset: number): number {
  const [lo, hi] = rideRange(key);
  return Math.max(lo - base, Math.min(hi - base, offset));
}
