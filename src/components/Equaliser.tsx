// Sound, Equaliser: the balance of the whole song as one curve, over what
// is playing, with six squares to pull it up or down by. Over it stand the
// words for what can bother an ear, each above the range it is heard in:
// press one and the curve answers. The curve is worked out by the filters
// of the chain itself: it is what the master gets. Whoever wants to set a
// square in figures unfolds them.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { eqBandActive, type AdvEqBand, type EqBandType, type EqChannel } from '../audio/dsp/params';
import { EQ_WORDS, pressWord, wordAt } from '../lib/eq-words';
import { logFreqs, toneCurves, type ToneCurves } from '../lib/tone-curve';
import { palette } from '../lib/palette';
import { pageScrollsUnder } from '../lib/scroll';
import { parseEntry, parseFreq } from '../lib/entry';
import { Seg, Tick } from './Choice';

const FS = 48000;
const F_LO = 20;
const F_HI = 20000;
const DB_RANGE = 12;
const FONT = `12px 'IBM Plex Mono', monospace`;
const FONT_WORD = `600 12px Archivo, sans-serif`;
const FONT_SAID = `500 13px Archivo, sans-serif`;

/** What each stretch of the scale is, to someone who doesn't think in Hz. */
const RANGES: readonly [number, number, string][] = [
  [20, 120, 'Bass'], [120, 500, 'Warmth'], [500, 2000, 'Middle'], [2000, 7000, 'Clarity'], [7000, 20000, 'Air'],
];

const freqToX = (f: number, w: number): number => (Math.log(f / F_LO) / Math.log(F_HI / F_LO)) * w;
const xToFreq = (x: number, w: number): number => F_LO * Math.pow(F_HI / F_LO, Math.max(0, Math.min(1, x / w)));
const holdGain = (g: number): number => Math.max(-DB_RANGE, Math.min(DB_RANGE, g));
/** A press that moves less than this is a click. */
const DRAG_PX = 3;
const holdFreq = (f: number): number => Math.round(Math.max(F_LO, Math.min(F_HI, f)));
const holdQ = (q: number): number => +Math.max(0.3, Math.min(8, q)).toFixed(2);
const gainToY = (g: number, h: number): number => h / 2 - (holdGain(g) / DB_RANGE) * (h / 2);
const yToGain = (y: number, h: number): number => holdGain(((h / 2 - y) / (h / 2)) * DB_RANGE);

const isCut = (b: AdvEqBand) => b.type === 'highpass' || b.type === 'lowpass';
/** Where a square stands, in figures. */
const said = (b: AdvEqBand) => (isCut(b) ? `${b.type === 'highpass' ? 'Cut below' : 'Cut above'} ${hz(b.freq)}` : `${hz(b.freq)}, ${db(b.gainDb)} dB`);
const hz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`);
const db = (g: number) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${Math.abs(g).toFixed(1)}`;

const SHAPES: { id: EqBandType; label: string; title: string }[] = [
  { id: 'highpass', label: 'Cut lows', title: 'Takes away everything below' },
  { id: 'lowshelf', label: 'Low shelf', title: 'Raises or lowers everything below' },
  { id: 'peak', label: 'Bell', title: 'Raises or lowers the range around one point' },
  { id: 'highshelf', label: 'High shelf', title: 'Raises or lowers everything above' },
  { id: 'lowpass', label: 'Cut highs', title: 'Takes away everything above' },
];
const CHANNELS: { id: EqChannel; label: string; title: string }[] = [
  { id: 'stereo', label: 'Everything', title: 'The whole stereo picture' },
  { id: 'mid', label: 'Centre', title: 'Only what stands in the middle: voice, kick, bass' },
  { id: 'side', label: 'Sides', title: 'Only what differs from left to right: width, room' },
];

/** Unfolded, the figures stay unfolded until the app closes. */
let figures = false;

export function Equaliser() {
  const advEq = useStore((s) => s.advEq);
  const setAdvBand = useStore((s) => s.setAdvBand);
  const resetAdvEq = useStore((s) => s.resetAdvEq);
  const used = advEq.some((b) => eqBandActive(b));
  const [selected, setSelected] = useState(0);

  const band = advEq[selected] ?? advEq[0];
  const patch = (p: Partial<AdvEqBand>) => setAdvBand(selected, p);
  // Becoming a cut switches the band on: a cut that is off is nothing.
  const setType = (type: EqBandType) => patch(type === 'highpass' || type === 'lowpass' ? { type, on: true } : { type });

  return (
    <div className="eq">
      <header className="eqask">
        <h3 id="eqask">Does it sound like one of these?</h3>
        <p className="note">Press the word to correct it, once more to take that back.</p>
        <button type="button" className="btn btn-sm btn-ghost" disabled={!used} onClick={resetAdvEq} title="Every point back to where it does nothing">Reset the equaliser</button>
      </header>
      <div className="eqwords" role="group" aria-labelledby="eqask">
        {RANGES.map(([, , name], r) => (
          <div key={name}>
            {EQ_WORDS.filter((w) => w.range === r).map((w) => {
              const on = wordAt(advEq, w) >= 0;
              return (
                <button key={w.word} type="button" className={`btn btn-sm ${on ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={on} title={w.title}
                  onClick={() => {
                    const { i, band: next } = pressWord(advEq, w);
                    setAdvBand(i, next);
                    setSelected(i);
                  }}>{w.word}</button>
              );
            })}
          </div>
        ))}
      </div>
      <Curve selected={selected} onSelect={setSelected} />
      <details className="more" open={figures} onToggle={(e) => { figures = e.currentTarget.open; }}>
        <summary>Set a square in figures</summary>
        <div className="eqinspect" role="group" aria-label={`Square ${selected + 1}`}>
          <Seg label="Square" value={selected} onPick={setSelected} options={advEq.map((b, i) => ({ id: i, label: i + 1, title: said(b), aria: `Square ${i + 1}, ${said(b)}` }))} />
          <Tick label="On" on={band.on} onChange={(on) => patch({ on })} />
          <Seg label="Shape" value={band.type} options={SHAPES} onPick={setType} />
          <NumField label="Frequency" unit="Hz" parse={parseFreq} value={`${Math.round(band.freq)}`}
            onCommit={(v) => patch({ freq: holdFreq(v) })} onStep={(d, fine) => patch({ freq: holdFreq(band.freq * Math.pow(fine ? 1.01 : 1.06, d)) })} />
          {!isCut(band) && (
            <NumField label="Gain" unit="dB" value={band.gainDb.toFixed(1)}
              onCommit={(v) => patch({ gainDb: +holdGain(v).toFixed(1) })} onStep={(d, fine) => patch({ gainDb: +holdGain(band.gainDb + d * (fine ? 0.1 : 0.5)).toFixed(1) })} />
          )}
          {band.type === 'peak' && (
            <NumField label="Q" title="How narrow it is: 0.5 is wide, 5 is one note" value={band.q.toFixed(2)}
              onCommit={(v) => patch({ q: holdQ(v) })} onStep={(d, fine) => patch({ q: holdQ(band.q * Math.pow(fine ? 1.05 : 1.15, d)) })} />
          )}
          <Seg label="Acts on" value={band.ch ?? 'stereo'} options={CHANNELS} onPick={(ch) => patch({ ch })} />
        </div>
      </details>
    </div>
  );
}

/** A number that is taken on Enter or on leaving the field, and dropped on Esc. The arrows step it. */
function NumField({ label, value, unit = '', title, onCommit, onStep, parse = parseEntry }: {
  label: string; value: string; unit?: string; title?: string; onCommit: (v: number) => void;
  onStep: (dir: 1 | -1, fine: boolean) => void; parse?: (text: string) => number;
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
    <label className="eqfield" title={title}>
      <span>{label}</span>
      <input type="text" inputMode="decimal" spellCheck={false} className="num" value={text ?? value} aria-label={unit ? `${label}, ${unit}` : label}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') { cancelled.current = true; e.stopPropagation(); e.currentTarget.blur(); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setText(null);
            onStep(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
          }
        }} />
      {unit && <span>{unit}</span>}
    </label>
  );
}

function Curve({ selected, onSelect }: { selected: number; onSelect: (i: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragBand = useRef<number>(-1);
  /** The square under the pointer or in the hand: its figures stand beside it. */
  const hot = useRef<number>(-1);
  const selectedRef = useRef(0);
  selectedRef.current = selected;
  const used = useStore((s) => s.advEq.some((b) => eqBandActive(b)));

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
    // style is seen to bend it. `shown` is what is on the glass.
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

    /** The song that has played since it was loaded (its spectrum is on the plate). */
    let heard: unknown = null;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      // Dragged to a display with another scale: the backing store follows.
      if ((window.devicePixelRatio || 1) !== dpr) resize();
      if (w === 0) return;
      const st = useStore.getState();
      const bands = st.advEq;
      const pal = palette();
      const key = [bands, st.macros.tone, st.macros.shape, st.macros.air, st.matchEqGains];
      if (!want || key.some((v, i) => v !== wantKey[i])) {
        wantKey = key;
        want = toneCurves({ ...st.macros, advEq: bands, matchEqGains: st.matchEqGains }, freqs, FS);
        settled = false;
      }
      if (st.playing && heard !== st.source) heard = st.source;
      const idle = !st.audition.active && heard !== st.source;
      // While it plays, the live spectrum behind the curve moves every frame.
      const sig = [bands, idle, st.source, st.playing || st.audition.active || !settled ? performance.now() : 0, w, h, dpr, pal,
        selectedRef.current, hot.current, st.bypass, want];
      if (sig.length === prevSig.length && sig.every((v, i) => v === prevSig[i])) return;
      prevSig = sig;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = pal.well;
      ctx.fillRect(0, 0, w, h);

      // Where one range gives way to the next, and the dB rules.
      ctx.fillStyle = pal.hair;
      for (const [from] of RANGES) if (from > F_LO) ctx.fillRect(Math.round(freqToX(from, w)), 0, 1, h);
      for (const g of [-6, 0, 6]) {
        ctx.globalAlpha = g === 0 ? 1 : 0.6;
        ctx.fillRect(0, Math.round(gainToY(g, h)), w, 1);
      }
      ctx.globalAlpha = 1;

      // Behind the curve, what is playing; before anything has, the song's
      // average, in grey.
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
      // (centre and sides apart once a band treats them apart). Before passes it by.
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
      // The equaliser by itself, where the style bends the curve as well: the line the squares sit on.
      const others = st.macros.tone !== 0 || st.macros.shape !== 0 || st.macros.air !== 0 || st.matchEqGains.some((g) => g !== 0);
      if (others) curve(want.eqMid, pal.text, 1, []);
      ctx.globalAlpha = 1;

      // the squares
      ctx.font = `600 13px 'IBM Plex Mono', monospace`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      bands.forEach((b, i) => {
        const x = freqToX(b.freq, w);
        const y = gainToY(isCut(b) ? 0 : b.gainDb, h);
        if (i === selectedRef.current) {
          ctx.strokeStyle = pal.text;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x - 13.25, y - 13.25, 26.5, 26.5);
        }
        ctx.fillStyle = eqBandActive(b) ? pal.signal : pal.src;
        if (!b.on) ctx.globalAlpha = 0.45;
        ctx.fillRect(x - 10, y - 10, 20, 20);
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.well;
        ctx.fillText(`${i + 1}`, x, y + 1);
      });

      // What each range is along the top, and where it lies along the foot.
      ctx.fillStyle = pal.spec;
      ctx.font = FONT_WORD;
      ctx.textBaseline = 'top';
      for (const [from, to, name] of RANGES) ctx.fillText(name, (freqToX(from, w) + freqToX(to, w)) / 2, 8);
      ctx.textAlign = 'left';
      ctx.font = FONT;
      ctx.textBaseline = 'bottom';
      for (const f of [50, 200, 1000, 5000, 10000]) ctx.fillText(hz(f), freqToX(f, w) + 5, h - 5);
      const at = bands[hot.current];
      if (at) {
        ctx.font = FONT_SAID;
        const text = said(at), tw = ctx.measureText(text).width;
        const x = freqToX(at.freq, w), y = gainToY(isCut(at) ? 0 : at.gainDb, h);
        const tx = x + 20 + tw + 8 > w ? x - 20 - tw : x + 20, ty = Math.max(20, Math.min(h - 8, y + 8));
        ctx.fillStyle = pal.well;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(tx - 7, ty - 18, tw + 14, 23);
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.text;
        ctx.fillText(text, tx, ty);
        ctx.font = FONT;
        ctx.fillStyle = pal.spec;
      }
      ctx.fillText('+6 dB', 6, gainToY(6, h) - 2);
      ctx.fillText('−6 dB', 6, gainToY(-6, h) - 2);

      // The key: only for lines that need telling apart. On the line above the frequencies.
      const keys: [string, string][] = want.split ? [['Sides', pal.src], ['Centre', pal.signal]] : [];
      if (others) keys.push(['Equaliser alone', pal.text]);
      if (!want.split && others) keys.push(['With the style', pal.signal]);
      ctx.font = FONT_WORD;
      ctx.textAlign = 'right';
      let kx = w - 8;
      for (const [text, ink] of keys) {
        ctx.fillStyle = ink;
        ctx.fillText(text, kx, h - 24);
        kx -= ctx.measureText(text).width + 16;
      }
      ctx.textAlign = 'left';
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  const select = useRef(onSelect);
  select.current = onSelect;
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const hit = (cx: number, cy: number): number => {
      const r = wrap.getBoundingClientRect();
      let best = -1, bestD = 20;
      useStore.getState().advEq.forEach((b, i) => {
        const d = Math.hypot(cx - r.left - freqToX(b.freq, r.width), cy - r.top - gainToY(isCut(b) ? 0 : b.gainDb, r.height));
        if (d < bestD) { bestD = d; best = i; }
      });
      return best;
    };

    /** Where the square in hand was taken hold of: it stays that far beside the pointer. */
    let grip = { x: 0, y: 0, dx: 0, dy: 0, moved: false };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const i = hit(e.clientX, e.clientY);
      if (i < 0) return;
      const r = wrap.getBoundingClientRect(), b = useStore.getState().advEq[i];
      grip = {
        x: e.clientX, y: e.clientY, moved: false,
        dx: e.clientX - r.left - freqToX(b.freq, r.width), dy: e.clientY - r.top - gainToY(isCut(b) ? 0 : b.gainDb, r.height),
      };
      dragBand.current = hot.current = i;
      select.current(i);
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      // The button came up somewhere this never heard about.
      if (dragBand.current >= 0 && e.buttons === 0) dragBand.current = -1;
      if (dragBand.current < 0) {
        hot.current = hit(e.clientX, e.clientY);
        canvas.style.cursor = hot.current >= 0 ? 'grab' : 'default';
        return;
      }
      // Until it has gone a little way, this is a click: it chooses the square and nothing more.
      if (!grip.moved && Math.hypot(e.clientX - grip.x, e.clientY - grip.y) < DRAG_PX) return;
      grip.moved = true;
      const r = wrap.getBoundingClientRect(), i = dragBand.current;
      const freq = holdFreq(xToFreq(e.clientX - r.left - grip.dx, r.width));
      // A cut has no gain to drag: it only moves along.
      useStore.getState().setAdvBand(i, isCut(useStore.getState().advEq[i])
        ? { freq } : { freq, gainDb: +yToGain(e.clientY - r.top - grip.dy, r.height).toFixed(1), on: true });
    };
    const onUp = () => { dragBand.current = -1; };
    const onLeave = () => { if (dragBand.current < 0) hot.current = -1; };
    const onWheel = (e: WheelEvent) => {
      const i = hit(e.clientX, e.clientY);
      if (i < 0 || e.ctrlKey) return;
      // Where the page scrolls, the wheel only turns the Q of the square already
      // chosen: a scroll that happens to pass over one keeps scrolling.
      if (pageScrollsUnder(canvas) && i !== selectedRef.current) return;
      const band = useStore.getState().advEq[i];
      if (band.type !== 'peak') return;
      // Shift turns a vertical wheel into a horizontal one: take whichever moved.
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (d === 0) return;
      e.preventDefault();
      const k = e.shiftKey ? 1.05 : 1.15;
      useStore.getState().setAdvBand(i, { q: holdQ(band.q * (d < 0 ? k : 1 / k)) });
    };
    const onDbl = (e: MouseEvent) => {
      const i = hit(e.clientX, e.clientY);
      if (i < 0) return;
      const band = useStore.getState().advEq[i];
      // A cut has no gain to zero: a double-click takes it out instead.
      useStore.getState().setAdvBand(i, isCut(band) ? { on: !band.on } : { gainDb: 0 });
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('lostpointercapture', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDbl);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDbl);
    };
  }, []);

  return (
    <div className="eqcurve" ref={wrapRef} title="Drag a square up for more, down for less, sideways for another range · wheel makes it wider or narrower · double-click sets it back">
      <canvas ref={canvasRef} aria-hidden="true" />
      {!used && <p className="eqhint">Drag a square up for more of a range, or down for less</p>}
    </div>
  );
}
