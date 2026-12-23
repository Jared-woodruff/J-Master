import { useCallback, useEffect, useRef, useState } from 'react';
import { pageScrollsUnder } from '../lib/scroll';
import { parseEntry } from '../lib/entry';

interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  /** Value arc grows from 12 o'clock instead of the left stop. */
  bipolarFrom?: number;
  format: (v: number) => string;
  /** `from`: what the knob stood at under the hand before this move (a ridden knob moves by itself, too). */
  onChange: (v: number, from: number) => void;
  /** Double-click and Home, where going back to rest is more than turning the knob there. */
  onReset?: () => void;
  /** Its ride is turning it: the dial keeps up instead of sweeping. */
  riding?: boolean;
  /** Display units per raw unit for typed entry (100 when shown as %). */
  entryScale?: number;
  /**
   * The smallest change the control keeps (a lane trim keeps 0.1 dB). Fine
   * steps from the wheel and the arrows never fall under it, so Shift can't
   * turn them into no movement at all.
   */
  step?: number;
  /** Set to the live arc's element: 0 to 1 of the sweep is its `--live`. */
  liveRef?: (el: SVGPathElement | null) => void;
}

const SWEEP = 270; // degrees, -135..+135

function angleFor(value: number, min: number, max: number): number {
  const t = (value - min) / (max - min);
  return -135 + t * SWEEP;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

// Drawn on a 100-unit plate and sized by the stylesheet (--knob), so a dial
// grows with the window and stays sharp at any scale.
const C = 50;
/** The ring: this many marks around the sweep, every fifth one long. */
const MARKS = 41;
const MARK_DEG = SWEEP / (MARKS - 1);
const RING = Array.from({ length: MARKS }, (_, i) => {
  const deg = -135 + i * MARK_DEG;
  const long = i % 5 === 0;
  const [x0, y0] = polar(C, C, long ? 38.5 : 40.5, deg);
  const [x1, y1] = polar(C, C, 48, deg);
  return { deg, x0, y0, x1, y1 };
});
/** The live arc, between the ring and the face: all of the sweep, shown by its dash. */
const LIVE = (() => {
  const r = 34;
  const [x0, y0] = polar(C, C, r, -135);
  const [x1, y1] = polar(C, C, r, 135);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 1 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
})();

export function Knob({
  label, value, min, max, defaultValue, bipolarFrom, format, onChange, onReset, riding = false, entryScale = 1, step, liveRef,
}: KnobProps) {
  // A drag adds up the movement of each event, so changing to fine (Shift)
  // half-way carries on from where the knob is instead of jumping.
  const drag = useRef<{ lastY: number; startVal: number; travel: number; sent: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  // Lit while held, like a console control under your hand.
  const [grabbed, setGrabbed] = useState(false);

  const snap = useCallback((v: number) => {
    const c = clamp(v, min, max);
    return step ? clamp(Math.round(c / step) * step, min, max) : c;
  }, [min, max, step]);

  const commitEntry = useCallback((text: string) => {
    setEditing(false);
    if (cancelled.current) { cancelled.current = false; return; }
    const parsed = parseEntry(text);
    if (!Number.isFinite(parsed)) return;
    onChange(snap(parsed / entryScale), value);
  }, [entryScale, snap, onChange, value]);

  const onPointerDown = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    // On the knob itself, never on whichever arc was under the pointer:
    // an arc can leave the tree mid-drag and take the capture with it.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { lastY: e.clientY, startVal: value, travel: 0, sent: value };
    setGrabbed(true);
  }, [value]);

  const onPointerMove = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    // The button came up somewhere this never heard about: the drag is over.
    if (e.buttons === 0) { drag.current = null; setGrabbed(false); return; }
    const fine = e.shiftKey ? 0.18 : 1;
    d.travel += ((d.lastY - e.clientY) / 160) * (max - min) * fine;
    d.lastY = e.clientY;
    // Past a stop the knob holds there, and comes back as soon as the hand does.
    d.travel = clamp(d.startVal + d.travel, min, max) - d.startVal;
    const next = snap(d.startVal + d.travel);
    onChange(next, d.sent);
    d.sent = next;
  }, [max, min, onChange, snap]);

  const onPointerUp = useCallback(() => { drag.current = null; setGrabbed(false); }, []);

  const nudge = useCallback((dir: 1 | -1, fineKey: boolean, from: number) => {
    const coarse = (max - min) / (fineKey ? 200 : 50);
    return snap(from + dir * Math.max(coarse, step ?? 0));
  }, [max, min, snap, step]);

  // Wheel over a knob turns it and nothing else: React's wheel handlers are
  // passive and can't stop the panel scrolling too, so this one is native.
  // Where the page itself scrolls, the wheel stays the page's unless the
  // knob has the focus: scrolling past a knob must not turn it.
  const svgRef = useRef<SVGSVGElement>(null);
  const latest = useRef({ value, onChange, nudge });
  latest.current = { value, onChange, nudge };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (d === 0 || e.ctrlKey) return;
      if (document.activeElement !== el && pageScrollsUnder(el)) return;
      e.preventDefault();
      const k = latest.current;
      k.onChange(k.nudge(d < 0 ? 1 : -1, e.shiftKey, k.value), k.value);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const reset = () => { if (onReset) onReset(); else onChange(defaultValue, value); };

  const angle = angleFor(value, min, max);
  const zeroAngle = bipolarFrom !== undefined ? angleFor(bipolarFrom, min, max) : -135;
  const engaged = Math.abs(angle - zeroAngle) > 0.5;
  const from = Math.min(zeroAngle, angle), to = Math.max(zeroAngle, angle);

  return (
    <>
      <span className="spec klabel">{label}</span>
      <svg
        ref={svgRef}
        className={`knob-svg ${grabbed ? 'grabbed' : ''} ${engaged ? 'engaged' : ''} ${riding ? 'riding' : ''}`}
        viewBox="0 0 100 100"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={+value.toFixed(3)}
        aria-valuetext={format(value)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onPointerUp}
        onDoubleClick={reset}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(nudge(1, e.shiftKey, value), value);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(nudge(-1, e.shiftKey, value), value);
          else if (e.key === 'Home') reset();
          else return;
          e.preventDefault(); // the key is the knob's, not the panel's scroll
        }}
      >
        {/* The ring: lit from where neutral sits to where the dial is. */}
        <g className="knob-ring">
          {RING.map((m, i) => (
            <line key={i} x1={m.x0} y1={m.y0} x2={m.x1} y2={m.y1}
              className={engaged && m.deg >= from - 0.5 && m.deg <= to + 0.5 ? 'lit' : undefined} />
          ))}
        </g>
        {liveRef && <path ref={liveRef} className="knob-live" d={LIVE} pathLength={1} />}
        {/* The face: a record, seen from above. */}
        <circle className="knob-face" cx={C} cy={C} r={29.5} />
        <circle className="knob-groove" cx={C} cy={C} r={23.5} />
        <circle className="knob-groove" cx={C} cy={C} r={17.5} />
        <g className="knob-hand" style={{ transform: `rotate(${angle.toFixed(2)}deg)` }}>
          <line x1={C} y1={C - 13} x2={C} y2={C - 29.5} />
        </g>
        {/* spindle: the Jamware square */}
        <rect className="knob-spindle" x={C - 4} y={C - 4} width="8" height="8" />
      </svg>
      {editing ? (
        <input
          className="kvalue-entry"
          autoFocus
          inputMode="decimal"
          defaultValue={+(value * entryScale).toFixed(2)}
          aria-label={`${label} value`}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => commitEntry(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitEntry(e.currentTarget.value);
            else if (e.key === 'Escape') {
              // Leaving the field blurs it, and a blur commits: not this time.
              cancelled.current = true;
              setEditing(false);
              e.stopPropagation();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className={`kvalue ${grabbed ? 'grabbed' : ''}`}
          title="Click to type a value"
          aria-label={`${label}: ${format(value)} · type a value`}
          onClick={() => { cancelled.current = false; setEditing(true); }}
        >{format(value)}</button>
      )}
    </>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
