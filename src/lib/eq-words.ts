// The equaliser for ears instead of figures: a word for what bothers you,
// and the gentle correction that answers it. A word uses one of the six
// points on the curve, so what it did can be seen and dragged further.
import { defaultAdvEq, eqBandActive, type AdvEqBand } from '../audio/dsp/params';

export interface EqWord {
  word: string;
  /** Which range of the curve it is heard in, counted from the bass. */
  range: number;
  /** The point it uses when that one is free. */
  home: number;
  band: Pick<AdvEqBand, 'type' | 'freq' | 'gainDb' | 'q'>;
  title: string;
}

export const EQ_WORDS: readonly EqWord[] = [
  { word: 'Boomy', range: 0, home: 0, band: { type: 'peak', freq: 110, gainDb: -3, q: 0.9 }, title: '3 dB less around 110 Hz' },
  { word: 'Thin', range: 0, home: 0, band: { type: 'lowshelf', freq: 200, gainDb: 2.5, q: 0.7 }, title: '2.5 dB more below 200 Hz' },
  { word: 'Muddy', range: 1, home: 1, band: { type: 'peak', freq: 300, gainDb: -3, q: 0.9 }, title: '3 dB less around 300 Hz' },
  { word: 'Nasal', range: 2, home: 2, band: { type: 'peak', freq: 1000, gainDb: -3, q: 1.2 }, title: '3 dB less around 1 kHz' },
  { word: 'Harsh', range: 3, home: 3, band: { type: 'peak', freq: 3500, gainDb: -3, q: 1 }, title: '3 dB less around 3.5 kHz' },
  { word: 'Dull', range: 4, home: 5, band: { type: 'highshelf', freq: 8000, gainDb: 3, q: 0.7 }, title: '3 dB more above 8 kHz' },
];

/** Still that word's correction: dragged a little further or nearer it is, turned the other way it isn't. */
const answers = (b: AdvEqBand, w: EqWord): boolean =>
  eqBandActive(b) && b.type === w.band.type && (b.ch ?? 'stereo') === 'stereo'
  && Math.sign(b.gainDb) === Math.sign(w.band.gainDb) && Math.abs(Math.log2(b.freq / w.band.freq)) < 0.25;

/** The point that carries this word's correction; -1 when none does. */
export const wordAt = (bands: readonly AdvEqBand[], w: EqWord): number => bands.findIndex((b) => answers(b, w));

/**
 * Pressing a word: the point that changes, and what it becomes. Its own
 * point goes back to rest. Otherwise it takes its home, or the first free
 * one where you have set that by hand; never one you set while there is a
 * free one left. Boomy and Thin are opposites and share a point.
 */
export function pressWord(bands: readonly AdvEqBand[], w: EqWord): { i: number; band: AdvEqBand } {
  const rest = defaultAdvEq();
  const mine = wordAt(bands, w);
  if (mine >= 0) return { i: mine, band: { ...rest[mine], ch: 'stereo' } };
  const against = EQ_WORDS.find((o) => o !== w && o.home === w.home);
  const other = against ? wordAt(bands, against) : -1;
  const free = (i: number) => !eqBandActive(bands[i]);
  const i = other >= 0 ? other : free(w.home) ? w.home : bands.findIndex((_, k) => free(k));
  return { i: i >= 0 ? i : w.home, band: { on: true, ...w.band, ch: 'stereo' } };
}
