// What a song's own parts say about each other, as rides to offer: a last
// peak that lost its top end, one that came out quieter or harsher than the
// others, quiet parts that are hardly quieter than the loud ones, peaks no
// wider than the rest. Each comes with the number that prompted it. Nothing
// here changes a master: a ride is laid only when it is asked for.
import type { MacroValues } from '../dsp/params';
import { rideAt, rideRange, type RideKey, type Rides } from '../dsp/ride';
import { measureOver, type MeasureLine, type Measures } from './measures';
import { rideEffect, rideFor, rideText, RIDE_NAME } from '../../lib/ride-view';

export interface RideTip {
  id: string;
  key: RideKey;
  /** The stretches it rides, in seconds. */
  stretches: [number, number][];
  offset: number;
  rampSec: number;
  /** What is wrong, in two or three words: "LAST PEAK DULL". */
  name: string;
  /** What was measured: "THE LAST PEAK HAS 2.6 dB LESS TOP END". */
  found: string;
  /** What it lays: "AIR +46". */
  does: string;
  /** How much of what was found it makes good, in dB, where that is known. */
  gives?: number;
  /** Something came out wrong (rather than something that could be more). */
  fault: boolean;
}

interface Section { startSec: number; endSec: number; label: string }
interface Lane { stepSec: number; values: ArrayLike<number> }

/** Shorter than this, a part says little about the whole. */
const MIN_PART_SEC = 6;
/** Parts of one song differ by this much without anything being wrong. */
const DULL_DB = 1.8, HARSH_DB = 2.5, QUIET_DB = 1, FLAT_DB = 2.5, NARROW_DB = 0.5;
const MAX_AIR = 0.7, MAX_SMOOTH = 0.5, MAX_LEVEL_DB = 2, MORE_WIDTH = 0.2;

/**
 * A part's first and last moments are left to the parts beside it when parts
 * are compared: a crash on the first beat says nothing about the rest, and it
 * weighs more or less with where exactly the part is found to start.
 */
const EDGE_SEC = 1.5;

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** A stretch's loudness from the 3 s lane, without its edges. */
function loudnessOver(lane: Lane, a: number, b: number): number {
  const i0 = Math.ceil((a + EDGE_SEC) / lane.stepSec), i1 = Math.floor((b - EDGE_SEC) / lane.stepSec);
  let e = 0, n = 0;
  for (let i = Math.max(0, i0); i <= i1 && i < lane.values.length; i++) {
    if (lane.values[i] <= -69) continue;
    e += Math.pow(10, lane.values[i] / 10);
    n++;
  }
  return n > 0 ? 10 * Math.log10(e / n) : NaN;
}

/** Parts that follow each other without a gap are one stretch: the knob has no reason to come back between them. */
function joined(parts: readonly Section[]): [number, number][] {
  const out: [number, number][] = [];
  for (const s of parts) {
    const last = out[out.length - 1];
    if (last && s.startSec - last[1] < 0.05) last[1] = s.endSec;
    else out.push([s.startSec, s.endSec]);
  }
  return out;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

export function rideTips(
  sections: readonly Section[], m: Measures | null, lane: Lane | null,
  knobs: MacroValues, fs: number, stereoSafe = true,
): RideTip[] {
  const tips: RideTip[] = [];
  if (!m) return tips;
  const parts = sections.filter((s) => s.endSec - s.startSec >= MIN_PART_SEC);
  const peaks = parts.filter((s) => s.label === 'PEAK');
  const lows = parts.filter((s) => s.label === 'LOW');
  if (peaks.length === 0) return tips;
  const lastPeak = peaks[peaks.length - 1];
  const nameOf = (s: Section) => (s === lastPeak && peaks.length > 1 ? 'THE LAST PEAK' : `THE PEAK AT ${mmss(s.startSec)}`);
  const has = (line: MeasureLine, s: Section) => measureOver(m, line, s.startSec + EDGE_SEC, s.endSec - EDGE_SEC);
  const shortOf = (s: Section) => (s === lastPeak && peaks.length > 1 ? 'LAST PEAK' : `PEAK AT ${mmss(s.startSec)}`);
  /** The peak furthest from what the others have, and by how much. */
  const oddOne = (among: Section[], value: (s: Section) => number, sign: 1 | -1): { part: Section; by: number } | null => {
    const v = among.map(value);
    let at = -1, by = 0;
    for (let i = 0; i < v.length; i++) {
      const rest = v.filter((x, j) => j !== i && Number.isFinite(x));
      if (rest.length === 0 || !Number.isFinite(v[i])) continue;
      const d = sign * (v[i] - median(rest));
      if (d > by) { by = d; at = i; }
    }
    return at < 0 ? null : { part: among[at], by };
  };

  const worst = oddOne(peaks, (s) => has('top', s), -1);
  const dull = worst && worst.by >= DULL_DB ? worst : null;
  if (dull) {
    const effect = rideEffect('air', m, fs);
    const to = rideFor(effect, 'air', knobs.air, dull.by);
    const offset = +Math.min(MAX_AIR, to - knobs.air).toFixed(2);
    if (offset >= 0.05) {
      tips.push({
        id: 'top', key: 'air', stretches: [[dull.part.startSec, dull.part.endSec]], offset, rampSec: 0.4,
        name: `${shortOf(dull.part)} DULL`, found: `${nameOf(dull.part)} HAS ${dull.by.toFixed(1)} dB LESS TOP END`,
        does: `${RIDE_NAME.air} ${rideText('air', offset)}`, fault: true,
        gives: effect(knobs.air + offset) - effect(knobs.air),
      });
    }
  }

  // (Beside a peak that lost its top, every other one looks harsh.)
  const harsh = oddOne(peaks.filter((s) => s !== dull?.part), (s) => has('harsh', s), 1);
  if (harsh && harsh.by >= HARSH_DB) {
    const offset = +Math.min(MAX_SMOOTH, rideRange('smooth')[1] - knobs.smooth, 0.12 * harsh.by).toFixed(2);
    if (offset >= 0.05) {
      tips.push({
        id: 'harsh', key: 'smooth', stretches: [[harsh.part.startSec, harsh.part.endSec]], offset, rampSec: 0.4,
        name: `${shortOf(harsh.part)} HARSH`, found: `${nameOf(harsh.part)} IS ${harsh.by.toFixed(1)} dB HARSHER`,
        does: `${RIDE_NAME.smooth} ${rideText('smooth', offset)}`, fault: true,
      });
    }
  }

  if (lane) {
    const loud = peaks.map((s) => loudnessOver(lane, s.startSec, s.endSec));
    const earlier = loud.slice(0, -1).filter(Number.isFinite);
    const last = loud[loud.length - 1];
    if (earlier.length > 0 && Number.isFinite(last)) {
      const by = Math.max(...earlier) - last;
      if (by >= QUIET_DB) {
        const offset = +Math.min(MAX_LEVEL_DB, by).toFixed(1);
        tips.push({
          id: 'lift', key: 'level', stretches: [[lastPeak.startSec, lastPeak.endSec]], offset, rampSec: 0.1,
          name: 'LAST PEAK QUIET', found: `THE LAST PEAK IS ${by.toFixed(1)} dB QUIETER THAN AN EARLIER ONE`,
          does: `${RIDE_NAME.level} ${rideText('level', offset)}`, fault: true, gives: offset,
        });
      }
    }
    const quiet = lows.map((s) => loudnessOver(lane, s.startSec, s.endSec)).filter(Number.isFinite);
    const high = loud.filter(Number.isFinite);
    if (quiet.length > 0 && high.length > 0) {
      const gap = median(high) - median(quiet);
      if (gap < FLAT_DB) {
        const offset = -+Math.min(MAX_LEVEL_DB, Math.max(1, FLAT_DB + 0.5 - gap)).toFixed(1);
        tips.push({
          id: 'contrast', key: 'level', stretches: joined(lows), offset, rampSec: 0.1,
          name: 'LITTLE CONTRAST', found: gap < 0.05 ? 'THE QUIET PARTS ARE AS LOUD AS THE PEAKS' : `THE QUIET PARTS ARE ONLY ${gap.toFixed(1)} dB UNDER THE PEAKS`,
          does: `${RIDE_NAME.level} ${rideText('level', offset)}`, fault: false,
        });
      }
    }
  }

  if (stereoSafe && lows.length > 0) {
    const over = (ps: Section[]) => median(ps.map((s) => has('width', s)).filter(Number.isFinite));
    const by = over(peaks) - over(lows);
    const offset = +Math.min(MORE_WIDTH, rideRange('width')[1] - knobs.width).toFixed(2);
    // A song in mono has no width to open.
    if (Number.isFinite(by) && by < NARROW_DB && over(peaks) > -24 && offset >= 0.05) {
      tips.push({
        id: 'wide', key: 'width', stretches: joined(peaks), offset, rampSec: 0.1,
        name: 'PEAKS NOT WIDER', found: by > -0.5 ? 'THE PEAKS ARE NO WIDER THAN THE QUIET PARTS' : `THE PEAKS ARE ${(-by).toFixed(1)} dB NARROWER THAN THE QUIET PARTS`,
        does: `${RIDE_NAME.width} ${rideText('width', offset)}`, fault: false,
      });
    }
  }
  return tips;
}

/** Where a tip rides, as a line of text: "2:01-3:05". */
export function tipWhere(t: RideTip): string {
  return t.stretches.map(([a, b]) => `${mmss(a)}-${mmss(b)}`).join(', ');
}

/** Whether a tip's ride stands (all of its stretches have it, half way in). */
export function tipLaid(t: RideTip, rides: Rides): boolean {
  const lane = rides[t.key];
  const near = t.key === 'level' ? 0.15 : 0.02;
  return !!lane && t.stretches.every(([a, b]) => Math.abs(rideAt(lane, (a + b) / 2) - t.offset) <= near);
}
