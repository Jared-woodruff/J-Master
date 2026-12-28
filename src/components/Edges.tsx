// Clean up, Start and end: the first and the last seconds of the song, up
// close. Cut what should not be there and fade in or out, by hand on the
// picture or by number under it. Grey is the song as it came, orange is
// what the master keeps of it.
import { useEffect, useRef } from 'react';
import { useStore } from '../state/store';
import { engine, type WaveformLevel } from '../audio/engine';
import type { FadeCurve } from '../audio/dsp/params';
import { fadeGainAt } from '../audio/dsp/fades';
import { useCanvasLoop } from './meters/use-canvas-loop';
import { palette } from '../lib/palette';
import { parseClock } from '../lib/entry';
import { rulerLabel, rulerStep, rulerTicks, timecode } from '../lib/wave-math';
import { Seg } from './Choice';
import { Scrub } from './Scrub';

type Side = 'start' | 'end';

export function Edges() {
  return (
    <div className="edges">
      <Edge side="start" />
      <Edge side="end" />
    </div>
  );
}

const CURVES: { id: FadeCurve; name: string }[] = [
  { id: 'linear', name: 'Straight' }, { id: 'smooth', name: 'S-curve' }, { id: 'exp', name: 'Slow, then fast' }, { id: 'log', name: 'Fast, then slow' },
];

/** What a fade does over its length, drawn from the fade itself. */
const CURVE_PATH = Object.fromEntries(CURVES.map((c) => [c.id, Array.from({ length: 13 }, (_, i) =>
  `${i === 0 ? 'M' : 'L'}${(1 + i * 1.5).toFixed(2)} ${(13 - fadeGainAt(i / 12, 1, 0, c.id, c.id, 100) * 12).toFixed(2)}`).join('')]));

const clock = (sec: number) => timecode(sec, 1);
const seconds = (v: number) => (v > 0 && v < 0.1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(1)} s`);

function Edge({ side }: { side: Side }) {
  const start = side === 'start';
  const total = useStore((s) => s.source?.durationSec ?? 0);
  const from = useStore((s) => s.trimStartSec);
  const to = useStore((s) => (s.trimEndSec > 0 ? s.trimEndSec : s.source?.durationSec ?? 0));
  const fade = useStore((s) => (start ? s.fadeInSec : s.fadeOutSec));
  const curve = useStore((s) => (start ? s.fadeInCurve : s.fadeOutCurve));
  const cut = start ? from > 0 : to < total - 0.001;
  const st = () => useStore.getState();
  const which = start ? 'in' : 'out';
  /** One press, in seconds: a fade in is short, a fade out is not. */
  const by = start ? 0.5 : 1;

  return (
    <section className="edge" aria-label={start ? 'Start' : 'End'}>
      <CloseUp side={side} />
      <div className="edgerow">
        <label className="field">
          <span>{start ? 'Starts at' : 'Ends at'}</span>
          <Scrub label={start ? 'Where the master starts' : 'Where the master ends'} className="box" value={start ? from : to}
            min={start ? 0 : Math.min(total, from + 1)} max={start ? Math.max(0, to - 1) : total}
            step={0.01} perPx={0.02} notch={0.1} home={start ? 0 : total} format={clock} toEntry={clock} parse={parseClock}
            title="Drag, turn the wheel, or click and type a time"
            onChange={(v) => st().setTrim(side, v)} />
        </label>
        <CutHere side={side} from={from} to={to} total={total} />
        {cut ? <button type="button" className="btn btn-ghost" onClick={() => st().setTrim(side, start ? 0 : total)}>Put it back</button>
          : <CutSilence side={side} />}
      </div>
      <div className="edgerow">
        <label className="field">
          <span>{start ? 'Fade in' : 'Fade out'}</span>
          <span className="stepper">
            <button type="button" aria-label="Shorter" onClick={() => st().setFade(which, Math.max(0, +(fade - by).toFixed(1)))}>−</button>
            <Scrub label={start ? 'Fade in, seconds' : 'Fade out, seconds'} value={fade} min={0} max={600} step={0.1} perPx={0.05} notch={0.5} home={0}
              format={(v) => (v === 0 ? 'None' : seconds(v))} title="Drag, turn the wheel, or click and type"
              onChange={(v) => st().setFade(which, v)} />
            <button type="button" aria-label="Longer" onClick={() => st().setFade(which, +(fade + by).toFixed(1))}>+</button>
          </span>
        </label>
        {fade > 0 && <Seg label="Shape of the fade" value={curve} onPick={(c) => st().setFadeCurve(which, c)}
          options={CURVES.map((c) => ({
            id: c.id, title: c.name, aria: c.name,
            label: (
              <svg className="fadeshape" viewBox="0 0 20 14" width="20" height="14" aria-hidden="true" style={start ? undefined : { transform: 'scaleX(-1)' }}>
                <path d={CURVE_PATH[c.id]} />
              </svg>
            ),
          }))} />}
      </div>
    </section>
  );
}

/** The silence that was found at this end, for as long as nothing is cut there. */
function CutSilence({ side }: { side: Side }) {
  const start = side === 'start';
  const to = useStore((s) => {
    const a = s.diagIssues.find((i) => i.id === 'trim')?.action;
    return a?.type === 'trim' ? (start ? a.startSec : a.endSec) : 0;
  });
  const quiet = useStore((s) => (start ? s.source?.checks.headSilenceSec : s.source?.checks.tailSilenceSec) ?? 0);
  if (to <= 0) return null;
  return (
    <button type="button" className="btn btn-secondary" onClick={() => useStore.getState().setTrim(side, to)}
      title={start ? 'The master starts right before the music does' : 'The master ends once the last sound has rung out'}>
      Cut {quiet.toFixed(1)} s of silence
    </button>
  );
}

/** Cuts at the moment the song stands at, and says which that is: play to it, or click there in the waveform. Until then, how to. */
function CutHere({ side, from, to, total }: { side: Side; from: number; to: number; total: number }) {
  const at = useStore((s) => Math.round(s.playheadSec * 10) / 10);
  const start = side === 'start';
  // Nothing before the start or after the end is left to cut, and the two never meet.
  const sense = start ? at > 0.05 && at < to - 0.1 : at > from + 0.1 && at < total - 0.05;
  if (!sense) return <p className="note cuthow">Drag the white line, or click where the song should {start ? 'start' : 'end'}.</p>;
  return (
    <button type="button" className="btn btn-secondary cuthere" onClick={() => useStore.getState().setTrim(side, useStore.getState().playheadSec)}
      title={start ? 'Everything before the line in the waveform goes. Play the song, or click in it, to move the line · [' : 'Everything after the line in the waveform goes. Play the song, or click in it, to move the line · ]'}>
      {start ? 'Cut up to' : 'Cut from'} <span className="num">{clock(at)}</span>
    </button>
  );
}

/** The stretch the picture shows: the cut, the fade and some music after them. */
function reach(side: Side, s: ReturnType<typeof useStore.getState>): [number, number] {
  const total = s.source?.durationSec ?? 1;
  if (side === 'start') return [0, Math.min(total, Math.max(8, s.trimStartSec + Math.max(5, s.fadeInSec * 1.4)))];
  const end = s.trimEndSec > 0 ? s.trimEndSec : total;
  return [Math.max(0, Math.min(total - 8, end - Math.max(5, s.fadeOutSec * 1.4))), total];
}

/** A press this near takes hold of the cut or of the fade. */
const NEAR = 12;
const FOOT = 22, HAND = 10;

function CloseUp({ side }: { side: Side }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Held while a hand is on it: a picture that rescaled under the pointer would run away from it.
  const held = useRef<{ part: 'cut' | 'fade' | 'seek'; view: [number, number]; grab: number } | null>(null);
  const over = useRef<'cut' | 'fade' | null>(null);

  const viewNow = () => held.current?.view ?? reach(side, useStore.getState());

  useCanvasLoop(wrapRef, canvasRef, () => {
    let last: unknown[] = [];
    return ({ ctx, w, h }, fresh) => {
      const s = useStore.getState();
      const [v0, v1] = viewNow();
      const now = held.current?.part ?? over.current;
      const sig = [s.source, engine.waveform, v0, v1, s.trimStartSec, s.trimEndSec, s.fadeInSec, s.fadeOutSec, s.fadeInCurve, s.fadeOutCurve,
        s.playheadSec >= v0 && s.playheadSec <= v1 ? s.playheadSec : -1, now, s.theme];
      if (!fresh && sig.every((v, i) => v === last[i])) return;
      last = sig;
      const pal = palette();
      const total = s.source?.durationSec ?? 1;
      const from = s.trimStartSec, to = s.trimEndSec > 0 ? s.trimEndSec : total;
      const X = (sec: number) => ((sec - v0) / (v1 - v0)) * w;
      const mid = (h - FOOT) / 2, amp = mid - 6;
      ctx.fillStyle = pal.well;
      ctx.fillRect(0, 0, w, h);

      // the times along the foot
      const step = rulerStep(v1 - v0, Math.max(3, Math.floor(w / 80)));
      ctx.font = `12px 'IBM Plex Mono', monospace`;
      ctx.textBaseline = 'middle';
      for (const t of rulerTicks(v0, v1, step)) {
        const x = Math.round(X(t));
        ctx.fillStyle = pal.hair;
        ctx.fillRect(x, 0, 1, h - FOOT + 5);
        const text = rulerLabel(t, step), tw = ctx.measureText(text).width;
        ctx.fillStyle = pal.spec;
        if (x + 5 + tw < w) ctx.fillText(text, x + 5, h - FOOT / 2 + 1);
      }

      // the song as it came, and over it what the master keeps
      const len = to - from;
      const gainAt = (sec: number) => fadeGainAt(sec - from, s.fadeInSec, s.fadeOutSec, s.fadeInCurve, s.fadeOutCurve, len);
      const wave = engine.waveform?.levels;
      if (wave?.length) {
        const perPx = ((v1 - v0) * engine.sampleRate) / w;
        let level: WaveformLevel = wave[0];
        for (const l of wave) if (l.spb <= perPx) level = l;
        const column = (x: number): [number, number] => {
          const a = Math.max(0, Math.floor((v0 * engine.sampleRate + x * perPx) / level.spb));
          const b = Math.min(level.mins.length, Math.max(a + 1, Math.ceil((v0 * engine.sampleRate + (x + 1) * perPx) / level.spb)));
          let lo = 0, hi = 0;
          for (let k = a; k < b; k++) { if (level.mins[k] < lo) lo = level.mins[k]; if (level.maxs[k] > hi) hi = level.maxs[k]; }
          return [lo, hi];
        };
        for (let x = 0; x < w; x++) {
          const [lo, hi] = column(x);
          const sec = v0 + ((x + 0.5) / w) * (v1 - v0);
          ctx.fillStyle = pal.bar;
          ctx.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
          if (sec < from || sec > to) continue;
          const g = gainAt(sec);
          ctx.fillStyle = pal.signal;
          ctx.fillRect(x, mid - hi * g * amp, 1, Math.max(1, (hi - lo) * g * amp));
        }
      }

      // the cut and the fade, as things to take hold of
      const cutAt = side === 'start' ? from : to;
      const fadeSec = side === 'start' ? s.fadeInSec : s.fadeOutSec;
      const fadeAt = side === 'start' ? Math.min(to, from + fadeSec) : Math.max(from, to - fadeSec);
      ctx.strokeStyle = pal.text;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const xa = X(cutAt), xb = X(fadeAt);
      const n = Math.max(2, Math.ceil(Math.abs(xb - xa) / 3));
      for (let i = 0; i <= n; i++) {
        const x = xa + ((xb - xa) * i) / n;
        const sec = cutAt + ((fadeAt - cutAt) * i) / n;
        const g = i === n ? 1 : gainAt(sec);
        const y = h - FOOT - 4 - g * (h - FOOT - 4 - HAND);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      const cx = Math.max(1, Math.min(w - 2, xa));
      ctx.fillStyle = pal.text;
      ctx.fillRect(cx - (now === 'cut' ? 1.5 : 1), 0, now === 'cut' ? 3 : 2, h - FOOT);
      ctx.fillRect(side === 'start' ? cx - 1 : cx - 9, h - FOOT - 18, 10, 18);
      const fx = Math.max(HAND / 2, Math.min(w - HAND / 2, xb));
      const size = now === 'fade' ? HAND + 4 : HAND;
      ctx.fillRect(fx - size / 2, HAND - size / 2, size, size);

      if (s.playheadSec >= v0 && s.playheadSec <= v1) {
        ctx.fillStyle = pal.signal;
        ctx.fillRect(Math.round(X(s.playheadSec)), 0, 1, h - FOOT);
      }
    };
  });

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const st = () => useStore.getState();
    const which = side === 'start' ? 'in' : 'out';
    const places = () => {
      const s = st(), total = s.source?.durationSec ?? 1;
      const from = s.trimStartSec, to = s.trimEndSec > 0 ? s.trimEndSec : total;
      return side === 'start' ? { cut: from, fade: Math.min(to, from + s.fadeInSec) } : { cut: to, fade: Math.max(from, to - s.fadeOutSec) };
    };
    const secAt = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), [v0, v1] = viewNow();
      return v0 + ((e.clientX - r.left) / r.width) * (v1 - v0);
    };
    const near = (e: PointerEvent): 'cut' | 'fade' | null => {
      const r = el.getBoundingClientRect(), [v0, v1] = viewNow(), p = places();
      const px = (sec: number) => ((sec - v0) / (v1 - v0)) * r.width;
      const x = e.clientX - r.left, y = e.clientY - r.top;
      // The fade's handle is along the top; the cut has the rest of its line.
      if (y < NEAR * 2.2 && Math.abs(x - Math.max(5, Math.min(r.width - 5, px(p.fade)))) <= NEAR) return 'fade';
      return Math.abs(x - px(p.cut)) <= NEAR ? 'cut' : null;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      const part = near(e) ?? 'seek', sec = secAt(e), p = places();
      held.current = { part, view: reach(side, st()), grab: part === 'cut' ? sec - p.cut : part === 'fade' ? sec - p.fade : 0 };
      if (part === 'seek') st().seekSec(sec);
    };
    const move = (e: PointerEvent) => {
      const d = held.current;
      if (!d) { over.current = near(e); el.style.cursor = over.current ? 'ew-resize' : 'pointer'; return; }
      if (e.buttons === 0) { held.current = null; return; }
      const sec = secAt(e) - d.grab;
      if (d.part === 'cut') st().setTrim(side, sec);
      else if (d.part === 'fade') {
        const v = side === 'start' ? sec - places().cut : places().cut - sec;
        st().setFade(which, v < 0.02 ? 0 : +Math.max(0, v).toFixed(2));
      } else st().seekSec(sec);
    };
    const up = () => { held.current = null; };
    const leave = () => { if (!held.current) over.current = null; };
    const reset = (e: MouseEvent) => {
      const part = near(e as PointerEvent);
      if (part === 'fade') st().setFade(which, 0);
      else if (part === 'cut') st().setTrim(side, side === 'start' ? 0 : st().source?.durationSec ?? 0);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('dblclick', reset);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('dblclick', reset);
    };
  }, [side]);

  return (
    <div ref={wrapRef} className="closeup"
      title={`${side === 'start' ? 'The first seconds' : 'The last seconds'} up close: drag the line to cut, the square to fade · double-click to undo either`}>
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  );
}
