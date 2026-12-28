// One tooltip for the whole app. It reads the plain
// `title` attributes components already set. While an element is hovered
// its text moves to data-tip and its title is left EMPTY: an empty title
// shows no native tooltip and also stops an ancestor's from showing through,
// and because the attribute is still there, a title the component changes
// or takes away mid-hover is seen (and followed) instead of going stale.
// On keyboard focus the title stays put: a screen reader reads the focused
// control's description from it.
// Segments after " · " stand on a line of their own, with key names as key
// caps. It is a pop-over the browser keeps on top of everything, an open
// pop-over included.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Tip {
  text: string;
  x: number;       // anchor centre
  top: number;     // anchor top edge
  bottom: number;  // anchor bottom edge
}

const SHOW_MS = 450;
const WARM_MS = 700;   // after one tooltip closes, the next opens fast
const KEY_RE = /^(?:(?:Ctrl|Shift|Alt)\+)?(?:[A-Z0-9?]|Space|Home|Enter|Esc|←|→|↑|↓)$/;

function renderTip(text: string) {
  const [main, ...rest] = text.split(' · ');
  return (
    <>
      <span className="tipmain">{main}</span>
      {rest.length > 0 && (
        <span className="tipmeta">
          {rest.map((seg, i) => (
            <span key={i}>
              {KEY_RE.test(seg.trim()) ? <kbd>{seg.trim()}</kbd> : seg}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

export function Tooltip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer = 0;
    let lastHidden = 0;
    /** Where the pointer was last seen, and whether what is under it came to it by itself. */
    let atX = NaN, atY = NaN, cameToIt = false;

    const strip = (el: HTMLElement) => {
      const t = el.getAttribute('title');
      if (t) { el.dataset.tip = t; el.setAttribute('title', ''); }
    };
    // Put the title back, unless the component has since set a new one or
    // taken it away (then there is nothing of ours left to put back).
    const restore = (el: HTMLElement) => {
      if (el.dataset.tip === undefined) return;
      if (el.getAttribute('title') === '') el.setAttribute('title', el.dataset.tip);
      delete el.dataset.tip;
    };
    const textOf = (el: HTMLElement) => el.dataset.tip ?? el.getAttribute('title') ?? '';
    const hide = () => {
      window.clearTimeout(timer);
      if (current) restore(current);
      current = null;
      setTip((t) => {
        if (t) lastHidden = performance.now();
        return null;
      });
    };
    const show = (el: HTMLElement) => {
      const text = textOf(el);
      if (!el.isConnected || !text) return;
      const r = el.getBoundingClientRect();
      setTip({ text, x: r.left + r.width / 2, top: r.top, bottom: r.bottom });
    };
    const arm = (el: HTMLElement, delay: number, hovered: boolean) => {
      if (current && current !== el) restore(current);
      current = el;
      if (hovered) strip(el);
      window.clearTimeout(timer);
      setTip(null);
      const warm = performance.now() - lastHidden < WARM_MS;
      timer = window.setTimeout(() => show(el), warm ? 60 : delay);
    };
    const tipTarget = (node: EventTarget | null) =>
      ((node as Element | null)?.closest?.('[data-tip], [title]:not([title=""])') as HTMLElement | null) ?? null;

    // The component re-rendered the hovered element with another title, or
    // without one: the tip follows.
    const watcher = new MutationObserver(() => {
      const el = current;
      if (!el || el.dataset.tip === undefined) return;
      const now = el.getAttribute('title');
      if (now === '') return;                 // still ours
      if (now === null) {                     // taken away
        delete el.dataset.tip;
        hide();
        return;
      }
      el.dataset.tip = now;                   // changed
      el.setAttribute('title', '');
      setTip((t) => (t ? { ...t, text: now } : t));
    });
    watcher.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['title'] });

    const onOver = (e: PointerEvent) => {
      // Not while something is being dragged: a fader slides under the pointer.
      if (e.pointerType === 'touch' || e.buttons !== 0) return;
      const el = tipTarget(e.target);
      if (el === current) return;
      if (!el) { if (current) hide(); return; }
      arm(el, SHOW_MS, true);
      // The page changed under a pointer at rest: nobody pointed at this. Its
      // tip waits for the pointer to move.
      cameToIt = e.clientX === atX && e.clientY === atY;
      if (cameToIt) window.clearTimeout(timer);
    };
    const onMove = (e: PointerEvent) => {
      if (e.clientX === atX && e.clientY === atY) return;
      atX = e.clientX;
      atY = e.clientY;
      if (cameToIt && current && e.buttons === 0) arm(current, SHOW_MS, true);
      cameToIt = false;
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Element;
      if (!target?.matches?.(':focus-visible')) return;
      const el = tipTarget(target);
      if (el) arm(el, 250, false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };

    document.addEventListener('pointerover', onOver, true);
    document.addEventListener('pointermove', onMove, { capture: true, passive: true });
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKey);
    document.documentElement.addEventListener('pointerleave', hide);
    window.addEventListener('blur', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('wheel', hide, { passive: true });
    return () => {
      hide();
      watcher.disconnect();
      document.removeEventListener('pointerover', onOver, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKey);
      document.documentElement.removeEventListener('pointerleave', hide);
      window.removeEventListener('blur', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('wheel', hide);
    };
  }, []);

  // Place below the anchor (above if there's no room), clamped on-screen.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !tip) return;
    // Shown last, it stands on top.
    if (!box.matches(':popover-open')) box.showPopover();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const margin = 8;
    const left = Math.max(margin, Math.min(window.innerWidth - w - margin, tip.x - w / 2));
    const below = tip.bottom + 8;
    const top = below + h + margin > window.innerHeight ? Math.max(margin, tip.top - 8 - h) : below;
    box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    box.style.visibility = 'visible';
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={boxRef} popover="manual" className="tip" role="tooltip" style={{ visibility: 'hidden' }}>
      {renderTip(tip.text)}
    </div>
  );
}
