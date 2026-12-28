// Before and after: the song as it came, and the master, at the same
// loudness, so louder never wins by being louder. Grey is before and orange
// is after everywhere in the app, so this switch is the waveform's legend
// too. A press answers at once; held, it goes back when you let go (as the
// R key does).
import { useEffect, useRef, type PointerEvent } from 'react';
import { useStore } from '../state/store';

/** Held this long, a press is a listen, not a switch. */
const HOLD_MS = 350;

export function CompareSwitch() {
  const bypass = useStore((s) => s.bypass);
  const setBypass = useStore((s) => s.setBypass);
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

  const side = (before: boolean) => ({
    type: 'button' as const,
    'aria-pressed': bypass === before,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { at: performance.now(), back: bypass };
      if (bypass !== before) setBypass(before);
    },
    onPointerUp: () => {
      const p = press.current;
      press.current = null;
      if (p && p.back !== before && performance.now() - p.at > HOLD_MS) setBypass(p.back);
    },
    onPointerCancel: () => {
      const p = press.current;
      press.current = null;
      if (p) setBypass(p.back);
    },
    // The keyboard's press (a pointer's was answered on the way down).
    onClick: (e: { detail: number }) => { if (e.detail === 0) setBypass(before); },
  });

  return (
    <div className="hear" role="group" aria-label="What you hear">
      <button className="hear-before" {...side(true)}
        title="Hear the song as it came, at the master’s loudness · hold for a quick listen · R">Before</button>
      <button className="hear-after" {...side(false)}
        title="Hear the master · hold for a quick listen · R">After</button>
    </div>
  );
}
