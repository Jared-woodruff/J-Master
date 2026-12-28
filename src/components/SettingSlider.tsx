// One setting of the sound: its slider, a lamp that takes it out and puts
// it back in, and a way to what moves it while the song plays. The white
// line under two of them is what they take off this very moment.
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { MacroValues } from '../audio/dsp/params';
import type { RideLane } from '../audio/dsp/ride';
import { HOW, type Setting } from '../lib/settings';
import { useRiddenValue } from '../lib/use-ride-value';
import { Slider } from './Slider';

/**
 * A setting that was taken out keeps its value here until it is put back
 * in. Anything that sets the sound afresh (a style, the other version, a
 * new song) forgets it: that value belonged to the sound before.
 */
interface Parked { value: number; lane: RideLane | undefined }
const useParked = create<{ of: unknown[]; held: Partial<Record<keyof MacroValues, Parked>> }>(() => ({ of: [], held: {} }));

const soundOf = (): unknown[] => {
  const s = useStore.getState();
  return [s.lastPresetId, s.presetAmount, s.source, s.activeSlot];
};
function park(key: keyof MacroValues, p: Parked | undefined): void {
  const of = soundOf(), was = useParked.getState();
  useParked.setState({ of, held: { ...(of.every((v, i) => v === was.of[i]) ? was.held : {}), [key]: p } });
}

/** The live line at its full length, dB (square-root scaled, as gain reduction is everywhere). */
const LIVE_FULL_DB = 12;

function useLive(meter: Setting['live']) {
  const el = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!meter) return;
    let last = '';
    return engine.onMeters((f) => {
      const v = Math.sqrt(Math.max(0, Math.min(1, (f.idle ? 0 : f[meter]) / LIVE_FULL_DB))).toFixed(3);
      if (v === last || !el.current) return;
      last = v;
      el.current.style.setProperty('--live', v);
    });
  }, [meter]);
  const bind = useRef((x: HTMLElement | null) => { el.current = x; });
  return meter ? bind.current : undefined;
}

export function SettingSlider({ of: m }: { of: Setting }) {
  const base = useStore((s) => s.macros[m.key]);
  const rides = useStore((s) => s.rides[m.key] !== undefined);
  const writing = useStore((s) => s.rideHold?.[m.key] !== undefined);
  const v = useRiddenValue(m.key);
  const parked = useParked((p) => p.held[m.key]);
  const fresh = useStore((s) => [s.lastPresetId, s.presetAmount, s.source, s.activeSlot].every((x, i) => x === useParked.getState().of[i]));
  const held = fresh ? parked : undefined;
  const liveRef = useLive(m.live);
  const inUse = Math.abs(base - m.rest) > 1e-6 || rides || writing;
  const st = () => useStore.getState();

  const flip = () => {
    const s = st();
    if (inUse) {
      park(m.key, { value: s.macros[m.key], lane: s.rides[m.key] });
      s.setModule(m.key, m.rest, undefined);
    } else if (held) {
      s.setModule(m.key, held.value, held.lane);
      park(m.key, undefined);
    }
  };

  return (
    <Slider label={m.name} value={v} min={m.min} max={m.max} rest={m.rest} ends={m.ends} format={m.format}
      entryScale={100} moving={rides || writing} liveRef={liveRef} title={`${m.hint} · ${HOW}`}
      onChange={(n, from) => { if (held) park(m.key, undefined); st().turnKnob(m.key, n, from); }}
      onReset={() => {
        if (held) park(m.key, undefined);
        const s = st();
        // What it does part by part stays: it goes back to rest underneath.
        if (s.rideArmed && s.playing) s.turnKnob(m.key, m.rest); else s.setMacro(m.key, m.rest);
      }}
      aside={(
        <>
          {(inUse || held) && (
            <button type="button" className="sl-lamp" aria-pressed={inUse} onClick={flip} aria-label={`${m.name} in use`}
              title={inUse ? `Hear the master without ${m.name}` : `Put ${m.name} back in, at ${m.format(held!.value)}`}>
              <span className={`lamp ${inUse ? 'signal' : ''}`} />
            </button>
          )}
          {(rides || writing) && (
            <button type="button" className="sl-link" onClick={() => { st().setRideLane(m.key); st().go('time'); }}
              title={`${m.name} changes while the song plays. Moving it here takes the whole line along · click to see the line`}>
              {writing ? 'recording' : 'part by part'}
            </button>
          )}
        </>
      )} />
  );
}
