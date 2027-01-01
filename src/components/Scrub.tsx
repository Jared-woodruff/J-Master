// A number you can take hold of. Drag it (up or right for more), turn it
// with the wheel or the arrows, or click it and type. Shift is fine.
import { useCallback, useEffect, useRef, useState } from 'react';
import { pageScrollsUnder } from '../lib/scroll';
import { parseEntry } from '../lib/entry';

interface ScrubProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** The smallest change the control keeps. */
  step: number;
  /** How far one pixel of drag goes (one step a pixel if not given). */
  perPx?: number;
  /** What one notch of the wheel or one arrow press moves; a fine one moves a step. */
  notch?: number;
  /** Home, and a cleared field, go here. */
  home?: number;
  format: (v: number) => string;
  /** The text a typed entry starts from, and how it reads back. */
  toEntry?: (v: number) => string;
  parse?: (text: string) => number;
  onChange: (v: number) => void;
  title?: string;
  className?: string;
  disabled?: boolean;
}

/** A press that moves less than this is a click. */
const DRAG_PX = 3;

export function Scrub({
  label, value, min, max, step, perPx = step, notch = step, home, format, toEntry, parse = parseEntry,
  onChange, title, className = '', disabled = false,
}: ScrubProps) {
  const [editing, setEditing] = useState(false);
  const [held, setHeld] = useState(false);
  const cancelled = useRef(false);
  /** What the field opened with: left as it was, it changes nothing (it shows less than the value has). */
  const opened = useRef('');
  const drag = useRef<{ x: number; y: number; from: number; travel: number; moved: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);

  const snap = useCallback((v: number) => {
    const s = Math.round(v / step) * step;
    return +Math.max(min, Math.min(max, s)).toFixed(4);
  }, [min, max, step]);
  const set = useCallback((v: number) => {
    const next = snap(v);
    if (next !== value) onChange(next);
  }, [snap, onChange, value]);

  const latest = useRef({ value, set, notch, step, disabled });
  latest.current = { value, set, notch, step, disabled };
  useEffect(() => {
    const el = ref.current;
    if (!el || editing) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const k = latest.current;
      if (d === 0 || e.ctrlKey || k.disabled) return;
      // Where the page scrolls, the wheel is the page's unless this has the focus.
      if (document.activeElement !== el && pageScrollsUnder(el)) return;
      e.preventDefault();
      k.set(k.value + (d < 0 ? 1 : -1) * (e.shiftKey ? k.step : k.notch));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [editing]);

  const end = () => { drag.current = null; setHeld(false); };

  if (editing) {
    const commit = (text: string) => {
      setEditing(false);
      if (cancelled.current) { cancelled.current = false; return; }
      if (text === opened.current) return;
      if (text.trim() === '' && home !== undefined) { set(home); return; }
      const v = parse(text);
      if (Number.isFinite(v)) set(v);
    };
    return (
      <input
        className={`scrub scrub-entry ${className}`} autoFocus inputMode="decimal" spellCheck={false}
        defaultValue={toEntry ? toEntry(value) : String(+value.toFixed(3))}
        aria-label={`${label}, type a value`}
        onFocus={(e) => { opened.current = e.currentTarget.value; e.currentTarget.select(); }}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') { cancelled.current = true; e.stopPropagation(); e.currentTarget.blur(); }
        }}
      />
    );
  }

  return (
    <span
      ref={ref}
      className={`scrub ${held ? 'held' : ''} ${className}`}
      role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
      aria-label={label} aria-valuemin={min} aria-valuemax={max}
      aria-valuenow={+value.toFixed(3)} aria-valuetext={format(value)}
      title={title}
      onPointerDown={(e) => {
        if (e.button !== 0 || disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from: value, travel: 0, moved: 0 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (e.buttons === 0) { end(); return; }
        const by = (e.clientX - d.x) + (d.y - e.clientY);
        d.moved += Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y);
        d.x = e.clientX; d.y = e.clientY;
        if (d.moved < DRAG_PX) return;
        if (!held) setHeld(true);
        d.travel += by * perPx * (e.shiftKey ? 0.2 : 1);
        // Past a stop it holds there, and comes back as soon as the hand does.
        d.travel = Math.max(min, Math.min(max, d.from + d.travel)) - d.from;
        set(d.from + d.travel);
      }}
      onPointerUp={() => {
        const d = drag.current;
        end();
        if (d && d.moved < DRAG_PX) { cancelled.current = false; setEditing(true); }
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={(e) => {
        if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
        const by = e.shiftKey ? step : notch;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(value + by);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(value - by);
        else if (e.key === 'Home' && home !== undefined) set(home);
        else if (e.key === 'Enter') { cancelled.current = false; setEditing(true); }
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >{format(value)}</span>
  );
}
