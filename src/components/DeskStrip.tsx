// The lanes of Vocals, drums, bass, on the waveform's own time axis: the
// song's stems, what they leave out, and what you sang or played over it,
// a fader each. Grey is the song's; paper white is you.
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
import { barLines } from '../lib/wave-math';
import { waveView as view, waveWheel } from '../lib/wave-view';
import { palette } from '../lib/palette';
import { pageScrollsUnder } from '../lib/scroll';
import { HOW, pct } from '../lib/settings';
import { Seg } from './Choice';
import { Icon } from './Icon';
import { PopSwitch, Popover, closePopover } from './Popover';
import { Slider } from './Slider';

const FONT = `600 13px Archivo, sans-serif`;
/** The lane of the recording under way. */
const LIVE = 'live';
/** A press that moves less than this is a click. */
const DRAG_PX = 3;
/** Zoomed out, a pixel is too much time to move a take by: this many ms at most. */
const NUDGE_MS_PER_PX = 4;

/** Every canvas of the strip by its lane's id, and what each was last drawn from. */
type Canvases = Map<string, { canvas: HTMLCanvasElement; sig: unknown[] }>;

export function DeskStrip() {
  const stems = useStore((s) => s.deskStems);
  const takes = useStore((s) => s.deskTakes);
  const faders = useStore((s) => s.faders);
  const solo = useStore((s) => s.deskSolo);
  const rolling = useStore((s) => s.deskRolling?.kind === 'take');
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
            if (lapName.current) lapName.current.textContent = `Recording ${nextTakeNumber(s.deskTakes) + laps}`;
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
  }, [source]);

  // Over the waves the wheel zooms, as it does over the song's own, unless the lanes are to be scrolled.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.lanewave') && (e.ctrlKey || !pageScrollsUnder(el))) waveWheel.handle?.(e);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // What is being recorded is what you want to see, and then what became of it.
  const were = useRef(takes.length);
  useEffect(() => {
    if (rolling || takes.length > were.current) list.current?.lastElementChild?.previousElementSibling?.scrollIntoView({ block: 'nearest' });
    were.current = takes.length;
  }, [rolling, takes.length]);

  const heard = (id: string) => (solo.length > 0 ? solo.includes(id) : !faderOf(faders, id).mute);
  // Many of them stand closer, so that what is under them stays in sight.
  const many = stems.length + takes.length + (rolling ? 1 : 0) > 3;

  return (
    <div className={`lanes ${many ? 'many' : ''}`} ref={list} role="group" aria-label="Stems and recordings">
      {stems.map((x) => (
        <Lane key={x.id} id={x.id} name={x.name} kind="stem" fader={faderOf(faders, x.id)} heard={heard(x.id)} solo={solo.includes(x.id)}
          file={x.entry ?? x.path ?? x.file} state={x.missing ? 'missing' : null} canvas={reg} />
      ))}
      {!songReplaced(stems) && (
        <Lane id={REST} name={stems.length > 0 ? 'The rest' : 'The song'} kind="rest" fader={faderOf(faders, REST)} heard={heard(REST)}
          solo={solo.includes(REST)} file={null} state={null} canvas={reg} />
      )}
      {takes.map((t) => (
        <Lane key={t.id} id={t.id} name={t.name} kind="take" fader={faderOf(faders, t.id)} heard={heard(t.id)} solo={solo.includes(t.id)}
          file={t.path} state={t.status === 'missing' ? 'missing' : t.status === 'sitting' || t.working ? 'working' : null} canvas={reg} />
      ))}
      {rolling && <LiveLane canvas={reg} name={`Recording ${nextTakeNumber(takes)}`} nameRef={lapName} />}
      <i className="laneahead" ref={ahead} aria-hidden="true" />
      <i className="laneplay" ref={play} aria-hidden="true" />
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
    const text = roll.counts.length > 0 ? 'You come in here' : 'Recording starts here';
    const tw = ctx.measureText(text).width;
    ctx.fillText(text, from + 10 + tw > w ? from - tw - 10 : from + 10, h / 2);
    return;
  }
  const x = xOf(heard ?? roll.fromSec);
  if (x < 0 || x > w) return;
  ctx.fillStyle = pal.signal;
  ctx.fillRect(Math.round(x) - 1, 0, 2, h);
  ctx.font = FONT;
  const text = 'Recording';
  const tw = ctx.measureText(text).width;
  if (x + 12 + tw > w) return;
  ctx.fillStyle = pal.spec;
  ctx.fillText(text, x + 12, h / 2);
}

interface LaneProps {
  id: string;
  name: string;
  kind: 'stem' | 'rest' | 'take';
  fader: Fader;
  heard: boolean;
  solo: boolean;
  file: string | null;
  state: 'missing' | 'working' | null;
  canvas: (id: string) => (el: HTMLCanvasElement | null) => void;
}

const Lane = memo(function Lane({ id, name, kind, fader, heard, solo, file, state, canvas }: LaneProps) {
  const ref = useMemo(() => canvas(id), [canvas, id]);
  const setFader = useStore((s) => s.setFader);
  const toggleSolo = useStore((s) => s.toggleSolo);
  const removeLane = useStore((s) => s.removeLane);
  const take = kind === 'take', missing = state === 'missing';
  const drag = useRef<{ x: number; from: number; travel: number; moved: boolean } | null>(null);
  const [held, setHeld] = useState(false);
  const end = () => { drag.current = null; setHeld(false); };

  return (
    <div className={`lane ${take ? 'own' : ''} ${heard ? '' : 'unheard'} ${missing ? 'missing' : ''} ${held ? 'held' : ''}`} role="group" aria-label={name}>
      <div className="lanectl">
        <div className="lanehead">
          <span className="lanename" title={file ? `${name} · ${file}` : kind === 'rest' && name !== 'The song' ? 'Everything in the song that is in none of the stems' : name}>{name}</span>
          <button type="button" className="tool square" aria-pressed={!fader.mute} aria-label={`${name} in the master`}
            title={fader.mute ? `Put ${name} back in the master` : `Leave ${name} out of the master`}
            onClick={() => setFader(id, { mute: !fader.mute })}><Icon name={fader.mute ? 'mute' : 'sound'} size={18} /></button>
          <button type="button" className={`tool square ${solo ? 'lit' : ''}`} aria-pressed={solo} aria-label={`Hear ${name} alone`} disabled={missing}
            title={solo ? 'Hear everything again' : `Hear ${name} alone. The master stays as it is`}
            onClick={() => toggleSolo(id)}><Icon name="listen" size={18} /></button>
          {take && !missing ? <TakeOptions id={id} name={name} fader={fader} />
            : kind === 'rest' ? <span className="tool square" aria-hidden="true" />
            : <button type="button" className="tool square" aria-label={`Remove ${name}`}
              title={take ? 'Remove it from the song. Its file stays where it is' : 'Remove this stem: it is part of the song again'}
              onClick={() => removeLane(id)}><Icon name="close" size={16} /></button>}
        </div>
        <div className="lanelevel">
          <LaneFader name={name} db={fader.db} mute={!heard} disabled={missing} onChange={(db) => setFader(id, { db })} />
          <span className="num" aria-hidden="true">{fader.mute ? 'out' : faderText(fader.db)}</span>
        </div>
      </div>
      <div className="lanewave"
        title={missing ? `The file ${file ?? name} is gone or holds another sound now. Add it again from wherever it is, and it comes back to this lane`
          : take ? 'Drag to move it earlier or later · Shift for fine steps · click to go there' : undefined}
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
        {state && <span className={`lanestate ${state}`} role="status">{missing ? 'File not found' : 'Working it into the song…'}</span>}
        {held && !!fader.nudge && <span className="lanestate">{shiftText(fader.nudge)}</span>}
      </div>
    </div>
  );
});

/** "12 ms later", "30 ms earlier". */
const shiftText = (ms: number): string => (Math.abs(ms) < 0.5 ? 'In place' : `${Math.abs(Math.round(ms))} ms ${ms > 0 ? 'later' : 'earlier'}`);

/** What else a recording can be: how much of the room is on it, when it comes in, and whether it is worked on at all. */
function TakeOptions({ id, name, fader }: { id: string; name: string; fader: Fader }) {
  const set = (p: Partial<Fader>) => useStore.getState().setFader(id, p);
  return (
    <Popover icon="more" label={`More for ${name}`} title="Room, timing and more" bare lit={!!fader.raw}>
      <div className="popgroup popsliders">
        <Slider label="Room" value={fader.room ?? ROOM_START} min={0} max={1} rest={0} step={0.01} entryScale={100} ends={['Dry', 'In the room']} format={pct}
          disabled={!!fader.raw} title={`How much of the song’s own room is around it · ${HOW}`}
          onChange={(room) => set({ room })} onReset={() => set({ room: ROOM_START })} />
        <Slider label="Timing" value={fader.nudge ?? 0} min={-NUDGE_MAX_MS} max={NUDGE_MAX_MS} rest={0} step={1} ends={['Earlier', 'Later']} format={shiftText}
          title={`When it comes in. You can also drag its wave · ${HOW}`} onChange={(nudge) => set({ nudge })} />
      </div>
      <div className="popgroup">
        <PopSwitch label="Leave it as it was recorded" hint="No clean-up, no levelling, no room" on={!!fader.raw} onChange={(raw) => set({ raw })} />
        <button type="button" className="popitem" onClick={() => { closePopover(); useStore.getState().removeLane(id); }}>
          <span className="tickbox"><Icon name="trash" size={16} /></span><span className="popword">Remove</span><span className="pophint">Its file stays where it is</span>
        </button>
      </div>
    </Popover>
  );
}

function LiveLane({ canvas, name, nameRef }: { canvas: LaneProps['canvas']; name: string; nameRef: RefObject<HTMLSpanElement | null> }) {
  const ref = useMemo(() => canvas(LIVE), [canvas]);
  return (
    <div className="lane own live" role="group" aria-label={`${name}, being recorded`}>
      <div className="lanectl"><div className="lanehead"><span className="lamp signal busy" aria-hidden="true" /><span className="lanename" ref={nameRef}>{name}</span></div></div>
      <div className="lanewave"><canvas ref={ref} /></div>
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
      aria-label={`${name}, volume`} aria-valuemin={FADER_MIN} aria-valuemax={FADER_MAX} aria-valuenow={db} aria-valuetext={faderText(db)}
      title={`How loud it is in the song · ${HOW}`}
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

const VERSIONS: { id: Version; label: string; title: string }[] = [
  { id: 'full', label: 'Everything', title: 'The whole song' },
  { id: 'instrumental', label: 'Without vocals', title: 'An instrumental: every vocal stem is left out' },
  { id: 'acapella', label: 'Vocals only', title: 'Just the voice' },
];

/** The song without its singer, or the singer alone, in one press. */
export function Versions() {
  const stems = useStore((s) => s.deskStems);
  const faders = useStore((s) => s.faders);
  const there = stems.filter((x) => !x.missing);
  if (!there.some((x) => x.kind === 'vocal')) return null;
  return <Seg label="Which version to master" value={versionOf(there, faders) ?? 'own'} options={VERSIONS} onPick={(v) => { if (v !== 'own') useStore.getState().setVersion(v); }} />;
}
