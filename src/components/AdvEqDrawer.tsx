// The console's curve: what TONE, SHAPE, AIR, a reference match and the EQ
// do to the balance, drawn over the live spectrum by the chain's own
// filters. It is always in view and moves as the dials do. Opened, the six
// EQ bands come up on it as handles, with the selected band's inspector
// under the graph: on/off, shape (shelves, bell, high-pass, low-pass),
// where it acts (both channels, the MID only, the SIDE only), and typed
// frequency, gain and Q.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { eqBandActive, type AdvEqBand, type EqBandType, type EqChannel } from '../audio/dsp/params';
import { logFreqs, toneCurves, type ToneCurves } from '../lib/tone-curve';
import { palette } from '../lib/palette';
import { pageScrollsUnder } from '../lib/scroll';
import { parseEntry, parseFreq } from '../lib/entry';

const FS = 48000;
const F_LO = 20;
const F_HI = 20000;
const DB_RANGE = 12;

function freqToX(f: number, w: number): number {
  return (Math.log(f / F_LO) / Math.log(F_HI / F_LO)) * w;
}
function xToFreq(x: number, w: number): number {
  return F_LO * Math.pow(F_HI / F_LO, Math.max(0, Math.min(1, x / w)));
}
function gainToY(g: number, h: number): number {
  return h / 2 - (Math.max(-DB_RANGE, Math.min(DB_RANGE, g)) / DB_RANGE) * (h / 2);
}
function yToGain(y: number, h: number): number {
  return Math.max(-DB_RANGE, Math.min(DB_RANGE, ((h / 2 - y) / (h / 2)) * DB_RANGE));
}

const isCut = (b: AdvEqBand) => b.type === 'highpass' || b.type === 'lowpass';

const fmtHz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)}K` : `${Math.round(f)}`);

const TYPES: { id: EqBandType; label: string; title: string }[] = [
  { id: 'highpass', label: 'HP', title: 'High-pass · 12 dB/octave: everything below goes' },
  { id: 'lowshelf', label: 'LO SHELF', title: 'Low shelf: lifts or lowers everything below' },
  { id: 'peak', label: 'BELL', title: 'Bell: a boost or cut around one frequency · Q sets how wide' },
  { id: 'highshelf', label: 'HI SHELF', title: 'High shelf: lifts or lowers everything above' },
  { id: 'lowpass', label: 'LP', title: 'Low-pass · 12 dB/octave: everything above goes' },
];
const CHANNELS: { id: EqChannel; label: string; title: string }[] = [
  { id: 'stereo', label: 'STEREO', title: 'Both channels alike' },
  { id: 'mid', label: 'MID', title: 'Only what is in the middle (the mono sum): vocal, kick, bass' },
  { id: 'side', label: 'SIDE', title: 'Only what differs between left and right: width, ambience' },
];

/** A number field that commits on Enter or on leaving it, and gives up on Esc. */
function NumField({ label, value, unit, onCommit, width = 62, parse = parseEntry }: {
  label: string; value: string; unit: string; onCommit: (v: number) => void; width?: number;
  parse?: (text: string) => number;
}) {
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = () => {
    if (!cancelled.current && text !== null) {
      const v = parse(text);
      if (Number.isFinite(v)) onCommit(v);
    }
    cancelled.current = false;
    setText(null);
  };
  return (
    <label className="eqfield">
      <span className="spec">{label}</span>
      <input
        type="text" inputMode="decimal" spellCheck={false} style={{ width }}
        value={text ?? value}
        aria-label={`${label} ${unit}`}
        onFocus={(e) => { setText(value); e.currentTarget.select(); }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') { cancelled.current = true; e.stopPropagation(); e.currentTarget.blur(); }
        }}
      />
      <span className="spec">{unit}</span>
    </label>
  );
}

export function AdvEqDrawer({ open }: { open: boolean }) {
  const advEq = useStore((s) => s.advEq);
  const setAdvBand = useStore((s) => s.setAdvBand);
  const resetAdvEq = useStore((s) => s.resetAdvEq);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragBand = useRef<number>(-1);
  const [selected, setSelected] = useState(0);
  const selectedRef = useRef(0);
  selectedRef.current = selected;
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let w = 0, h = 0, dpr = 1;
    // Paints only when something drawn changed (or the backdrop moves).
    let prevSig: unknown[] = [];
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      w = wrap.clientWidth; h = wrap.clientHeight;
      const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      prevSig = [];
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const freqs = logFreqs(240, F_LO, F_HI);
    // The curve is worked out when a setting changes and glides there, so a
    // preset is seen to bend it. `shown` is what is on the glass.
    let want: ToneCurves | null = null;
    let wantKey: unknown[] = [];
    const shown = { mid: new Float32Array(freqs.length), side: new Float32Array(freqs.length) };
    let settled = false;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const glide = (cur: Float32Array, to: Float32Array): boolean => {
      let far = 0;
      for (let i = 0; i < cur.length; i++) {
        const d = to[i] - cur[i];
        cur[i] += still.matches ? d : d * 0.28;
        far = Math.max(far, Math.abs(to[i] - cur[i]));
      }
      if (far < 0.01) { cur.set(to); return true; }
      return false;
    };

    /** The track that has played since it was loaded (its spectrum is on the plate). */
    let heard: unknown = null;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      // Dragged to a display with another scale: the backing store follows.
      if ((window.devicePixelRatio || 1) !== dpr) resize();
      if (w === 0) return;
      const st = useStore.getState();
      const bands = st.advEq;
      const pal = palette();
      // While playing, the live spectrum behind the curve moves every frame.
      const editing = openRef.current;
      const key = [bands, st.macros.tone, st.macros.shape, st.macros.air, st.matchEqGains];
      if (!want || key.some((v, i) => v !== wantKey[i])) {
        wantKey = key;
        want = toneCurves({ ...st.macros, advEq: bands, matchEqGains: st.matchEqGains }, freqs, FS);
        settled = false;
      }
      if (st.playing && heard !== st.source) heard = st.source;
      const idle = !st.audition.active && heard !== st.source;
      const sig = [bands, idle, st.source, st.playing || st.audition.active || !settled ? performance.now() : 0, w, h, dpr, pal,
        selectedRef.current, editing, st.bypass, want];
      if (sig.length === prevSig.length && sig.every((v, i) => v === prevSig[i])) return;
      prevSig = sig;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = pal.well;
      ctx.fillRect(0, 0, w, h);

      // grid: octave lines + dB rules
      ctx.fillStyle = pal.hair;
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
        ctx.globalAlpha = f === 100 || f === 1000 || f === 10000 ? 0.9 : 0.4;
        ctx.fillRect(Math.round(freqToX(f, w)), 0, 1, h);
      }
      for (const db of [-6, 0, 6]) {
        ctx.globalAlpha = db === 0 ? 0.9 : 0.4;
        ctx.fillRect(0, Math.round(gainToY(db, h)), w, 1);
      }
      ctx.globalAlpha = 1;

      // Behind the curve, the output's spectrum; before anything has played,
      // the source's on average, in grey.
      {
        const average = idle ? engine.readAverageDb() : null;
        const spec = average ?? engine.readSpectrum();
        const nyq = engine.sampleRate / 2;
        ctx.fillStyle = average ? pal.spec : pal.signal;
        ctx.globalAlpha = average ? 0.17 : 0.14;
        const cols = 90;
        const bw = w / cols;
        for (let c = 0; spec.length > 0 && c < cols; c++) {
          const f0 = F_LO * Math.pow(F_HI / F_LO, c / cols);
          const f1 = F_LO * Math.pow(F_HI / F_LO, (c + 1) / cols);
          const i0 = Math.max(0, Math.floor((f0 / nyq) * spec.length));
          const i1 = Math.min(spec.length, Math.max(i0 + 1, Math.ceil((f1 / nyq) * spec.length)));
          let pk = average ? -200 : 0;
          for (let i = i0; i < i1; i++) if (spec[i] > pk) pk = spec[i];
          // The analyser's own bytes run from -100 to -30 dB.
          const bh = Math.max(0, Math.min(1, average ? (pk + 100) / 70 : pk / 255)) * h;
          ctx.fillRect(c * bw, h - bh, Math.max(1, bw - 1), bh);
        }
        ctx.globalAlpha = 1;
      }

      // Everything together, as a line over a tint from flat to where it goes
      // (MID and SIDE apart once a band treats them apart). REF passes it by.
      settled = [glide(shown.mid, want.mid), glide(shown.side, want.side)].every(Boolean);
      const trace = (vals: Float32Array) => {
        for (let i = 0; i < freqs.length; i++) {
          const x = (i / (freqs.length - 1)) * w;
          const y = gainToY(vals[i], h);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      };
      const curve = (vals: Float32Array, colour: string, width: number, dash: number[]) => {
        ctx.strokeStyle = colour;
        ctx.lineWidth = width;
        ctx.lineJoin = 'round';
        ctx.setLineDash(dash);
        ctx.beginPath();
        trace(vals);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      const rest = st.bypass ? 0.35 : 1;
      let bent = 0;
      for (const v of shown.mid) bent = Math.max(bent, Math.abs(v));
      for (const v of shown.side) bent = Math.max(bent, Math.abs(v));
      ctx.globalAlpha = 0.16 * rest;
      ctx.fillStyle = pal.signal;
      ctx.beginPath();
      trace(shown.mid);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(0, h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = rest;
      if (want.split) curve(shown.side, pal.src, 1.4, [4, 3]);
      curve(shown.mid, bent < 0.05 ? pal.spec : pal.signal, bent < 0.05 ? 1.4 : 2.2, []);
      // Editing, the bands' own sum too: the line the handles sit on.
      const others = st.macros.tone !== 0 || st.macros.shape !== 0 || st.macros.air !== 0 || st.matchEqGains.some((g) => g !== 0);
      if (editing && others) curve(want.eqMid, pal.text, 1, []);
      ctx.globalAlpha = 1;

      // handles
      ctx.font = `600 10px 'IBM Plex Mono', monospace`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      if (editing) bands.forEach((b, i) => {
        const x = freqToX(b.freq, w);
        const y = gainToY(isCut(b) ? 0 : b.gainDb, h);
        const live = eqBandActive(b);
        if (i === selectedRef.current) {
          ctx.strokeStyle = pal.text;
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 9.5, y - 9.5, 19, 19);
        }
        ctx.fillStyle = live ? pal.signal : pal.spec;
        if (!b.on) ctx.globalAlpha = 0.45;
        ctx.fillRect(x - 7, y - 7, 14, 14);
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.well;
        ctx.fillText(`${i + 1}`, x, y + 1);
      });
      ctx.textAlign = 'left';

      // axis labels
      ctx.font = `10px 'IBM Plex Mono', monospace`;
      ctx.fillStyle = pal.spec;
      ctx.textBaseline = 'bottom';
      for (const [f, label] of [[50, '50'], [100, '100'], [500, '500'], [1000, '1K'], [5000, '5K'], [10000, '10K']] as [number, string][]) {
        ctx.fillText(label, freqToX(f, w) + 4, h - 3);
      }
      ctx.textBaseline = 'top';
      ctx.fillText('+6', 4, gainToY(6, h) + 3);
      ctx.fillText('−6', 4, gainToY(-6, h) + 3);
      // The key, top right: only what is on the plate.
      const keys: [string, string][] = [];
      if (want.split) keys.push(['SIDE', pal.src], ['MID', pal.signal]);
      if (editing && others) keys.push(['EQ ALONE', pal.text]);
      if (!want.split && editing && others) keys.push(['ALL', pal.signal]);
      ctx.textAlign = 'right';
      let kx = w - 6;
      for (const [text, ink] of keys) {
        ctx.fillStyle = ink;
        ctx.fillText(text, kx, 5);
        kx -= ctx.measureText(text).width + 12;
      }
      ctx.textAlign = 'left';
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  // interactions
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = () => wrap.getBoundingClientRect();

    const hit = (cx: number, cy: number): number => {
      if (!openRef.current) return -1;
      const r = rect();
      const bands = useStore.getState().advEq;
      let best = -1, bestD = 16;
      bands.forEach((b, i) => {
        const x = freqToX(b.freq, r.width);
        const y = gainToY(isCut(b) ? 0 : b.gainDb, r.height);
        const d = Math.hypot(cx - r.left - x, cy - r.top - y);
        if (d < bestD) { bestD = d; best = i; }
      });
      return best;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      // Closed, the curve is the way in.
      if (!openRef.current) { useStore.getState().setAdvEqOpen(true); return; }
      const i = hit(e.clientX, e.clientY);
      if (i >= 0) {
        dragBand.current = i;
        setSelected(i);
        canvas.setPointerCapture(e.pointerId);
      }
    };
    const onMove = (e: PointerEvent) => {
      const r = rect();
      // The button came up somewhere this never heard about.
      if (dragBand.current >= 0 && e.buttons === 0) dragBand.current = -1;
      if (dragBand.current >= 0) {
        const i = dragBand.current;
        const band = useStore.getState().advEq[i];
        const freq = Math.round(Math.max(20, Math.min(20000, xToFreq(e.clientX - r.left, r.width))));
        // A high-pass or low-pass has no gain to drag: it only moves along.
        const patch: Partial<AdvEqBand> = isCut(band)
          ? { freq }
          : { freq, gainDb: +yToGain(e.clientY - r.top, r.height).toFixed(1) };
        useStore.getState().setAdvBand(i, patch);
      } else {
        canvas.style.cursor = !openRef.current ? 'pointer' : hit(e.clientX, e.clientY) >= 0 ? 'grab' : 'crosshair';
      }
    };
    const onUp = () => { dragBand.current = -1; };
    const onWheel = (e: WheelEvent) => {
      const i = hit(e.clientX, e.clientY);
      if (i < 0 || e.ctrlKey) return;
      // Where the page scrolls, the wheel only turns Q on the band already
      // chosen: a scroll that happens to pass over a handle keeps scrolling.
      if (pageScrollsUnder(canvas) && i !== selectedRef.current) return;
      const band = useStore.getState().advEq[i];
      if (band.type !== 'peak') return;
      // Shift turns a vertical wheel into a horizontal one: take whichever moved.
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (d === 0) return;
      e.preventDefault();
      const k = e.shiftKey ? 1.05 : 1.15;
      const q = +Math.max(0.3, Math.min(8, band.q * (d < 0 ? k : 1 / k))).toFixed(2);
      useStore.getState().setAdvBand(i, { q });
    };
    const onDbl = (e: MouseEvent) => {
      const i = hit(e.clientX, e.clientY);
      if (i < 0) return;
      const band = useStore.getState().advEq[i];
      // A cut has no gain to zero: double-click takes it out instead.
      useStore.getState().setAdvBand(i, isCut(band) ? { on: !band.on } : { gainDb: 0 });
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('lostpointercapture', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDbl);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDbl);
    };
  }, []);

  const band = advEq[selected] ?? advEq[0];
  const cut = isCut(band);
  const setType = (type: EqBandType) => {
    // Becoming a cut switches the band on (a cut with the band off is nothing).
    setAdvBand(selected, type === 'highpass' || type === 'lowpass' ? { type, on: true } : { type });
  };

  return (
    <div className={`adveq ${open ? 'open' : ''}`}>
      <div className="adveq-canvas" ref={wrapRef}
        title={open ? undefined : 'What the console does to the tone, over the live spectrum · click to shape it with the EQ'}>
        <canvas ref={canvasRef} style={{ touchAction: 'none' }} aria-hidden="true" />
        <span className="spec platelabel">{open ? <>EQ<span className="hide-narrow"> · DRAG A BAND · WHEEL = Q · DOUBLE-CLICK = ZERO</span></> : 'CURVE'}</span>
      </div>
      {open && <>
      <div className="eqbands" role="tablist" aria-label="EQ bands" onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const next = (selected + step + advEq.length) % advEq.length;
        setSelected(next);
        (e.currentTarget.children[next] as HTMLElement).focus();
      }}>
        {advEq.map((b, i) => (
          <button key={i} role="tab" aria-selected={i === selected} tabIndex={i === selected ? 0 : -1}
            className={`eqband ${i === selected ? 'on' : ''} ${eqBandActive(b) ? 'live' : ''}`}
            title={`Band ${i + 1} · click to edit it below`}
            onClick={() => setSelected(i)}>
            <span className="n">{i + 1}</span>
            <span className="v">
              {fmtHz(b.freq)}
              {isCut(b) ? ` ${b.type === 'highpass' ? 'HP' : 'LP'}` : ` ${b.gainDb >= 0 ? '+' : ''}${b.gainDb.toFixed(1)}`}
              {(b.ch ?? 'stereo') !== 'stereo' ? ` ${b.ch === 'mid' ? 'M' : 'S'}` : ''}
            </span>
          </button>
        ))}
      </div>
      <div className="eqinspect" role="group" aria-label={`Band ${selected + 1}`}>
        <button className={`btn btn-sm btn-toggle ${band.on ? 'on' : ''}`} aria-pressed={band.on}
          title={band.on ? 'This band is in · click to take it out' : 'This band is out · click to bring it in'}
          onClick={() => setAdvBand(selected, { on: !band.on })}>
          <span className={`lamp ${band.on ? 'signal' : ''}`} />
          {band.on ? 'IN' : 'OUT'}
        </button>
        <div className="seg" role="group" aria-label="Band shape">
          {TYPES.map((t) => (
            <button key={t.id} className={band.type === t.id ? 'on' : ''} aria-pressed={band.type === t.id}
              title={t.title} onClick={() => setType(t.id)}>{t.label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Acts on">
          {CHANNELS.map((c) => (
            <button key={c.id} className={(band.ch ?? 'stereo') === c.id ? 'on' : ''} aria-pressed={(band.ch ?? 'stereo') === c.id}
              title={c.title} onClick={() => setAdvBand(selected, { ch: c.id })}>{c.label}</button>
          ))}
        </div>
        <NumField label="FREQ" unit="HZ" parse={parseFreq} value={`${Math.round(band.freq)}`}
          onCommit={(v) => setAdvBand(selected, { freq: Math.round(Math.max(20, Math.min(20000, v))) })} />
        {!cut && (
          <NumField label="GAIN" unit="DB" width={54} value={band.gainDb.toFixed(1)}
            onCommit={(v) => setAdvBand(selected, { gainDb: +Math.max(-DB_RANGE, Math.min(DB_RANGE, v)).toFixed(1) })} />
        )}
        {band.type === 'peak' && (
          <NumField label="Q" unit="" width={48} value={band.q.toFixed(2)}
            onCommit={(v) => setAdvBand(selected, { q: +Math.max(0.3, Math.min(8, v)).toFixed(2) })} />
        )}
        <span className="eqtail">
          <button className="btn btn-sm btn-ghost" title="Every band back to flat" onClick={resetAdvEq}>RESET</button>
        </span>
      </div>
      </>}
    </div>
  );
}
