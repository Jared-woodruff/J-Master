// Where a slider stands right now (or at a moment it is held to), its change
// over time included: it moves with the song, like a motor fader. Rounded to
// what it can show, so one that isn't moving to the eye doesn't draw again
// 46 times a second.
import { useStore, riddenValue } from '../state/store';
import { rideRange, type RideKey } from '../audio/dsp/ride';

export function useRiddenValue(key: RideKey, atSec?: number): number {
  return useStore((s) => {
    if (s.rideHold?.[key] === undefined && !s.rides[key]) return key === 'level' ? 0 : s.macros[key];
    const [lo, hi] = rideRange(key);
    const grain = (hi - lo) / 400;
    return +(Math.round(riddenValue(s, key, atSec ?? s.playheadSec) / grain) * grain).toFixed(4);
  });
}
