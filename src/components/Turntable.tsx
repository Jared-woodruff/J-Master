// The start screen's machine: the Jamware record, drawn as a plate from a
// parts drawing. It idles round slowly; a file held over the window brings
// the arm across and the platter up, and a track being read plays at speed.
import { useEffect, useRef } from 'react';

export type DeckState = 'idle' | 'cue' | 'play';

/** One idle turn, and how much faster the platter goes in each state. */
const TURN_MS = 40000;
const RATE: Record<DeckState, number> = { idle: 1, cue: 5, play: 22 };

const C = 500;
const GROOVES = Array.from({ length: 17 }, (_, i) => 176 + i * 13.5).filter((_, i) => i !== 5 && i !== 11);
const TICKS = Array.from({ length: 72 }, (_, i) => i * 5);
const VIEW = '0 0 1100 1000';
const LABEL = 'JAMWARE RECORDS · MUSIC, MANUFACTURED. · MASTERING CONSOLE · ';

export function Turntable({ state }: { state: DeckState }) {
  const platter = useRef<HTMLDivElement>(null);
  const spin = useRef<Animation | null>(null);

  useEffect(() => {
    const el = platter.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
      { duration: TURN_MS, iterations: Infinity });
    spin.current = a;
    return () => { a.cancel(); spin.current = null; };
  }, []);

  // A platter has weight: it runs up to speed and down again.
  useEffect(() => {
    const a = spin.current;
    if (!a) return;
    let raf = 0;
    const step = () => {
      const to = RATE[state];
      const next = a.playbackRate + (to - a.playbackRate) * 0.06;
      a.playbackRate = Math.abs(to - next) < 0.02 ? to : next;
      if (a.playbackRate !== to) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [state]);

  // Three drawings, one on the other. The platter is in a box of its own, so
  // the GPU turns it: an svg turned directly is worked out again every frame.
  return (
    <div className="turntable" data-state={state} aria-hidden="true">
      {/* construction lines */}
      <svg className="tt-draft" viewBox={VIEW}>
        <path d={`M ${C} 20 V 980 M 20 ${C} H 1000`} strokeDasharray="22 6 3 6" />
        <circle cx={C} cy={C} r="462" strokeDasharray="3 7" />
        <path d="M 38 462 v 76 M 962 462 v 76 M 462 38 h 76 M 462 962 h 76" />
      </svg>
      <div ref={platter} className="tt-platter">
        <svg viewBox={VIEW}>
          <defs>
            <path id="tt-label" d={`M ${C - 96} ${C} a 96 96 0 1 1 192 0 a 96 96 0 1 1 -192 0`} />
          </defs>
          <circle className="tt-rim" cx={C} cy={C} r="430" />
          {TICKS.map((d) => (
            <path key={d} className={d % 30 === 0 ? 'tt-tick long' : 'tt-tick'}
              d={d % 30 === 0 ? `M ${C} 74 v 22` : `M ${C} 74 v 10`} transform={`rotate(${d} ${C} ${C})`} />
          ))}
          {GROOVES.map((r) => <circle key={r} className="tt-groove" cx={C} cy={C} r={r} />)}
          <circle className="tt-dead" cx={C} cy={C} r="150" />
          <circle className="tt-inner" cx={C} cy={C} r="74" />
          <text className="tt-text"><textPath href="#tt-label" textLength="596">{LABEL}</textPath></text>
          {/* One mark on the plate, so the eye can see it turn. */}
          <path className="tt-mark" d={`M ${C + 396} ${C - 7} h 34 v 14 h -34 z`} />
        </svg>
      </div>
      <svg viewBox={VIEW}>
        <rect className="tt-spindle" x={C - 21} y={C - 21} width="42" height="42" />
        {/* the arm, hung from the top right */}
        <g className="tt-arm">
          <path d="M 1010 118 V 676 l -26 52" />
          <path className="tt-shell" d="M 1003 716 l -30 60 l -24 -12 l 30 -60 z" />
          <path className="tt-weight" d="M 994 40 h 32 v 44 h -32 z" />
          <path d="M 1010 84 v 34" />
        </g>
        <circle className="tt-pivot" cx="1010" cy="118" r="34" />
        <circle className="tt-pivot in" cx="1010" cy="118" r="9" />
      </svg>
    </div>
  );
}
