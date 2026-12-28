// Which of the things "Master it for me" does are in the master now: the
// fixes, a style, a loudness of its own. All of it is read from the console
// as it stands, never from a list of what was pressed, so it holds whatever
// else has been changed since. Pure: no store, no engine.
import { NEUTRAL_MACROS, fixesIn, heldTo, sameSliders, styledMacros } from './console';
import type { JMasterState } from './store';

type State = Pick<JMasterState, 'macros' | 'sliderFixes' | 'presetId' | 'lastPresetId' | 'presetAmount' | 'userPresets'>;

/** The sliders were moved by hand since the style was picked. (The loudness is a step of its own, and no part of this.) */
export const styleChanged = (s: State): boolean => !sameSliders(s.macros, heldTo(styledMacros(s), fixesIn(s)));

/** A style, or sliders moved by hand, shapes the sound. */
export const styleIn = (s: State): boolean => !sameSliders(s.macros, heldTo(NEUTRAL_MACROS, fixesIn(s)));

/** As loud as the song came, for a target; null for a song too quiet to say. */
export function ownTarget(s: Pick<JMasterState, 'source'>): number | null {
  const was = s.source?.lufs;
  return was === undefined || was <= -69 ? null : Math.max(-24, Math.min(-6, +was.toFixed(1)));
}

/** The least that counts as louder or quieter, dB. */
export const LOUDER_DB = 0.5;

/** The master is made louder or quieter than the song came. */
export function loudnessIn(s: Pick<JMasterState, 'source' | 'targetLufs'>): boolean {
  const own = ownTarget(s);
  return own !== null && Math.abs(s.targetLufs - own) >= LOUDER_DB;
}
