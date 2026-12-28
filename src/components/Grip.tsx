// The number of a song in a list, which is also what moves it: dragged with
// the pointer, or with the arrow keys while it has the focus.
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useStore } from '../state/store';

/** Moves a row with the pointer, a place at a time; near an edge the list scrolls along. */
function startDrag(e: ReactPointerEvent, id: number, list: RefObject<HTMLElement | null>, onEnd: () => void): void {
  let y = e.clientY;
  let frame = 0;
  // Read again on each move: every move re-orders them.
  const place = () => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
    const from = rows.findIndex((r) => r.dataset.row === String(id));
    if (from < 0) return;
    const mid = rows.map((r) => { const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2; });
    let to = from;
    while (to < rows.length - 1 && y > mid[to + 1]) to++;
    while (to > 0 && y < mid[to - 1]) to--;
    if (to !== from) useStore.getState().moveBatchItem(id, to - from);
  };
  const tick = () => {
    const el = list.current;
    if (el) {
      const b = el.getBoundingClientRect();
      const over = y < b.top + 30 ? y - (b.top + 30) : y > b.bottom - 30 ? y - (b.bottom - 30) : 0;
      if (over !== 0) { el.scrollTop += Math.round(over / 4); place(); }
    }
    frame = requestAnimationFrame(tick);
  };
  const move = (ev: PointerEvent) => { y = ev.clientY; place(); };
  const end = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  frame = requestAnimationFrame(tick);
}

export function Grip({ id, no, of, name, list, locked, onHeld }: {
  id: number;
  /** Its place in the list, from 1, and how many there are. */
  no: number;
  of: number;
  name: string;
  /** What the rows are in, each marked `data-row`. */
  list: RefObject<HTMLElement | null>;
  locked: boolean;
  onHeld: (id: number | null) => void;
}) {
  const move = (by: 1 | -1) => { if (no + by >= 1 && no + by <= of) useStore.getState().moveBatchItem(id, by); };
  return (
    <button type="button" className="grip" aria-disabled={locked || of < 2}
      aria-label={`${name}, number ${no} of ${of}. Press the up or down arrow to move it.`}
      title={locked || of < 2 ? undefined : 'Drag it to another place. This is the track number the file gets · ↑ · ↓'}
      onPointerDown={(e) => {
        if (e.button !== 0 || locked || of < 2) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        onHeld(id);
        startDrag(e, id, list, () => onHeld(null));
      }}
      onKeyDown={(e) => {
        if (locked || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        move(e.key === 'ArrowUp' ? -1 : 1);
      }}>
      <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true">
        {[1, 6, 11].map((y) => [0, 5].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="2" height="2" />))}
      </svg>
      <span className="num">{no}</span>
    </button>
  );
}
