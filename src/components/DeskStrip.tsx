// SIT IN's lanes under the waveform, on the waveform's own time axis: the
// song's stems, REST (what they leave out), and what you sang or played over
// it, a fader each. Grey is the song's; paper white is you.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { keptRange } from '../audio/dsp/params';
import {
  FADER_MAX, FADER_MIN, NUDGE_MAX_MS, REST, ROOM_START, faderDb, faderOf, faderPlace, faderText, nextTakeNumber, songReplaced, versionOf,
  type Fader, type Version,
} from '../lib/desk';
import { laneColumns, lanePeak, laneZoom, lapStart, liveColumns } from '../lib/lane-draw';
import { barLines, type ViewRange } from '../lib/wave-math';
import { palette } from '../lib/palette';
import { pageScrollsUnder } from '../lib/scroll';
import { Scrub } from './Scrub';
import '../styles/desk.css';

const FONT = `10.5px 'IBM Plex Mono', monospace`;
/** The lane of the recording under way. */
const LIVE = 'live';
/** A press that moves less than this is a click. */
const DRAG_PX = 3;
/** Zoomed out, a pixel is too much time to move a take by: this many ms at most. */
const NUDGE_MS_PER_PX = 4;

/** Every canvas of the strip by its lane's id, and what each was last drawn from. */
type Canvases = Map<string, { canvas: HTMLCanvasElement; sig: unknown[] }>;

export function DeskStrip({ view }: { view: RefObject<ViewRange> }) {
  const stems = useStore((s) => s.deskStems);
  const takes = useStore((s) => s.deskTakes);
  const faders = useStore((s) => s.faders);
  const solo = useStore((s) => s.deskSolo);
  const rolling = useStore((s) => s.deskRolling?.kind === 'take');
  const reading = useStore((s) => s.deskReading);
  const source = useStore((s) => s.source);

  const canvases = useRef<Canvases>(new Map());
  const list = useRef<HTMLDivElement>(null);
  const play = useRef<HTMLElement>(null);
  const ahead = useRef<HTMLElement>(null);
  const lapName = useRef<HTMLSpanElement>(null);
  const reg = useCallback((id: string) => (canvas: HTMLCanvasElement | null) => {
    if (canvas) canvases.current.set(id, { canvas, sig: [] }); else canvases.current.delete(id);
  }, []);

  useEffect(() => {
    if (!source) return;
    const dur = source.durationSec, fs = engine.sampleRate;
    const st = () => useStore.getState();
    let raf = 0;
    let lo = new Float32Array(0), hi = new Float32Array(0);
    let lapAt = 0, laps = 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const box = list.current;
      if (!box) return;
      const s = st(), v = view.current, pal = palette();
      const dpr = window.devicePixelRatio || 1;
      const viewLen = v.end - v.start;
      const first = canvases.current.values().next().value?.canvas;
      const w = first?.clientWidth ?? 0;
      if (w === 0) return;
      const xOf = (sec: number) => ((sec - v.start) / viewLen) * w;
      const perPx = (viewLen * fs) / w, cols = Math.ceil(w);
      if (lo.length < cols) { lo = new Float32Array(cols); hi = new Float32Array(cols); }

      // The playhead, and what is still to come behind it: two plain boxes, so a song that plays repaints nothing.
      const x = xOf(s.playheadSec);
      if (play.current) {
        play.current.style.visibility = x >= 0 && x <= w ? 'visible' : 'hidden';
        play.current.style.transform = `translateX(${Math.round(x * dpr) / dpr}px)`;
      }
      if (ahead.current) {
        ahead.current.style.width = `${w}px`;
        ahead.current.style.transform = `scaleX(${Math.max(0, Math.min(1, 1 - x / w))})`;
        ahead.current.style.opacity = s.playing || s.playheadSec > 0.05 ? '0.5' : '0';
      }

      const shown = Object.entries(s.deskWaves).filter(([id]) => canvases.current.has(id));
      const loudest = shown.reduce((m, [, wave]) => Math.max(m, lanePeak(wave)), 0);
      const kept = keptRange({ trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: dur });

      for (const [id, lane] of canvases.current) {
        const { canvas } = lane, h = canvas.clientHeight;
        const wave = s.deskWaves[id], take = s.deskTakes.find((t) => t.id === id);
        const live = id === LIVE ? engine.liveWave : null;
        const at = engine.layer(id)?.at ?? take?.at ?? 0;
        const db = faderOf(s.faders, id).db;
        const heard = live ? engine.heardSec(true) : null;
        const sig = [wave, at, db, loudest, v.start, v.end, w, h, dpr, pal, s.trimStartSec, s.trimEndSec, s.loopStartSec, s.loopEndSec,
          take || live ? s.tempo : null, take?.status, live?.at.length, heard];
        if (sig.length === lane.sig.length && sig.every((q, i) => q === lane.sig[i])) continue;
        lane.sig = sig;

        const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
        const ctx = canvas.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const mid = h / 2, room = h / 2 - 2;
        const paint = (ink: string, alpha: number, gain: number, x0 = 0, x1 = cols) => {
          ctx.fillStyle = ink;
          ctx.globalAlpha = alpha;
          for (let c = Math.max(0, x0); c < Math.min(cols, x1); c++) {
            if (lo[c] === 0 && hi[c] === 0) continue;
            const top = mid - Math.min(1, hi[c] * gain) * room, bottom = mid + Math.min(1, -lo[c] * gain) * room;
            ctx.fillRect(c, top, 1, Math.max(1, bottom - top));
          }
          ctx.globalAlpha = 1;
        };

        // You play on the grid: your lanes show it.
        if ((take || live) && s.tempo && (240 / Math.max(1, s.tempo.bpm) / viewLen) * w > 7) {
          ctx.fillStyle = pal.text;
          ctx.globalAlpha = 0.1;
          for (const sec of barLines(s.tempo, v.start, v.end)) ctx.fillRect(xOf(sec), 0, 1, h);
          ctx.globalAlpha = 1;
        }
        if (live) {
          const lap = lapStart(live.at), n = live.at.length, gain = 1 / 0.7;
          // Every lap of a loop is a take of its own.
          if (lap !== lapAt) {
            laps = lap === 0 ? 0 : laps + 1;
            lapAt = lap;
            if (lapName.current) lapName.current.textContent = `TAKE ${nextTakeNumber(s.deskTakes) + laps}`;
          }
          if (lap > 0) {
            liveColumns(live, 0, lap, v.start * fs, perPx, cols, lo, hi);
            paint(pal.text, 0.25, gain);
          }
          liveColumns(live, lap, n, v.start * fs, perPx, cols, lo, hi);
          // What came in before you did is not the take.
          const inAt = lap > 0 ? 0 : Math.round(xOf(s.deskRolling?.fromSec ?? 0));
          paint(pal.text, 0.3, gain, 0, inAt);
          paint(pal.text, 1, gain, inAt);
          drawHead(ctx, s, heard, xOf, w, h, pal);
        } else if (wave) {
          ctx.fillStyle = take ? pal.text : pal.src;
          ctx.globalAlpha = 0.16;
          ctx.fillRect(Math.max(0, xOf(at / fs)), Math.round(mid), Math.max(0, Math.min(w, xOf((at + wave.mins.length * wave.spb) / fs)) - Math.max(0, xOf(at / fs))), 1);
          laneColumns(wave, v.start * fs - at, perPx, cols, lo, hi);
          paint(take ? pal.text : pal.src, take ? 0.95 : id === REST ? 0.5 : 0.78, laneZoom(lanePeak(wave), loudest) * Math.pow(10, db / 20));
        } else if (take && take.status !== 'missing') {
          // Still being worked in: its place is taken.
          ctx.strokeStyle = pal.text;
          ctx.globalAlpha = 0.5;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(Math.round(xOf(at / fs)) + 0.5, 3.5, Math.max(2, (take.lengthSec / viewLen) * w), h - 7);
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }

        // what the export leaves out, and the loop
        ctx.fillStyle = 'rgba(10,11,13,0.72)';
        if (kept[0] > 0) ctx.fillRect(0, 0, Math.max(0, Math.min(w, xOf(kept[0]))), h);
        if (kept[1] < dur - 1e-9) { const from = Math.max(0, xOf(kept[1])); ctx.fillRect(from, 0, Math.max(0, w - from), h); }
        if (s.loopStartSec !== null && s.loopEndSec !== null) {
          const a = xOf(s.loopStartSec), b = xOf(s.loopEndSec);
          ctx.fillStyle = pal.signal;
          ctx.globalAlpha = 0.06;
          ctx.fillRect(Math.max(0, a), 0, Math.max(0, Math.min(w, b) - Math.max(0, a)), h);
          ctx.globalAlpha = 0.8;
          for (const e of [a, b - 1]) if (e >= 0 && e <= w) ctx.fillRect(e, 0, 1, h);
          ctx.globalAlpha = 1;
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [source, view]);

  // What is being recorded is what you want to see, and then what became of it.
  const were = useRef(takes.length);
  useEffect(() => {
    if (rolling || takes.length > were.current) list.current?.scrollTo({ top: list.current.scrollHeight });
    were.current = takes.length;
  }, [rolling, takes.length]);

  const there = useMemo(() => stems.filter((x) => !x.missing), [stems]);
  const empty = stems.length === 0 && takes.length === 0 && !rolling;
  const heard = (id: string) => (solo.length > 0 ? solo.includes(id) : !faderOf(faders, id).mute);

  return (
    <div className={`desk ${empty ? 'bare' : ''}`} role="group" aria-label="Sit in: stems and takes">
      {empty ? <DeskEmpty /> : (
        <div className="desklist" ref={list}>
          <div className="lanes">
            {stems.map((x) => (
              <Lane key={x.id} id={x.id} name={x.name} kind="stem" fader={faderOf(faders, x.id)} heard={heard(x.id)} solo={solo.includes(x.id)}
                file={x.entry ?? x.path ?? x.file} state={x.missing ? 'missing' : null} canvas={reg} view={view} />
            ))}
            {!songReplaced(stems) && (
              <Lane id={REST} name={stems.length > 0 ? 'REST' : 'THE SONG'} kind="rest" fader={faderOf(faders, REST)} heard={heard(REST)}
                solo={solo.includes(REST)} file={null} state={null} canvas={reg} view={view} />
            )}
            {takes.map((t, i) => (
              <Lane key={t.id} id={t.id} name={t.name} kind="take" first={i === 0} fader={faderOf(faders, t.id)} heard={heard(t.id)} solo={solo.includes(t.id)}
                file={t.path} state={t.status === 'missing' ? 'missing' : t.status === 'sitting' || t.working ? 'working' : null} canvas={reg} view={view} />
            ))}
            {rolling && <LiveLane first={takes.length === 0} canvas={reg} name={`TAKE ${nextTakeNumber(takes)}`} nameRef={lapName} />}
            <i className="laneahead" ref={ahead} aria-hidden="true" />
            <i className="laneplay" ref={play} aria-hidden="true" />
          </div>
        </div>
      )}
      <div className="deskfoot">
        <DeskFoot reading={reading} stems={there.length} missing={stems.length - there.length} takes={takes.length}
          replaced={songReplaced(stems)} solo={solo.length > 0} empty={empty} />
        {there.some((x) => x.kind === 'vocal') && <Versions version={versionOf(there, faders)} />}
      </div>
    </div>
  );
}

/** The end of the recording: the orange head, the count before it, and what is going on. */
function drawHead(
  ctx: CanvasRenderingContext2D, s: ReturnType<typeof useStore.getState>, heard: number | null,
  xOf: (sec: number) => number, w: number, h: number, pal: ReturnType<typeof palette>,
): void {
  const roll = s.deskRolling;
  if (!roll) return;
  ctx.textBaseline = 'middle';
  const from = xOf(roll.fromSec), counting = heard !== null && heard < roll.fromSec;
  if (counting) {
    // Where you come in, and the beats until then.
    ctx.fillStyle = pal.signal;
    ctx.globalAlpha = 0.8;
    if (from >= 0 && from <= w) ctx.fillRect(from, 0, 1, h);
    ctx.globalAlpha = 1;
    ctx.font = FONT;
    ctx.fillStyle = pal.text;
    const text = roll.counts.length > 0 ? 'YOU COME IN HERE' : 'IT ROLLS UP TO HERE';
    const tw = ctx.measureText(text).width;
    ctx.fillText(text, from + 10 + tw > w ? from - tw - 10 : from + 10, h / 2);
    return;
  }
  const x = xOf(heard ?? roll.fromSec);
  if (x < 0 || x > w) return;
  ctx.fillStyle = pal.signal;
  ctx.fillRect(Math.round(x) - 1, 0, 2, h);
  ctx.font = FONT;
  const text = roll.counts.length > 0 ? 'RECORDING ON THE GRID' : 'RECORDING';
  const tw = ctx.measureText(text).width;
  if (x + 12 + tw > w) return;
  ctx.fillStyle = pal.spec;
  ctx.fillText(text, x + 12, h / 2);
}

interface LaneProps {
  id: string;
  name: string;
  kind: 'stem' | 'rest' | 'take';
  /** The first of your own: a line sets them apart from the song's. */
  first?: boolean;
  fader: Fader;
  heard: boolean;
  solo: boolean;
  file: string | null;
  state: 'missing' | 'working' | null;
  canvas: (id: string) => (el: HTMLCanvasElement | null) => void;
  view: RefObject<ViewRange>;
}

const Lane = memo(function Lane({ id, name, kind, first, fader, heard, solo, file, state, canvas, view }: LaneProps) {
  const ref = useMemo(() => canvas(id), [canvas, id]);
  const setFader = useStore((s) => s.setFader);
  const toggleSolo = useStore((s) => s.toggleSolo);
  const removeLane = useStore((s) => s.removeLane);
  const take = kind === 'take', missing = state === 'missing';
  const drag = useRef<{ x: number; from: number; travel: number; moved: boolean } | null>(null);
  const [held, setHeld] = useState(false);
  const end = () => { drag.current = null; setHeld(false); };
  const what = kind === 'rest' ? (name === 'REST' ? 'what the stems leave out' : 'the song') : name;

  return (
    <div className={`lane ${take ? 'own' : ''} ${first ? 'first' : ''} ${heard ? '' : 'unheard'} ${missing ? 'missing' : ''} ${held ? 'held' : ''}`} role="group" aria-label={name}>
      <div className="lanewave"
        title={missing ? `Not found: ${file ?? name} is gone, or holds another sound now · add the file it was, from wherever that is, and it goes back to this lane`
          : take ? `${name} · drag to move it earlier or later (Shift for fine) · click to go there${file ? ` · ${file}` : ''}`
          : `${name} · click to go there${file ? ` · ${file}` : ''}`}
        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, from: fader.nudge ?? 0, travel: 0, moved: false };
        }}
        onPointerMove={(e: ReactPointerEvent<HTMLDivElement>) => {
          const d = drag.current;
          if (!d) return;
          if (e.buttons === 0) { end(); return; }
          if (!d.moved && Math.abs(e.clientX - d.x) < DRAG_PX) return;
          if (!d.moved) { d.moved = true; setHeld(take && !missing); }
          if (!take || missing) return;
          const v = view.current, w = e.currentTarget.clientWidth || 1;
          const msPerPx = Math.min(NUDGE_MS_PER_PX, ((v.end - v.start) * 1000) / w);
          d.travel += (e.clientX - d.x) * msPerPx * (e.shiftKey ? 0.2 : 1);
          d.travel = Math.max(-NUDGE_MAX_MS, Math.min(NUDGE_MAX_MS, d.from + d.travel)) - d.from;
          d.x = e.clientX;
          setFader(id, { nudge: Math.round(d.from + d.travel) });
        }}
        onPointerUp={(e: ReactPointerEvent<HTMLDivElement>) => {
          const d = drag.current;
          end();
          if (!d || d.moved) return;
          const r = e.currentTarget.getBoundingClientRect(), v = view.current;
          useStore.getState().seekSec(v.start + (Math.max(0, Math.min(r.width, e.clientX - r.left)) / Math.max(1, r.width)) * (v.end - v.start));
        }}
        onPointerCancel={end} onLostPointerCapture={end}>
        <canvas ref={ref} />
        <span className="lanename">{take && <span className={`lamp ${state === 'working' ? 'busy' : ''}`} aria-hidden="true" />}{name}</span>
        {state && <span className={`lanestate ${state}`} role="status">{missing ? 'NOT FOUND WHERE IT WAS' : 'WORKING IT IN…'}</span>}
      </div>
      <div className="lanectl">
        <div className="lanerow">
          <LaneFader name={name} db={fader.db} mute={!heard} disabled={missing} onChange={(db) => setFader(id, { db })} />
          <span className="lanedb" aria-hidden="true">{fader.mute ? 'OUT' : faderText(fader.db)}</span>
          <button className={`lanebtn ${fader.mute ? 'mute' : ''}`} aria-pressed={!!fader.mute} aria-label={`Mute ${name}`}
            title={fader.mute ? `${name} is out of the master · click to bring it back` : `Take ${what} out of the master`}
            onClick={() => setFader(id, { mute: !fader.mute })}>M</button>
          <button className={`lanebtn ${solo ? 'solo' : ''}`} aria-pressed={solo} aria-label={`Hear ${name} alone`} disabled={missing}
            title={`Hear ${what} by itself · only for listening, never in the master`}
            onClick={() => toggleSolo(id)}>S</button>
          {kind === 'rest' ? <span className="lanebtn blank" /> : (
            <button className="lanebtn off" aria-label={`Take ${name} off`}
              title={take ? `Take ${name} off the song${file ? ' · its file stays where it is' : ''}` : `Take ${name} off the desk · it is part of the rest again`}
              onClick={() => removeLane(id)}>✕</button>
          )}
        </div>
        {take && !missing && (
          <div className="lanerow more">
            <label className="spec">ROOM <Scrub label={`Room around ${name}`} value={Math.round((fader.room ?? ROOM_START) * 100)} min={0} max={100} step={1} notch={5} perPx={0.5}
              home={ROOM_START * 100} format={(v) => `${v}%`} disabled={!!fader.raw}
              title={fader.raw ? 'RAW leaves the take as it was recorded' : 'How much of the song’s room is around it · drag, wheel or type'}
              onChange={(v) => setFader(id, { room: v / 100 })} /></label>
            <label className="spec">NUDGE <Scrub label={`Move ${name} in time`} value={fader.nudge ?? 0} min={-NUDGE_MAX_MS} max={NUDGE_MAX_MS} step={1} notch={5}
              home={0} format={(v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} ms`}
              title="Earlier or later in the song · drag, wheel or type, or drag its wave"
              onChange={(v) => setFader(id, { nudge: v })} /></label>
            <button className={`lanebtn raw ${fader.raw ? 'mute' : ''}`} aria-pressed={!!fader.raw}
              title={fader.raw ? 'As it was recorded: no clean-up, no levelling, no room · click to have it worked in'
                : 'Worked in: rumble and hiss cut, levelled, set against the song. Click to leave it as it was recorded'}
              onClick={() => setFader(id, { raw: !fader.raw })}>RAW</button>
          </div>
        )}
      </div>
    </div>
  );
});

function LiveLane({ first, canvas, name, nameRef }: { first: boolean; canvas: LaneProps['canvas']; name: string; nameRef: RefObject<HTMLSpanElement | null> }) {
  const ref = useMemo(() => canvas(LIVE), [canvas]);
  return (
    <div className={`lane own live ${first ? 'first' : ''}`} role="group" aria-label={`${name}, recording`}>
      <div className="lanewave">
        <canvas ref={ref} />
        <span className="lanename"><span className="lamp" aria-hidden="true" />YOU</span>
      </div>
      <div className="lanectl"><div className="lanerow"><span className="livename" ref={nameRef}>{name}</span></div></div>
    </div>
  );
}

function LaneFader({ name, db, mute, disabled, onChange }: { name: string; db: number; mute: boolean; disabled: boolean; onChange: (db: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; at: number } | null>(null);
  const [held, setHeld] = useState(false);
  const step = (by: number) => onChange(Math.max(FADER_MIN, Math.min(FADER_MAX, Math.round((db + by) * 10) / 10)));
  const latest = useRef({ step, disabled });
  latest.current = { step, disabled };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (d === 0 || e.ctrlKey || latest.current.disabled) return;
      // Where the lanes or the page scroll, the wheel is theirs unless this has the focus.
      if (document.activeElement !== el && pageScrollsUnder(el)) return;
      e.preventDefault();
      latest.current.step((d < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const end = () => { drag.current = null; setHeld(false); };
  const zero = faderPlace(0), at = faderPlace(db);
  const along = (p: number) => `calc(7px + ${p.toFixed(4)} * (100% - 14px))`;

  return (
    <div ref={ref} className={`lfader ${held ? 'held' : ''} ${mute ? 'quiet' : ''}`} role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
      aria-label={`${name} level`} aria-valuemin={FADER_MIN} aria-valuemax={FADER_MAX} aria-valuenow={db} aria-valuetext={faderText(db)}
      title={`${name} · drag, wheel or arrows · Shift for fine · double-click for 0 dB`}
      onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, at };
        setHeld(true);
      }}
      onPointerMove={(e: ReactPointerEvent<HTMLDivElement>) => {
        const d = drag.current;
        if (!d) return;
        if (e.buttons === 0) { end(); return; }
        // The cap stays under the hand, and past an end it waits there for it.
        d.at = Math.max(0, Math.min(1, d.at + ((e.clientX - d.x) / Math.max(1, e.currentTarget.clientWidth - 14)) * (e.shiftKey ? 0.2 : 1)));
        d.x = e.clientX;
        const next = faderDb(d.at);
        if (next !== db) onChange(next);
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDoubleClick={() => { if (!disabled) onChange(0); }}
      onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
        const by = e.shiftKey ? 0.1 : 0.5;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') step(by);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') step(-by);
        else if (e.key === 'PageUp') step(3);
        else if (e.key === 'PageDown') step(-3);
        else if (e.key === 'Home') onChange(0);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      <i className="lrail" />
      <i className="lzero" style={{ left: along(zero) }} />
      <i className="lfill" style={{ left: along(Math.min(zero, at)), width: `calc(${Math.abs(at - zero).toFixed(4)} * (100% - 14px))` }} />
      <i className="lcap" style={{ left: along(at) }} />
    </div>
  );
}

/** Nothing on the desk yet: what may go there. */
function DeskEmpty() {
  const add = useStore((s) => s.addToDesk);
  const reading = useStore((s) => s.deskReading !== null);
  return (
    <div className="deskempty">
      <button className="btn btn-sm btn-secondary" disabled={reading} onClick={() => void add()}>ADD STEMS…</button>
      <span className="spec">DROP THE SONG’S STEMS HERE, OR THE ZIP THEY CAME IN: EACH GETS A FADER. OR PRESS REC AND SING OVER IT.</span>
    </div>
  );
}

function DeskFoot({ reading, stems, missing, takes, replaced, solo, empty }: {
  reading: { done: number; total: number; name: string } | null; stems: number; missing: number; takes: number; replaced: boolean; solo: boolean; empty: boolean;
}) {
  const add = useStore((s) => s.addToDesk);
  const removeStems = useStore((s) => s.removeStems);
  const said = reading ? `${reading.name.toUpperCase()}${reading.done < reading.total ? ` · ${reading.done + 1} OF ${reading.total}` : ''}`
    : empty ? 'YOUR FILE IS NEVER TOUCHED · EVERY FADER AT 0 IS EXACTLY WHAT YOU LOADED'
    : solo ? 'SOLO IS ONLY FOR LISTENING · THE MASTER KEEPS EVERY LANE THAT ISN’T OUT'
    : replaced ? 'STEMS OF ANOTHER RENDER · THEY PLAY IN THE SONG’S PLACE'
    : stems > 0 ? 'EVERY FADER AT 0 IS YOUR FILE · REST IS WHAT THE STEMS LEAVE OUT'
    : 'DRAG A TAKE’S WAVE TO MOVE IT · EACH RECORDING IS A FILE OF ITS OWN IN J-MASTER TAKES';
  return (
    <>
      {!empty && (
        <span className="deskadd">
          <button className="btn btn-sm btn-ghost" disabled={!!reading} title="Stems of this song, the ZIP they came in, or one sound to lay on top" onClick={() => void add()}>+ ADD</button>
          {stems + missing > 0 && (
            <button className="btn btn-sm btn-ghost" disabled={!!reading} title="Take every stem off the desk: the file plays again as it is" onClick={() => removeStems()}>STEMS OFF</button>
          )}
        </span>
      )}
      {reading && <span className="lamp run deskbusy" aria-hidden="true" />}
      <span className="spec deskhint" role="status" title={said}>{said}</span>
    </>
  );
}

const VERSIONS: [Version, string, string][] = [
  ['full', 'FULL', 'Every lane in'],
  ['instrumental', 'INSTRUMENTAL', 'The song without its singer: every vocal stem out'],
  ['acapella', 'ACAPELLA', 'The voice alone: only the vocal stems'],
];

function Versions({ version }: { version: Version | null }) {
  const setVersion = useStore((s) => s.setVersion);
  return (
    <span className="wseg pick versions" role="group" aria-label="Version">
      {VERSIONS.map(([v, label, title]) => (
        <button key={v} className={version === v ? 'on' : ''} aria-pressed={version === v} title={title} onClick={() => setVersion(v)}>{label}</button>
      ))}
    </span>
  );
}
