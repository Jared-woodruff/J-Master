// The meters: a column of its own at the right, for whoever wants the
// numbers. Loudness first and largest (short-term as the figure, momentary
// as the bar, integrated beside them), true peak per side with a latched
// maximum and an over count, what each stage turns down, stereo correlation
// across the band and below 150 Hz, and an analyser well with three views:
// spectrum, vectorscope, loudness against song position.
//
// Meter frames arrive about 47 times a second. None of them goes through
// React: the bars and figures are written straight to the DOM by `paint`,
// and the canvases read the engine and the store inside their own draw
// loops. React renders the column itself and what changes rarely (the view,
// the target).
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { engine, type MeterFrame } from '../audio/engine';
import { OVER_MARGIN_DB, levelText } from '../lib/meter-math';
import { Tick } from './Choice';
import { Icon } from './Icon';
import { book } from './meters/book';
import { Spectrum } from './meters/Spectrum';
import { Scope } from './meters/Scope';
import { LoudnessHistory } from './meters/LoudnessHistory';

// ── scales ────────────────────────────────────────────────────────────
const LUFS_MIN = -36;
const TP_MIN = -30;
const TP_MAX = 3;
const GR_MAX = 12;

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const lufs01 = (v: number): number => clamp01((v - LUFS_MIN) / -LUFS_MIN);
const tp01 = (v: number): number => clamp01((v - TP_MIN) / (TP_MAX - TP_MIN));
/** Square-root scale: the first decibel of reduction is the one worth seeing. */
const gr01 = (v: number): number => Math.sqrt(clamp01(v / GR_MAX));
/** Where 3 dB and 6 dB sit on that scale, for the notches. */
const GR_NOTCHES = [gr01(3) * 100, gr01(6) * 100];

const grText = (v: number): string => (v < 0.05 ? '0' : `−${v.toFixed(1)}`);
const ratioText = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : '–');
/** A level as a figure, with a minus that is one; a dash while there is nothing to say. */
const figure = (v: number, floor?: number): string => {
  const text = levelText(v, floor);
  return /\d/.test(text) ? text.replace('-', '−') : '–';
};

const VIEWS = [
  { id: 'spectrum', label: 'Spectrum', title: 'How loud each note is: the master as bars, the song as it came as a line' },
  { id: 'scope', label: 'Stereo', title: 'How wide it is. A line straight up is mono, wide sound spreads out, and a line lying down fades away in mono' },
  { id: 'loudness', label: 'Loudness', title: 'How loud what you played was, along the song' },
] as const;

// ── the glass: what paint writes to ───────────────────────────────────
/**
 * The column's live elements by name, and the last thing written to each, so
 * a frame that changes nothing costs nothing.
 */
class Glass {
  private readonly els = new Map<string, HTMLElement>();
  private readonly last = new Map<string, string>();
  private readonly binders = new Map<string, (el: HTMLElement | null) => void>();

  /** A ref callback for `key`: the same function every render, so React only calls it on mount and unmount. */
  bind(key: string): (el: HTMLElement | null) => void {
    let fn = this.binders.get(key);
    if (!fn) {
      fn = (el) => {
        if (el) this.els.set(key, el); else this.els.delete(key);
        // A new element has none of what was written to the last one.
        for (const id of [...this.last.keys()]) if (id.startsWith(`${key}\n`)) this.last.delete(id);
      };
      this.binders.set(key, fn);
    }
    return fn;
  }

  private put(key: string, slot: string, value: string, write: (el: HTMLElement, v: string) => void): void {
    const el = this.els.get(key);
    if (!el) return;
    const id = `${key}\n${slot}`;
    if (this.last.get(id) === value) return;
    this.last.set(id, value);
    write(el, value);
  }

  /** A fill, 0 to 1 of its track (negative runs the other way from its origin). */
  scale(key: string, v: number): void {
    this.put(key, 't', `scaleX(${v.toFixed(4)})`, (el, s) => { el.style.transform = s; });
  }

  /** A tick, 0 to 1 along its track. */
  shift(key: string, v: number): void {
    this.put(key, 't', `translateX(${(v * 100).toFixed(2)}%)`, (el, s) => { el.style.transform = s; });
  }

  text(key: string, s: string): void {
    this.put(key, 'x', s, (el, v) => { el.textContent = v; });
  }

  state(key: string, s: string): void {
    this.put(key, 's', s, (el, v) => { el.dataset.state = v; });
  }
}

/** Which source the book was last set up for (the panel can remount on the same one). */
let bookSource: unknown;

/**
 * One meter frame onto the glass. Bars and ticks move every frame; the
 * figures change a dozen times a second, which is as fast as they can be read.
 */
function paint(g: Glass, m: MeterFrame | null, figures: boolean): void {
  const ceilingDb = useStore.getState().ceilingDb;
  const live = !!m && !m.idle;

  g.scale('m', m ? lufs01(m.momentary) : 0);
  const tick = (key: string, v: number) => {
    g.shift(key, lufs01(v));
    g.state(key, v > LUFS_MIN ? 'on' : 'off');
  };
  tick('s', m ? m.shortTerm : -200);
  tick('i', m ? m.integrated : -200);

  const peak = (key: string, now: number, held: number) => {
    g.scale(key, tp01(now));
    g.shift(`${key}-hold`, tp01(held));
    g.state(`${key}-hold`, held <= TP_MIN ? 'off' : held > ceilingDb + OVER_MARGIN_DB ? 'over' : 'on');
  };
  peak('tpl', m ? m.peakLDb : -200, book.holdL.value);
  peak('tpr', m ? m.peakRDb : -200, book.holdR.value);

  const reduction = (key: string, now: number, held: number) => {
    g.scale(key, gr01(now));
    g.shift(`${key}-hold`, gr01(held));
    g.state(`${key}-hold`, held < 0.05 ? 'off' : 'on');
  };
  reduction('grs', m ? m.deharshGrDb : 0, book.holdSmooth.value);
  reduction('grc', m ? m.compGrDb : 0, book.holdComp.value);
  reduction('grk', m ? m.clipGrDb : 0, book.holdClip.value);
  reduction('grl', m ? m.limiterGrDb : 0, book.holdLimit.value);

  const corr = m ? Math.max(-1, Math.min(1, m.correlation)) : 0;
  const corrLow = m ? Math.max(-1, Math.min(1, m.correlationLow)) : 0;
  g.scale('corr', corr);
  g.state('corr', corr < 0 ? 'neg' : 'pos');
  g.scale('corrlow', corrLow);
  g.state('corrlow', corrLow < 0 ? 'neg' : 'pos');

  if (!figures) return;
  g.text('m-val', m ? figure(m.momentary) : '–');
  // Before anything has played, the big figure is where the export lands,
  // and until that is known, where the source stands (in grey, as it is
  // everywhere).
  const heard = !!m && m.shortTerm > -69;
  const { masterEstimate: est, source } = useStore.getState();
  const lands = !heard && !!est?.measured;
  const from = !heard && !lands && source && Number.isFinite(source.lufs) && source.lufs > -69 ? source.lufs : null;
  g.text('s-val', heard ? figure(m!.shortTerm) : lands ? figure(est!.lufs) : from !== null ? figure(from) : '–');
  g.text('s-name', lands ? 'The master will be' : from !== null ? 'The song as it came' : 'Right now');
  g.state('hero', heard ? 'heard' : lands ? 'lands' : from !== null ? 'source' : 'rest');
  g.text('i-val', m ? figure(m.integrated) : '–');
  g.text('psr-val', ratioText(book.psr));
  g.text('plr-val', ratioText(book.plr));
  g.text('lra-val', ratioText(book.lra));

  const overs = book.overs.count;
  g.text('tp-max', figure(book.tpMax, -99));
  g.text('tp-overs', overs > 0 ? `${overs} over the limit` : '');
  g.state('tp-latch', overs > 0 ? 'over' : live ? 'run' : 'rest');

  g.text('grs-val', grText(book.holdSmooth.value));
  g.text('grc-val', grText(book.holdComp.value));
  g.text('grk-val', grText(book.holdClip.value));
  g.text('grl-val', grText(book.holdLimit.value));

  g.text('corr-val', m ? corr.toFixed(2).replace('-', '−') : '–');
  g.text('corrlow-val', m ? corrLow.toFixed(2).replace('-', '−') : '–');
  g.state('corr-note', book.lowPhaseWarn ? 'warn' : 'rest');
  g.text('corr-note', book.lowPhaseWarn ? 'The bass fades away in mono.' : '');
}

// ── rows ──────────────────────────────────────────────────────────────
function Row({ g, k, label, title, mark, hold, neutral, notches }: {
  g: Glass; k: string; label: string; title: string;
  /** A fixed mark on the track (the target, the ceiling), percent. */
  mark?: number;
  hold?: boolean;
  neutral?: boolean;
  notches?: number[];
}) {
  return (
    <div className="mx-row" title={title}>
      <span className="mx-label">{label}</span>
      <div className="mx-track">
        <div className={`mx-fill${neutral ? ' neutral' : ''}`} ref={g.bind(k)} />
        {notches?.map((n) => <i key={n} className="mx-notch" style={{ left: `${n}%` }} />)}
        {mark !== undefined && <i className="mx-mark" style={{ left: `${mark}%` }} />}
        {hold && <div className="mx-hold" data-state="off" ref={g.bind(`${k}-hold`)} />}
      </div>
      <span className="mx-val" ref={g.bind(`${k}-val`)} />
    </div>
  );
}

function CorrRow({ g, k, label, title }: { g: Glass; k: string; label: string; title: string }) {
  return (
    <div className="mx-row" title={title}>
      <span className="mx-label">{label}</span>
      <div className="mx-track">
        <i className="mx-mark" style={{ left: '50%' }} />
        <div className="mx-fill corr" data-state="pos" ref={g.bind(k)} />
      </div>
      <span className="mx-val" ref={g.bind(`${k}-val`)} />
    </div>
  );
}

function Stat({ g, k, label, title }: { g: Glass; k: string; label: string; title: string }) {
  return <div title={title}><dt>{label}</dt><dd ref={g.bind(`${k}-val`)} /></div>;
}

export function MetersPanel() {
  const source = useStore((s) => s.source);
  const targetLufs = useStore((s) => s.targetLufs);
  const ceilingDb = useStore((s) => s.ceilingDb);
  const clipMode = useStore((s) => s.clipMode);
  const view = useStore((s) => s.meterView);
  const spectrumSlope = useStore((s) => s.spectrumSlope);
  const estimate = useStore((s) => s.masterEstimate);
  const { setMeterView, setSpectrumSlope, setMetersOpen } = useStore.getState();
  const [g] = useState(() => new Glass());

  // A new song: nothing measured on the last one belongs to it.
  useEffect(() => {
    if (bookSource !== source) {
      bookSource = source;
      book.setSource(source?.durationSec ?? 0);
    }
    paint(g, useStore.getState().meters, true);
  }, [source, g]);

  // Every meter frame: into the book, then onto the glass.
  useEffect(() => {
    let n = 0;
    let wasIdle: boolean | null = null;
    let hooked = false;
    const off = engine.onMeters((m) => {
      const st = useStore.getState();
      book.frame(m, {
        nowSec: performance.now() / 1000,
        sampleRate: engine.sampleRate,
        ceilingDb: st.ceilingDb,
        keepStartSec: Math.max(0, st.trimStartSec),
      });
      if (!hooked) {
        // For scripting and the verification harness, beside the store and engine.
        const hook = (window as unknown as { __jmaster?: Record<string, unknown> }).__jmaster;
        if (hook) { hook.meterBook = book; hooked = true; }
      }
      if (document.visibilityState === 'hidden') return;
      const figures = (n++ & 3) === 0 || m.idle !== wasIdle;
      wasIdle = m.idle;
      paint(g, m, figures);
    });
    paint(g, useStore.getState().meters, true);
    return () => { off(); };
  }, [g]);

  // A limit moved while paused: the ticks past it change colour now, not at the next frame.
  useEffect(() => { paint(g, useStore.getState().meters, true); }, [ceilingDb, clipMode, estimate, g]);

  const resetPeaks = () => {
    book.resetPeaks();
    paint(g, useStore.getState().meters, true);
  };
  const down = (what: string) => `How much ${what} turns the sound down right now, in dB. The marks are at 3 and 6 dB`;

  return (
    <aside className="meters" aria-label="Meters">
      <header><h2>Meters</h2>
        <button type="button" className="tool square" aria-label="Close the meters" title="Close the meters" onClick={() => setMetersOpen(false)}><Icon name="close" size={16} /></button>
      </header>

      <section className="mx-hero" aria-label="Loudness in LUFS" data-state="rest" ref={g.bind('hero')}>
        <div className="mx-name" ref={g.bind('s-name')} />
        <div className="mx-big">
          <span className="mx-bigval" ref={g.bind('s-val')} title="The loudness of the last 3 seconds · short-term" />
          <span className="mx-unit">LUFS</span>
        </div>
        <div className="mx-fat" title={`The line is where the master should land: ${figure(targetLufs)} LUFS`}>
          <div className="mx-track">
            <div className="mx-fill" ref={g.bind('m')} />
            <div className="mx-hold i" data-state="off" ref={g.bind('i')} />
            <div className="mx-hold s" data-state="off" ref={g.bind('s')} />
            <i className="mx-target" style={{ left: `${lufs01(targetLufs) * 100}%` }} />
          </div>
          <div className="mx-ruler" aria-hidden="true">
            {[-30, -24, -18, -12, -6].map((v) => <span key={v} style={{ left: `${lufs01(v) * 100}%` }}>−{Math.abs(v)}</span>)}
          </div>
        </div>
        <dl className="mx-more">
          <div title="The loudness of this very moment, as the bar shows it · momentary, 400 ms"><dt>This moment</dt><dd ref={g.bind('m-val')} /></div>
          <div title="The loudness of all you have played so far, the thin line on the bar · integrated"><dt>So far</dt><dd ref={g.bind('i-val')} /></div>
        </dl>
      </section>

      <section aria-label="Peaks in dBTP">
        <div className="mx-head"><h3>Peaks</h3>
          <button type="button" className="mx-latch" data-state="rest" ref={g.bind('tp-latch')} onClick={resetPeaks}
            title={`The highest peak since you pressed play. The limit is ${figure(ceilingDb)} dBTP · click to start again`}>
            <span className="mx-overs" ref={g.bind('tp-overs')} /> highest <b ref={g.bind('tp-max')} />
          </button>
        </div>
        <div className="mx-row dual" title="Left above, right below. The line is the peak limit">
          <span className="mx-label">Left, right</span>
          <div className="mx-track">
            <div className="mx-fill top" ref={g.bind('tpl')} />
            <div className="mx-fill bottom" ref={g.bind('tpr')} />
            <i className="mx-mark" style={{ left: `${tp01(ceilingDb) * 100}%` }} />
            <div className="mx-hold top" data-state="off" ref={g.bind('tpl-hold')} />
            <div className="mx-hold bottom" data-state="off" ref={g.bind('tpr-hold')} />
          </div>
        </div>
      </section>

      <section aria-label="Turned down, in dB">
        <h3>Turned down by</h3>
        <Row g={g} k="grs" label="Smooth" hold neutral notches={GR_NOTCHES} title={down('Smooth')} />
        <Row g={g} k="grc" label="Density" hold neutral notches={GR_NOTCHES} title={down('Density')} />
        {clipMode !== 'off' && <Row g={g} k="grk" label="Clipping" hold neutral notches={GR_NOTCHES} title={down('clipping')} />}
        <Row g={g} k="grl" label="Limiter" hold neutral notches={GR_NOTCHES} title={down('the limiter')} />
      </section>

      <section aria-label="Stereo">
        <h3>Left and right together</h3>
        <CorrRow g={g} k="corr" label="All of it" title="1 is mono, 0 is wide. Below 0 the two sides work against each other · correlation" />
        <CorrRow g={g} k="corrlow" label="The bass" title="Below 0 the bass fades away in mono · correlation under 150 Hz" />
        {/* Only there when it has something to say (in words, not just a colour). */}
        <div className="note warn" data-state="rest" ref={g.bind('corr-note')} />
      </section>

      <section aria-label="How it moves">
        <h3>How it moves</h3>
        <dl className="mx-stats">
          <Stat g={g} k="psr" label="Peaks over loudness, now" title="How far the peaks stand out in the last 3 seconds, in dB. Lower is denser · PSR" />
          <Stat g={g} k="plr" label="Peaks over loudness, so far" title="How far the highest peak stands out of the whole, in dB · PLR" />
          <Stat g={g} k="lra" label="From quiet to loud" title="How far the quiet and the loud parts you played are apart, in LU · LRA" />
        </dl>
      </section>

      <section className="mx-view" aria-label="Picture">
        <div className="tabs" role="tablist" aria-label="Picture"
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (by === 0) return;
            // The arrows belong to the tabs here, not to the song.
            e.preventDefault();
            e.stopPropagation();
            const to = (VIEWS.findIndex((v) => v.id === view) + by + VIEWS.length) % VIEWS.length;
            setMeterView(VIEWS[to].id);
            (e.currentTarget.children[to] as HTMLElement | undefined)?.focus();
          }}>
          {VIEWS.map((v) => (
            <button key={v.id} type="button" role="tab" id={`mx-tab-${v.id}`} className="tab" title={v.title}
              aria-selected={view === v.id} aria-controls={view === v.id ? `mx-panel-${v.id}` : undefined} tabIndex={view === v.id ? 0 : -1}
              onClick={() => setMeterView(v.id)}>{v.label}</button>
          ))}
        </div>
        {view === 'spectrum' ? <Spectrum labelledBy="mx-tab-spectrum" />
          : view === 'scope' ? <Scope labelledBy="mx-tab-scope" />
          : <LoudnessHistory labelledBy="mx-tab-loudness" />}
        {view === 'spectrum' && <Tick label="Tilted" on={spectrumSlope} onChange={setSpectrumSlope}
          title="Draws the highs higher, the way the ear hears them, so a balanced song looks level · 4.5 dB an octave" />}
      </section>
    </aside>
  );
}
