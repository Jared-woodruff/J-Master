// ALBUM / CD: the queue as a record. How loud each song lands beside the
// others, what lies between them (a gap or a crossfade), the order they run
// in, and the 44.1 kHz / 16-bit image, CUE sheet (CD-TEXT / ISRC / UPC) and
// manifest a plant can press from.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useStore, albumView, ean13, ISRC_RE, type AlbumRow } from '../state/store';
import { baseName, CD_MAX_SEC } from '../state/files';
import {
  FADE_MAX_SEC, FADE_MIN_SEC, GAP_MAX_SEC, RECORD_RANGE_DB, TRIM_MAX_DB, TRIM_MIN_DB, TRIM_STEP_DB,
  fadeRoomSec, stripBars, type AlbumJoin, type JoinKind, type StripBar,
} from '../lib/album-join';
import { palette, type CanvasPalette } from '../lib/palette';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { WELL_FONT } from './meters/book';
import { HouseChip } from './MatchDialog';
import { Scrub } from './Scrub';
import { Phrases } from './Phrases';
import '../styles/album.css';

/** A file name shown whole: wrapped onto a second line rather than cut. */
const WHOLE_NAME: CSSProperties = { maxWidth: 420, whiteSpace: 'normal', textAlign: 'right' };

const two = (n: number) => String(n).padStart(2, '0');
const clock = (sec: number) => `${Math.floor(sec / 60)}:${two(Math.floor(sec % 60))}`;
/** A level, with a minus that is one. */
const level = (v: number) => (v > -70 ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}` : '< −70');
const trimText = (v: number) => (v === 0 ? '0.0' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`);

// ── how loud ────────────────────────────────────────────────────────────

/** The one setting BATCH and ALBUM share: how loud the songs land beside each other. */
export function LevelsPicker({ disabled }: { disabled: boolean }) {
  const mode = useStore((s) => s.albumLevels);
  const target = useStore((s) => s.targetLufs);
  const setMode = useStore((s) => s.setAlbumLevels);
  return (
    <div className="drow" role="group" aria-label="How loud the songs land beside each other">
      <span className="spec" style={{ width: 64 }}>LEVELS</span>
      <div className="seg grow">
        <button className={mode === 'target' ? 'on' : ''} aria-pressed={mode === 'target'} disabled={disabled}
          title={`Every song lands on the target: ${level(target)} LUFS, or its preset’s own`}
          onClick={() => setMode('target')}>EACH TO THE TARGET</button>
        <button className={mode === 'record' ? 'on' : ''} aria-pressed={mode === 'record'} disabled={disabled}
          title={`The loudest song lands on ${level(target)} LUFS and the others stay as far under it as they are now, up to ${RECORD_RANGE_DB} dB`}
          onClick={() => setMode('record')}>KEEP THE RECORD’S LEVELS</button>
      </div>
    </div>
  );
}

// ── the record, laid out to scale ───────────────────────────────────────

interface StripSong {
  id: number;
  no: number;
  lufs?: number;
  lands: number | null;
  trimmed: boolean;
  /** It came out under where it was set to land. */
  short: boolean;
}

/** The target's own range, bottom to top of the strip. */
const LOW_LUFS = -24, HIGH_LUFS = -6;
/** Room over the bars for their numbers. */
const HEAD = 14;

function drawStrip(ctx: CanvasRenderingContext2D, w: number, h: number, pal: CanvasPalette, bars: StripBar[], songs: StripSong[], hover: number | null): void {
  const yOf = (v: number) => h - 1 - ((Math.max(LOW_LUFS, Math.min(HIGH_LUFS, v)) - LOW_LUFS) / (HIGH_LUFS - LOW_LUFS)) * (h - HEAD - 2);
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.well;
  ctx.fillRect(0, 0, w, h);
  ctx.font = WELL_FONT;
  ctx.textBaseline = 'top';
  songs.forEach((s, i) => {
    const b = bars[i];
    const on = s.id === hover;
    // Its top edge: from where the crossfade in is done to where the one out begins.
    const left = b.x0 + b.inPx, right = Math.max(left + 0.5, b.x1 - b.outPx);
    const top = yOf(s.lands ?? s.lufs ?? -15);
    ctx.beginPath();
    ctx.moveTo(b.x0 + (b.inPx > 0 ? 0 : 0.5), h);
    ctx.lineTo(left, top);
    ctx.lineTo(right, top);
    ctx.lineTo(b.x1 - (b.outPx > 0 ? 0 : 0.5), h);
    ctx.closePath();
    if (s.lands === null) {
      // Not measured yet: a place kept for it.
      ctx.globalAlpha = on ? 1 : 0.6;
      ctx.strokeStyle = pal.spec;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.globalAlpha = on ? 1 : 0.78;
      ctx.fillStyle = s.short ? pal.warn : pal.signal;
      ctx.fill();
      // Where it was, before.
      if (s.lufs !== undefined && s.lufs > -70) {
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = pal.src;
        ctx.fillRect(left, Math.round(yOf(s.lufs)), Math.max(1, right - left), 1);
      }
      // The hand's own say sits on top of it.
      if (s.trimmed) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.text;
        ctx.fillRect(left, Math.round(top) - 1, Math.max(1, right - left), 2);
      }
    }
    if (right - left >= 16) {
      ctx.globalAlpha = on ? 1 : 0.85;
      ctx.fillStyle = on ? pal.text : pal.spec;
      ctx.fillText(two(s.no), Math.round(left) + 2, 2);
    }
  });
  ctx.globalAlpha = 1;
}

function AlbumStrip({ songs, bars, hover, label, onPick }: {
  songs: StripSong[]; bars: (w: number) => StripBar[]; hover: number | null; label: string; onPick: (id: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useStore((s) => s.theme);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawStrip(ctx, w, h, palette(), bars(w), songs, hover);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [songs, bars, hover, theme]);
  return (
    <div className="astrip">
      <canvas ref={canvasRef} role="img" aria-label={label}
        onPointerDown={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - box.left;
          const at = bars(box.width).findIndex((b) => x >= b.x0 && x <= b.x1);
          if (at >= 0) onPick(songs[at].id);
        }} />
    </div>
  );
}

// ── what lies between two songs ─────────────────────────────────────────

/** Two songs side by side: apart with a gap, one over the other in a crossfade. */
function JoinMark({ kind }: { kind: JoinKind }) {
  return (
    <svg className="amark" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true">
      {kind === 'fade'
        ? <><path d="M0 1h10l8 8H0z" /><path d="M26 1H16L8 9h18z" /></>
        : <><rect x="0" y="1" width="10" height="8" /><rect x="16" y="1" width="10" height="8" /></>}
    </svg>
  );
}

function JoinLine({ row, no, next, usual, disabled, set }: {
  row: AlbumRow; no: number; next: AlbumRow; disabled: boolean;
  /** The album's own seconds for each kind: where a join starts when its kind is changed. */
  usual: Record<JoinKind, number>;
  set: (join: AlbumJoin | null) => void;
}) {
  const join = row.join!;
  // What was asked of it, which it keeps when a short song only leaves room for less.
  const kind = join.short === 'none' ? 'fade' : join.kind;
  const sec = join.short ? join.askedSec : join.sec;
  let note = '';
  if (join.short) {
    const [a, b] = [row.keptSec ?? Infinity, next.keptSec ?? Infinity];
    const who = two(fadeRoomSec(a) <= fadeRoomSec(b) ? no : no + 1);
    note = join.short === 'cut' ? `${who} IS SHORT · CUT TO ${join.sec.toFixed(1)} S` : `${who} IS TOO SHORT TO CROSSFADE · THEY MEET`;
  }
  const between = `between ${two(no)} and ${two(no + 1)}`;
  return (
    <div className={`ajoin ${join.own ? 'own' : ''}`}>
      <JoinMark kind={join.kind} />
      <div className="seg" role="group" aria-label={`What lies ${between}`}>
        <button className={kind === 'gap' ? 'on' : ''} aria-pressed={kind === 'gap'} disabled={disabled}
          onClick={() => { if (kind !== 'gap') set({ kind: 'gap', sec: usual.gap }); }}>GAP</button>
        <button className={kind === 'fade' ? 'on' : ''} aria-pressed={kind === 'fade'} disabled={disabled}
          onClick={() => { if (kind !== 'fade') set({ kind: 'fade', sec: usual.fade }); }}>FADE</button>
      </div>
      <Scrub label={`${kind === 'gap' ? 'Gap' : 'Crossfade'} ${between}, seconds`} value={sec} disabled={disabled}
        min={kind === 'gap' ? 0 : FADE_MIN_SEC} max={kind === 'gap' ? GAP_MAX_SEC : FADE_MAX_SEC}
        step={0.1} notch={0.5} perPx={0.05} home={usual[kind]}
        format={(v) => `${v.toFixed(1)} S`} title="Drag, turn or type; clear it for the album’s own"
        onChange={(v) => set({ kind, sec: v })} />
      {note && <span className="spec anote">{note}</span>}
      {join.own && (
        <button className="areset" disabled={disabled} title="Put this join back to how the album has them"
          onClick={() => set(null)}>RESET</button>
      )}
    </div>
  );
}

// ── the sheet ───────────────────────────────────────────────────────────

/** Moves a row with the pointer, a place at a time; near an edge the list scrolls along. */
function startDrag(e: ReactPointerEvent, id: number, list: RefObject<HTMLDivElement | null>, onEnd: () => void): void {
  if (e.button !== 0) return;
  e.preventDefault();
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

export function AlbumDialog() {
  const open = useStore((s) => s.albumOpen);
  const view = useStore((s) => (s.albumOpen ? albumView(s) : null));
  const items = useStore((s) => s.batchItems);
  const upc = useStore((s) => s.albumUpc);
  const gap = useStore((s) => s.albumGapSec);
  const fade = useStore((s) => s.albumFadeSec);
  const joinKind = useStore((s) => s.albumJoin);
  const levels = useStore((s) => s.albumLevels);
  const target = useStore((s) => s.targetLufs);
  const offer = useStore((s) => s.albumOrder);
  const orderWas = useStore((s) => s.albumOrderWas);
  const assembling = useStore((s) => s.albumAssembling);
  const batchRunning = useStore((s) => s.batchRunning);
  const result = useStore((s) => s.albumResult);
  const dir = useStore((s) => s.batchDir);
  const meta = useStore((s) => s.meta);
  const dither = useStore((s) => s.exportDither);
  const {
    openAlbum, setAlbumUpc, setAlbumGap, setAlbumFade, setAlbumJoin, setItemIsrc, setItemTrim, setItemJoin,
    clearItemJoins, moveBatchItem, suggestAlbumOrder, applyAlbumOrder, dismissAlbumOrder, undoAlbumOrder,
    chooseBatchDir, assembleAlbum,
  } = useStore.getState();

  const sheetRef = useSheetFocus<HTMLDivElement>(open);
  const listRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);

  const landed = result?.landed;
  // The strip shows the order on offer while there is one, each song's join going with it.
  const shown = useMemo(() => {
    const rows = view?.rows ?? [];
    if (!offer) return rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return offer.map((o) => byId.get(o.id)).filter((r): r is AlbumRow => !!r);
  }, [view, offer]);
  const songs = useMemo<StripSong[]>(() => shown.map((r, i) => {
    const out = landed?.[r.id];
    return { id: r.id, no: i + 1, lufs: r.lufs, lands: out ? out.lufs : r.lands, trimmed: r.trimDb !== 0, short: out ? !out.reached : false };
  }), [shown, landed]);
  const bars = useMemo(() => {
    const kept = shown.map((r) => r.keptSec);
    const joins = shown.slice(0, -1).map((r): AlbumJoin => r.join ?? { kind: joinKind, sec: joinKind === 'gap' ? gap : fade });
    return (w: number) => stripBars(kept, joins, w);
  }, [shown, joinKind, gap, fade]);

  // A button that goes with what it did (SUGGEST, APPLY, ASSEMBLE) takes the
  // focus with it: the sheet takes it back, so Esc and Space still find it.
  const busy = assembling !== null;
  useEffect(() => {
    const at = document.activeElement;
    if (open && (!at || at === document.body)) sheetRef.current?.focus({ preventScroll: true });
  }, [open, offer, busy, result, sheetRef]);

  if (!open || !view) return null;

  const locked = busy || batchRunning;
  const hasBridge = Boolean((window as any).jmaster?.appendFile);
  const bridge = (window as any).jmaster;
  // A full-length code whose check digit fails; a short one is still typing.
  const upcBad = upc.length >= 12 && !ean13(upc);
  const { rows, runtimeSec, waiting } = view;
  const known = rows.filter((r) => r.keptSec !== undefined).length;
  const tooLong = runtimeSec > CD_MAX_SEC;
  const ownJoins = rows.filter((r) => r.join?.own).length;
  const same = !!offer && offer.every((o, i) => o.was === i);
  const outs = landed ? Object.values(landed) : [];
  const shorts = outs.filter((o) => !o.reached).length;
  const gaveWay = Math.max(0, ...outs.map((o) => o.pulledDb));
  const fadeKind = joinKind === 'fade';

  const showRow = (id: number) => {
    listRef.current?.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    setHover(id);
  };

  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) openAlbum(false); }}>
      <div className="dialog frame album" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef} aria-label="Album assembly"
        onKeyDown={(e) => {
          // Esc leaves an order on offer first, the sheet after.
          if (e.key === 'Escape' && offer && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); dismissAlbumOrder(); }
        }}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div>
          <div className="display dtitle">Album / CD</div>
          <div className="spec dsub">
            <Phrases text={`${meta.album ? meta.album.toUpperCase() : 'NO ALBUM NAME (SET IT IN BATCH)'} · ${items.length} ${items.length === 1 ? 'TRACK' : 'TRACKS'} · 44.1 KHZ / 16-BIT IMAGE + CUE`} />
          </div>
        </div>

        {!hasBridge && (
          <div className="spec" style={{ color: 'var(--fault-500)' }}>
            ALBUM ASSEMBLY REQUIRES THE DESKTOP APP.
          </div>
        )}

        {rows.length > 0 && (
          <div>
            <AlbumStrip songs={songs} bars={bars} hover={hover} onPick={showRow}
              label={`The record to scale: ${rows.length} songs, ${clock(runtimeSec)}. Orange is where each lands, grey where it was.`} />
            <div className="drow arun">
              <span className="spec">RUNTIME</span>
              <span className="spec-value" style={tooLong ? { color: 'var(--fault-500)' } : undefined}>
                {known === 0 ? 'MEASURING…' : `${clock(runtimeSec)}${known < rows.length ? ' SO FAR' : ''} OF 79:57`}
                {tooLong ? ' · WON’T FIT ON A CD' : ''}
              </span>
              <span className="leader" />
              {waiting > 0 && known > 0 ? (
                <span className="spec">MEASURING {waiting} {waiting === 1 ? 'SONG' : 'SONGS'}</span>
              ) : !tooLong && (
                <span className="spec" title="Each track is mastered straight to 44.1 kHz / 16-bit: converted before the loudness solve, so the ceiling holds on the samples that go on the disc. Songs that overlap are mixed in 32-bit float first.">
                  MASTERED AT 44.1K / 16 · {dither === 'shaped' ? 'SHAPED' : 'TPDF'} DITHER
                </span>
              )}
            </div>
          </div>
        )}

        <LevelsPicker disabled={locked} />

        <div className="drow" role="group" aria-label="What lies between the songs">
          <span className="spec" style={{ width: 64 }}>JOINS</span>
          <div className="seg">
            <button className={fadeKind ? '' : 'on'} aria-pressed={!fadeKind} disabled={locked}
              title="A pause between songs" onClick={() => setAlbumJoin('gap')}>GAP</button>
            <button className={fadeKind ? 'on' : ''} aria-pressed={fadeKind} disabled={locked}
              title="One song fades out as the next fades in, over the same seconds" onClick={() => setAlbumJoin('fade')}>CROSSFADE</button>
          </div>
          <div className="stepper">
            <button disabled={locked} aria-label={fadeKind ? 'Shorter crossfade' : 'Shorter gap'}
              onClick={() => (fadeKind ? setAlbumFade(fade - 0.5) : setAlbumGap(gap - 0.5))}>−</button>
            <Scrub label={fadeKind ? 'Crossfade, seconds' : 'Gap, seconds'} value={fadeKind ? fade : gap} disabled={locked}
              min={fadeKind ? FADE_MIN_SEC : 0} max={fadeKind ? FADE_MAX_SEC : GAP_MAX_SEC} step={0.1} notch={0.5} perPx={0.05}
              home={fadeKind ? 4 : 2} format={(v) => `${v.toFixed(1)} S`} onChange={fadeKind ? setAlbumFade : setAlbumGap} />
            <button disabled={locked} aria-label={fadeKind ? 'Longer crossfade' : 'Longer gap'}
              onClick={() => (fadeKind ? setAlbumFade(fade + 0.5) : setAlbumGap(gap + 0.5))}>+</button>
          </div>
          {ownJoins > 0 && (
            <>
              <span className="spec" style={{ marginLeft: 4 }}>{ownJoins} SET BY HAND</span>
              <button className="btn btn-sm btn-ghost" disabled={locked} title="Every join back to this one" onClick={clearItemJoins}>ALL ALIKE</button>
            </>
          )}
        </div>

        {offer ? (
          <div className="aoffer" aria-label="A running order on offer">
            <div className="spec aofferhead">
              {same ? 'YOUR ORDER STANDS · THE SUGGESTION IS THE SAME'
                : 'SUGGESTED ORDER · FROM PACE, LEVEL, TONE AND HOW EACH SONG OPENS AND CLOSES'}
            </div>
            <ol className="aofferlist">
              {offer.map((o, i) => (
                <li key={o.id} onPointerEnter={() => setHover(o.id)} onPointerLeave={() => setHover(null)}>
                  <span className="ano">{two(i + 1)}</span>
                  <span className="aname" title={shown[i]?.name}>{shown[i]?.name.replace(/\.[^.]+$/, '')}</span>
                  <span className="aenergy" title="Its energy, from how loud it is and how it is played" aria-hidden="true">
                    <i style={{ width: `${Math.round(o.energy * 100)}%` }} />
                  </span>
                  <span className={`spec awas ${o.was === i ? '' : 'moved'}`}>{o.was === i ? 'STAYS' : `NOW ${two(o.was + 1)}`}</span>
                  <span className="spec areason">{o.reason}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className={`alist ${held !== null ? 'dragging' : ''}`} ref={listRef} role="list" aria-label="The songs in order">
            {rows.length === 0 && (
              <div className="spec" style={{ padding: 'var(--space-4)', textAlign: 'center' }}>
                QUEUE TRACKS IN BATCH FIRST · THEY COME HERE IN THAT ORDER
              </div>
            )}
            {rows.length > 0 && (
              <div className="arow ahead" aria-hidden="true">
                <span>#</span><span /><span>TRACK</span><span className="num">IN</span><span />
                <span className="num">{landed ? 'LANDED' : 'LANDS'}</span><span className="num">TRIM</span><span>ISRC</span>
              </div>
            )}
            {rows.map((r, i) => {
              const item = items[i];
              const out = landed?.[r.id];
              const lands = out ? out.lufs : r.lands;
              const badIsrc = !!item.isrc && !ISRC_RE.test(item.isrc);
              const last = i === rows.length - 1;
              return (
                <div key={r.id} role="listitem" className={`agroup ${held === r.id ? 'held' : hover === r.id ? 'on' : ''}`}
                  onPointerEnter={() => setHover(r.id)} onPointerLeave={() => setHover(null)}>
                  <div className="arow" data-row={r.id}>
                    <span className={`agrip ${locked ? 'locked' : ''}`} title={locked ? undefined : 'Drag to move it'}
                      onPointerDown={(e) => { if (!locked) { setHeld(r.id); startDrag(e, r.id, listRef, () => setHeld(null)); } }}>
                      <svg width="6" height="10" viewBox="0 0 6 10" aria-hidden="true">
                        {[1, 5, 9].map((y) => [1, 5].map((x) => <rect key={`${x}${y}`} x={x - 1} y={y - 1} width="1.6" height="1.6" />))}
                      </svg>
                      <span className="ano">{two(i + 1)}</span>
                    </span>
                    <span className="amove">
                      {/* At an end the button stays, so the focus does too. */}
                      <button aria-disabled={locked || i === 0} aria-label={`Move ${r.name} up`} title="Move up"
                        onClick={() => { if (!locked && i > 0) moveBatchItem(r.id, -1); }}>▲</button>
                      <button aria-disabled={locked || last} aria-label={`Move ${r.name} down`} title="Move down"
                        onClick={() => { if (!locked && !last) moveBatchItem(r.id, 1); }}>▼</button>
                    </span>
                    <span className="atrack">
                      <span className="aname" title={r.name}>{r.name.replace(/\.[^.]+$/, '')}</span>
                      <HouseChip item={item} />
                    </span>
                    {r.unreadable ? (
                      <span className="spec afault">CAN’T READ</span>
                    ) : (
                      <>
                        <span className="num spec-value ain" title="How loud it comes in, LUFS">{r.lufs === undefined ? '…' : level(r.lufs)}</span>
                        <span className="aarrow" aria-hidden="true">→</span>
                        <span className={`num spec-value aland ${out && !out.reached ? 'warn' : ''}`}
                          title={out && !out.reached
                            ? `It came out at ${level(out.lufs)} LUFS: this song’s peaks ran into the ceiling before the target`
                            : out ? 'What it came out at, LUFS' : 'Where it is set to land, LUFS'}>
                          {lands === null ? '…' : level(lands)}
                        </span>
                      </>
                    )}
                    <Scrub label={`Trim for ${r.name}, dB`} className={r.trimDb !== 0 ? 'atrim on' : 'atrim'} value={r.trimDb} disabled={locked}
                      min={TRIM_MIN_DB} max={TRIM_MAX_DB} step={TRIM_STEP_DB} notch={TRIM_STEP_DB} perPx={0.1} home={0}
                      format={trimText} title="Your own say on where it lands, dB: drag, turn or type; clear it for none"
                      onChange={(v) => setItemTrim(r.id, v)} />
                    <input
                      type="text" value={item.isrc ?? ''} disabled={busy}
                      placeholder="CCXXXYYNNNNN" spellCheck={false}
                      aria-label={`ISRC for ${r.name}`} aria-invalid={badIsrc}
                      className={badIsrc ? 'invalid' : undefined}
                      title={badIsrc
                        ? 'An ISRC is 12 characters: country (2 letters), registrant (3), year (2 digits), number (5 digits)'
                        : 'The track’s ISRC, written into the CUE sheet'}
                      onChange={(e) => setItemIsrc(r.id, e.target.value)}
                    />
                  </div>
                  {!last && r.join && (
                    <JoinLine row={r} no={i + 1} next={rows[i + 1]} usual={{ gap, fade }} disabled={locked} set={(join) => setItemJoin(r.id, join)} />
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="drow aout">
          <span className="spec" style={{ width: 64 }}>UPC/EAN</span>
          <input type="text" value={upc} disabled={busy} placeholder="12 or 13 digits"
            aria-label="UPC or EAN barcode" aria-invalid={upcBad}
            className={upcBad ? 'invalid' : undefined}
            title={upcBad ? 'Not a valid UPC-A (12) or EAN-13 (13) barcode: the check digit doesn’t match' : 'The album’s barcode (CUE CATALOG)'}
            style={{ maxWidth: 146, flex: 'none' }} spellCheck={false}
            onChange={(e) => setAlbumUpc(e.target.value)} />
          {hasBridge && (
            <>
              <span className="spec" style={{ marginLeft: 8 }}>OUTPUT</span>
              <span className="spec-value path-tail" style={{ flex: 1 }} title={dir ?? undefined}>
                <bdi>{dir ?? 'CHOOSE A FOLDER'}</bdi>
              </span>
              <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => void chooseBatchDir()}>CHOOSE</button>
            </>
          )}
        </div>

        {busy && assembling && (
          <div role="status">
            <div className="drow" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="spec">{assembling.phase}</span>
              <span className="spec-value">{Math.round(assembling.pct * 100)}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${assembling.pct * 100}%` }} />
            </div>
          </div>
        )}

        {result && (
          <div className="statgrid">
            {/* The file names whole: OUTPUT above shows the folder they are in. */}
            <div className="row">
              <span className="spec">IMAGE</span><span className="leader" />
              <span className="spec-value" style={WHOLE_NAME} title={result.imagePath}>
                <Phrases text={`${baseName(result.imagePath)} · ${result.totalMin.toFixed(1)} MIN`} />
              </span>
            </div>
            <div className="row">
              <span className="spec">CUE SHEET</span><span className="leader" />
              <span className="spec-value" style={WHOLE_NAME} title={result.cuePath}>
                <Phrases text={baseName(result.cuePath)} />
              </span>
            </div>
            {(shorts > 0 || gaveWay > 0.05) && (
              <div className="row">
                <span className="spec">LEVELS</span><span className="leader" />
                <span className="spec-value aland warn" style={WHOLE_NAME}>
                  <Phrases text={[
                    shorts > 0 ? `${shorts} ${shorts === 1 ? 'SONG' : 'SONGS'} CAME OUT UNDER TARGET` : '',
                    gaveWay > 0.05 ? `OVERLAPS GAVE WAY UP TO ${gaveWay.toFixed(1)} DB TO STAY UNDER THE CEILING` : '',
                  ].filter(Boolean).join(' · ')} />
                </span>
              </div>
            )}
          </div>
        )}

        <div className="drow afoot">
          {offer ? (
            <>
              <span className="grow" />
              {same ? (
                <button className="btn btn-accent" onClick={dismissAlbumOrder}>BACK TO THE LIST</button>
              ) : (
                <>
                  <button className="btn btn-secondary" onClick={dismissAlbumOrder}>KEEP MINE</button>
                  <button className="btn btn-accent" disabled={locked} onClick={applyAlbumOrder}>APPLY THIS ORDER →</button>
                </>
              )}
            </>
          ) : (
            <>
              {orderWas ? (
                <button className="btn btn-secondary" disabled={locked} onClick={undoAlbumOrder}
                  title="Put the songs back in the order they had before the suggestion">MY ORDER BACK</button>
              ) : (
                <button className="btn btn-secondary" disabled={locked || rows.length < 2} onClick={suggestAlbumOrder}
                  title="Works out an order from pace, level, tone and how each song opens and closes. Nothing moves until you say so.">SUGGEST AN ORDER</button>
              )}
              <span className="grow" />
              {result && bridge?.showInFolder && (
                <button className="btn btn-secondary" onClick={() => bridge.showInFolder(result.imagePath)}
                  title="Open the folder with the image selected">SHOW IN FOLDER</button>
              )}
              <button className="btn btn-secondary" disabled={busy} onClick={() => openAlbum(false)}>
                {result ? 'DONE' : 'CLOSE'}
              </button>
              {!result && (
                <button className="btn btn-accent" disabled={locked || items.length === 0 || !hasBridge || tooLong}
                  onClick={() => void assembleAlbum()}>
                  {busy ? 'ASSEMBLING…' : 'ASSEMBLE CD IMAGE →'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
