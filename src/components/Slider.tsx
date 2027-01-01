// The app's one control for "how much": its name and value over a track,
// and what both ends mean in words under it. Press the track to go there,
// drag, turn the wheel, use the arrows, or click the value and type it.
// Shift is fine, a double-click or Home goes back to where it does nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { pageScrollsUnder } from '../lib/scroll';
import { parseEntry } from '../lib/entry';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Where it does nothing: the fill grows from here, and a double-click goes back here. */
  rest: number;
  /** What the left and the right end are, in words. */
  ends?: readonly [string, string];
  format: (v: number) => string;
  /** `from`: what it stood at under the hand before this move (one that changes over time moves by itself, too). */
  onChange: (v: number, from: number) => void;
  /** Double-click and Home, where going back is more than setting it there. */
  onReset?: () => void;
  /** Display units per raw unit for typed entry (100 when shown as %). */
  entryScale?: number;
  /** The smallest change it keeps. Fine steps never fall under it. */
  step?: number;
  title?: string;
  disabled?: boolean;
  /** After the name: a lamp that takes it out, or a way to what else moves it. */
  aside?: ReactNode;
  /** It is being moved from elsewhere: it keeps up instead of sweeping. */
  moving?: boolean;
  /** Figures to compare with, as marks on the track; `text` stands under one, between the ends. */
  marks?: readonly { at: number; kind: string; name: string; text?: string }[];
  /** Set to the thin line's element: 0 to 1 of the track is its `--live`. */
  liveRef?: (el: HTMLElement | null) => void;
  className?: string;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
/** Pressed this near the handle, it is taken hold of; further off, it comes to the pointer. */
const HOLD_PX = 12;

export function Slider({
  label, value, min, max, rest, ends, format, onChange, onReset, entryScale = 1, step, title, disabled = false,
  aside, moving = false, marks, liveRef, className = '',
}: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  // A drag adds up the movement of each event, so changing to fine (Shift)
  // half-way carries on from where it is instead of jumping.
  const drag = useRef<{ x: number; start: number; travel: number; sent: number; width: number } | null>(null);
  const [held, setHeld] = useState(false);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  /** What the field opened with: left as it was, it changes nothing (it shows less than the value has). */
  const opened = useRef('');

  const snap = useCallback((v: number) => {
    const c = clamp(v, min, max);
    return step ? +clamp(Math.round(c / step) * step, min, max).toFixed(4) : c;
  }, [min, max, step]);

  const nudge = useCallback((dir: 1 | -1, fine: boolean, from: number) =>
    snap(from + dir * Math.max((max - min) / (fine ? 200 : 50), step ?? 0)), [max, min, snap, step]);

  // React's wheel handlers are passive and can't stop the page scrolling
  // too, so this one is native. Where the page scrolls, the wheel stays the
  // page's unless the slider has the focus.
  const latest = useRef({ value, onChange, nudge, disabled });
  latest.current = { value, onChange, nudge, disabled };
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const k = latest.current;
      if (d === 0 || e.ctrlKey || k.disabled) return;
      if (document.activeElement !== el && pageScrollsUnder(el)) return;
      e.preventDefault();
      k.onChange(k.nudge(d < 0 ? 1 : -1, e.shiftKey, k.value), k.value);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const reset = () => { if (disabled) return; if (onReset) onReset(); else onChange(rest, value); };
  const end = () => { drag.current = null; setHeld(false); };

  const commit = (text: string) => {
    setEditing(false);
    if (cancelled.current) { cancelled.current = false; return; }
    if (text === opened.current) return;
    const v = parseEntry(text);
    if (Number.isFinite(v)) onChange(snap(v / entryScale), value);
  };

  const at = (v: number) => clamp((v - min) / (max - min), 0, 1) * 100;
  const here = at(value), from = at(rest);
  const engaged = Math.abs(here - from) > 0.2;

  return (
    <div className={`slider ${engaged ? 'engaged' : ''} ${held ? 'held' : ''} ${moving ? 'moving' : ''} ${disabled ? 'off' : ''} ${className}`} title={title}>
      <div className="sl-head">
        <span className="sl-name">{label}</span>
        {aside}
        <span className="sl-gap" />
        {editing ? (
          <input
            className="sl-entry num" autoFocus inputMode="decimal"
            defaultValue={+(value * entryScale).toFixed(2)}
            aria-label={`${label}, type a value`}
            onFocus={(e) => { opened.current = e.currentTarget.value; e.currentTarget.select(); }}
            onBlur={(e) => commit(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                // Leaving the field blurs it, and a blur commits: not this time.
                cancelled.current = true;
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button type="button" className="sl-value num" disabled={disabled} title="Click to type a value"
            aria-label={`${label}: ${format(value)}, type a value`}
            onClick={() => { cancelled.current = false; setEditing(true); }}>{format(value)}</button>
        )}
      </div>
      <div
        ref={track} className="sl-track"
        role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
        aria-label={label} aria-valuemin={min} aria-valuemax={max}
        aria-valuenow={+value.toFixed(3)} aria-valuetext={format(value)}
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          const w = Math.max(1, r.width);
          let start = value;
          if (Math.abs(e.clientX - r.left - (here / 100) * w) > HOLD_PX) {
            start = snap(min + clamp((e.clientX - r.left) / w, 0, 1) * (max - min));
            onChange(start, value);
          }
          drag.current = { x: e.clientX, start, travel: 0, sent: start, width: w };
          setHeld(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          // The button came up somewhere this never heard about: the drag is over.
          if (e.buttons === 0) { end(); return; }
          if (e.clientX === d.x) return;
          d.travel += ((e.clientX - d.x) / d.width) * (max - min) * (e.shiftKey ? 0.18 : 1);
          d.x = e.clientX;
          // Past an end it holds there, and comes back as soon as the hand does.
          d.travel = clamp(d.start + d.travel, min, max) - d.start;
          const next = snap(d.start + d.travel);
          onChange(next, d.sent);
          d.sent = next;
        }}
        onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={reset}
        onKeyDown={(e) => {
          if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(nudge(1, e.shiftKey, value), value);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(nudge(-1, e.shiftKey, value), value);
          else if (e.key === 'Home') reset();
          else return;
          e.preventDefault(); // the key is the slider's, not the page's scroll
        }}
      >
        <i className="sl-rail" />
        <i className="sl-fill" style={{ left: `${Math.min(here, from)}%`, right: `${100 - Math.max(here, from)}%` }} />
        <i className="sl-rest" style={{ left: `${from}%` }} />
        {marks?.map((m) => <i key={m.kind} className={`sl-mark ${m.kind}`} style={{ left: `${at(m.at)}%` }} role="img" aria-label={m.name} />)}
        {liveRef && <i className="sl-live" ref={liveRef} />}
        <i className="sl-hand" style={{ left: `${here}%` }} />
      </div>
      {ends && (
        <div className="sl-ends" aria-hidden="true">
          <span>{ends[0]}</span>
          {marks?.map((m) => m.text && at(m.at) > 16 && at(m.at) < 84 && <span key={m.kind} className="sl-said" style={{ left: `${at(m.at)}%` }}>{m.text}</span>)}
          <span>{ends[1]}</span>
        </div>
      )}
    </div>
  );
}
