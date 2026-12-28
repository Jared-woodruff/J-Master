// The settings of the Sound step as people meet them: what each is called,
// what its two ends are in words, and what it does in a sentence. The
// chain behind them is in audio/dsp.
import type { MacroValues } from '../audio/dsp/params';
import { RIDE_NAME } from './ride-view';

export const pct = (v: number): string => `${Math.round(v * 100)}%`;
export const signedPct = (v: number): string => {
  const n = Math.round(v * 100);
  return n === 0 ? '0' : `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
};
/** "+1.2 dB", "0 dB". */
export const signedDb = (v: number): string => (Math.abs(v) < 0.05 ? '0 dB' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} dB`);

export interface Setting {
  key: keyof MacroValues;
  name: string;
  /** What the left and the right end sound like. */
  ends: readonly [string, string];
  hint: string;
  min: number;
  max: number;
  /** Where it does nothing. */
  rest: number;
  format: (v: number) => string;
  /** The meter that says how much it is taking off right now. */
  live?: 'deharshGrDb' | 'compGrDb';
}

const LIVE = 'The white line is what it takes off right now';

const TONE: Setting = { key: 'tone', name: RIDE_NAME.tone, ends: ['Warm', 'Bright'], min: -1, max: 1, rest: 0, format: signedPct,
  hint: 'Tilts the whole song from warm to bright' };
const SHAPE: Setting = { key: 'shape', name: RIDE_NAME.shape, ends: ['Scooped', 'Forward'], min: -1, max: 1, rest: 0, format: signedPct,
  hint: 'Pulls the middle back, or brings voices and guitars forward' };
const AIR: Setting = { key: 'air', name: RIDE_NAME.air, ends: ['Off', 'Airy'], min: 0, max: 1, rest: 0, format: pct,
  hint: 'Adds sheen at the very top, above 13 kHz' };
const SMOOTH: Setting = { key: 'smooth', name: RIDE_NAME.smooth, ends: ['Off', 'Silky'], min: 0, max: 1, rest: 0, format: pct, live: 'deharshGrDb',
  hint: `Calms harsh highs, only when they flare up. ${LIVE}` };
const CHARACTER: Setting = { key: 'character', name: RIDE_NAME.character, ends: ['Clean', 'Rich'], min: 0, max: 1, rest: 0, format: pct,
  hint: 'Adds the warm colour of tape and tubes' };
const DENSITY: Setting = { key: 'density', name: RIDE_NAME.density, ends: ['Open', 'Dense'], min: 0, max: 1, rest: 0, format: pct, live: 'compGrDb',
  hint: `Holds the song together and makes it thicker. ${LIVE}` };
const IMPACT: Setting = { key: 'impact', name: RIDE_NAME.impact, ends: ['Soft', 'Punchy'], min: -1, max: 1, rest: 0, format: signedPct,
  hint: 'Softens the hits, or gives them more attack' };
const WIDTH: Setting = { key: 'width', name: RIDE_NAME.width, ends: ['Narrow', 'Wide'], min: 0, max: 2, rest: 1, format: pct,
  hint: 'Narrower or wider in stereo. The bass stays in the centre' };

/** In the order the sound goes through them. */
export const SETTINGS: readonly Setting[] = [TONE, SHAPE, AIR, SMOOTH, CHARACTER, DENSITY, IMPACT, WIDTH];

/** As they stand on the Style tab. */
export const SETTING_GROUPS: readonly { name: string; settings: readonly Setting[] }[] = [
  { name: 'Colour', settings: [TONE, SHAPE, AIR, SMOOTH] },
  { name: 'Punch', settings: [CHARACTER, DENSITY, IMPACT] },
  { name: 'Space', settings: [WIDTH] },
];

export const HOW = 'Shift for fine steps · double-click to reset';
