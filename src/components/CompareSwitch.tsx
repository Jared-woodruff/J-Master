// What you are hearing: the source or the master, at the same loudness.
// Grey is the source and orange is the master everywhere in the app, so
// this switch is the waveform's legend too. A press answers at once; held,
// it goes back when you let go (as the R key does).
import { useEffect, useRef, type PointerEvent } from 'react';
import { useStore } from '../state/store';
import { levelText } from '../lib/meter-math';

/** Held this long, a press is a listen, not a switch. */
const HOLD_MS = 350;

export function CompareSwitch() {
  const bypass = useStore((s) => s.bypass);
  const setBypass = useStore((s) => s.setBypass);
  const srcLufs = useStore((s) => s.source?.lufs ?? null);
  const est = useStore((s) => s.masterEstimate);
  const pending = useStore((s) => s.previewPending);
  // While the master is being solved again, its last figure stays, dimmed.
  const held = useRef<number | null>(null);
  if (est?.measured) held.current = est.lufs;
  const track = useStore((s) => s.source);
  const of = useRef(track);
  if (of.current !== track) { of.current = track; held.current = est?.measured ? est.lufs : null; }
  const press = useRef<{ at: number; back: boolean } | null>(null);

  // The window lost the pointer with the button still down: the listen is over.
  useEffect(() => {
    const drop = () => {
      const p = press.current;
      press.current = null;
      if (p) useStore.getState().setBypass(p.back);
    };
    window.addEventListener('blur', drop);
    return () => window.removeEventListener('blur', drop);
  }, []);

  const side = (toSource: boolean) => ({
    'aria-pressed': bypass === toSource,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { at: performance.now(), back: bypass };
      if (bypass !== toSource) setBypass(toSource);
    },
    onPointerUp: () => {
      const p = press.current;
      press.current = null;
      if (p && p.back !== toSource && performance.now() - p.at > HOLD_MS) setBypass(p.back);
    },
    onPointerCancel: () => {
      const p = press.current;
      press.current = null;
      if (p) setBypass(p.back);
    },
    // The keyboard's press (a pointer's was answered on the way down).
    onClick: (e: { detail: number }) => { if (e.detail === 0) setBypass(toSource); },
  });

  return (
    <div className="hear" role="group" aria-label="What you hear">
      <button className={`hear-src ${bypass ? 'on' : ''}`} {...side(true)}
        title="Hear the untouched source, at the master's loudness · hold for a quick compare · R">
        <span className="lamp" aria-hidden="true" />
        SOURCE
        <b>{srcLufs !== null ? levelText(srcLufs) : '--.-'}</b>
      </button>
      <button className={`hear-out ${bypass ? '' : 'on'}`} {...side(false)}
        title="Hear the master · hold for a quick compare · R">
        <span className="lamp" aria-hidden="true" />
        MASTER
        <b className={pending || !est?.measured ? 'pending' : ''}>{held.current !== null ? levelText(held.current) : '--.-'}</b>
      </button>
    </div>
  );
}
