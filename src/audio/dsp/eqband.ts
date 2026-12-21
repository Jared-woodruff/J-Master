// The chain's tonal filters: TONE, SHAPE, AIR, the reference match and the
// advanced EQ's bands. The chain and the console's response curve both tune
// their biquads here, so what is drawn is what is heard.
import { Biquad } from './biquad';
import { MATCH_EQ_CENTERS, type AdvEqBand } from './params';

/** TONE: a tilt around 700 Hz, as a pair of shelves that mirror each other. */
export function tuneTone(low: Biquad, high: Biquad, fs: number, tone: number): void {
  const tiltDb = tone * 4.5;
  low.setLowShelf(fs, 700, -tiltDb, 0.6);
  high.setHighShelf(fs, 700, tiltDb, 0.6);
}

/** SHAPE: forward is presence up at 3 kHz with the low-mids trimmed at 450 Hz; scooped is the inverse. */
export function tuneShape(presence: Biquad, lowMid: Biquad, fs: number, shape: number): void {
  presence.setPeaking(fs, 3000, shape * 4, 0.9);
  lowMid.setPeaking(fs, 450, -shape * 2.5, 0.9);
}

/** AIR: a 13 kHz shelf, up to +6 dB. */
export function tuneAir(shelf: Biquad, fs: number, air: number): void {
  shelf.setHighShelf(fs, 13000, air * 6, 0.75);
}

/** Band `i` of the reference match: shelves at the ends, bells between. */
export function tuneMatch(bq: Biquad, fs: number, i: number, gainDb: number): void {
  const f = MATCH_EQ_CENTERS[i];
  if (i === 0) bq.setLowShelf(fs, f * 1.4, gainDb, 0.8);
  else if (i === MATCH_EQ_CENTERS.length - 1) bq.setHighShelf(fs, f * 0.8, gainDb, 0.8);
  else bq.setPeaking(fs, f, gainDb, 1.1);
}
/** A match band this small is left out of the chain. */
export const MATCH_MIN_DB = 0.05;

export function tuneBand(bq: Biquad, fs: number, band: AdvEqBand): void {
  const f = Math.max(10, Math.min(fs * 0.45, band.freq));
  switch (band.type) {
    case 'lowshelf': bq.setLowShelf(fs, f, band.gainDb, 0.9); break;
    case 'highshelf': bq.setHighShelf(fs, f, band.gainDb, 0.9); break;
    case 'highpass': bq.setHighpass(fs, f, Math.SQRT1_2); break;
    case 'lowpass': bq.setLowpass(fs, f, Math.SQRT1_2); break;
    default: bq.setPeaking(fs, f, band.gainDb, band.q);
  }
}

/** The filter's gain at `freq`, in dB. */
export function biquadDb(bq: Biquad, fs: number, freq: number): number {
  const w = (2 * Math.PI * freq) / fs;
  const cw = Math.cos(w), sw = Math.sin(w);
  const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = bq.b0 + bq.b1 * cw + bq.b2 * c2;
  const ni = -(bq.b1 * sw + bq.b2 * s2);
  const dr = 1 + bq.a1 * cw + bq.a2 * c2;
  const di = -(bq.a1 * sw + bq.a2 * s2);
  return 10 * Math.log10(Math.max((nr * nr + ni * ni) / (dr * dr + di * di), 1e-12));
}
