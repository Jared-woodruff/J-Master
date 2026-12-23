// Where a knob stands right now, its ride included: the motor on a console
// fader. Rounded to what a dial can show, so a knob that isn't moving to the
// eye doesn't draw again 46 times a second.
import { useStore, riddenValue } from '../state/store';
import { rideRange, type RideKey } from '../audio/dsp/ride';

export function useRiddenValue(key: RideKey): number {
  return useStore((s) => {
    if (s.rideHold?.[key] === undefined && !s.rides[key]) return key === 'level' ? 0 : s.macros[key];
    const [lo, hi] = rideRange(key);
    const grain = (hi - lo) / 400;
    return +(Math.round(riddenValue(s, key, s.playheadSec) / grain) * grain).toFixed(4);
  });
}
