// How a ride is shown: which measured line of the song each knob is drawn
// against, how far a turn of the knob moves that line, and what the numbers
// are called. The size of a turn comes from the chain's own filters, so
// where the orange line stands is where the master will be.
import { Biquad } from '../audio/dsp/biquad';
import { biquadDb, tuneAir, tuneShape, tuneTone } from '../audio/dsp/eqband';
import { rideClamp, rideRange, type RideKey } from '../audio/dsp/ride';
import { MEASURE_BANDS, bandRatio, type MeasureLine, type Measures } from '../audio/analysis/measures';

export const RIDE_NAME: Record<RideKey, string> = {
  level: 'LEVEL', tone: 'TONE', shape: 'SHAPE', air: 'AIR', smooth: 'SMOOTH',
  character: 'CHARACTER', density: 'DENSITY', impact: 'IMPACT', width: 'WIDTH',
};

/** The line of the song a knob is ridden against; the loudness for the ones no single line follows. */
export const RIDE_LINE: Record<RideKey, MeasureLine | 'loudness'> = {
  level: 'loudness', tone: 'tilt', shape: 'presence', air: 'top', smooth: 'harsh',
  character: 'loudness', density: 'loudness', impact: 'loudness', width: 'width',
};

/** Knobs whose turn moves their line by a known amount: for the rest the orange line shows how far the knob is turned. */
export function rideMeasured(key: RideKey): boolean {
  return key === 'level' || key === 'tone' || key === 'shape' || key === 'air' || key === 'width';
}

/** A knob with no measured effect: dB of the drawing per full turn. */
const TURN_DB = 5;
const TABLE = 33;

/**
 * How far each position of the knob stands from its middle on its own line,
 * in dB: a function of the knob, rising all the way. The filters are asked
 * at this song's own balance of bands.
 */
export function rideEffect(key: RideKey, m: Measures | null, fs: number): (v: number) => number {
  if (key === 'level') return (v) => v;
  if (key === 'width') return (v) => 20 * Math.log10(Math.max(0.1, v));
  if (key !== 'tone' && key !== 'shape' && key !== 'air') return (v) => v * TURN_DB;
  const line = RIDE_LINE[key] as Exclude<MeasureLine, 'width'>;
  const energy = m ? m.bands.map((b) => b.reduce((a, e) => a + e, 1e-12)) : MEASURE_BANDS.map(() => 1);
  const [lo, hi] = rideRange(key);
  const a = new Biquad(), b = new Biquad();
  const table = Array.from({ length: TABLE }, (_, i) => {
    const v = lo + ((hi - lo) * i) / (TABLE - 1);
    a.setIdentity();
    b.setIdentity();
    if (key === 'tone') tuneTone(a, b, fs, v);
    else if (key === 'shape') tuneShape(a, b, fs, v);
    else tuneAir(a, fs, v);
    const after = MEASURE_BANDS.map(([f0, f1], k) => {
      // Music falls away towards the top: most of a high band's energy sits
      // at its foot, where a shelf has only begun to lift.
      const fall = f0 >= 4000 ? -3 : -1;
      let g = 0, sum = 0;
      for (let q = 0; q < 6; q++) {
        const f = f0 * Math.pow(f1 / f0, (q + 0.5) / 6), w = Math.pow(f / f0, fall);
        g += w * Math.pow(10, (biquadDb(a, fs, f) + biquadDb(b, fs, f)) / 10);
        sum += w;
      }
      return energy[k] * (g / sum);
    });
    return 10 * Math.log10(bandRatio(line, after) / bandRatio(line, energy));
  });
  return (v) => {
    const x = Math.max(0, Math.min(TABLE - 1, ((v - lo) / (hi - lo)) * (TABLE - 1)));
    const i = Math.min(TABLE - 2, Math.floor(x));
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  };
}

/** The knob position that puts its line `db` from where `from` has it (held to the knob's ends). */
export function rideFor(effect: (v: number) => number, key: RideKey, from: number, db: number): number {
  const want = effect(from) + db;
  let [lo, hi] = rideRange(key);
  if (effect(hi) <= want) return hi;
  if (effect(lo) >= want) return lo;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (effect(mid) < want) lo = mid; else hi = mid;
  }
  return rideClamp(key, (lo + hi) / 2);
}

/** An offset as the console writes it: "+1.8 dB", "−24". */
export function rideText(key: RideKey, offset: number): string {
  if (key === 'level') {
    const v = Math.round(offset * 10) / 10;
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`;
  }
  const v = Math.round(offset * 100);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;
}
