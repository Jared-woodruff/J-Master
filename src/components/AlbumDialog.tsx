// Album: the list of songs as one record. How loud each lands beside the
// others, what lies between them (silence, or one flowing into the next),
// the order they run in, and the 44.1 kHz / 16-bit image, CUE sheet
// (CD-TEXT / ISRC / UPC) and manifest a plant can press from.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useStore, albumView, ean13, findPreset, ISRC_RE, type AlbumRow } from '../state/store';
import { baseName, CD_MAX_SEC } from '../state/files';
import {
  FADE_MAX_SEC, FADE_MIN_SEC, GAP_MAX_SEC, RECORD_RANGE_DB, TRIM_MAX_DB, TRIM_MIN_DB, TRIM_STEP_DB,
  fadeRoomSec, stripBars, type AlbumJoin, type JoinKind, type StripBar,
} from '../lib/album-join';
import { palette, type CanvasPalette } from '../lib/palette';
import { Seg, Tick } from './Choice';
import { Grip } from './Grip';
import { HouseChip } from './MatchTab';
import { PopChoice, Popover } from './Popover';
import { Scrub } from './Scrub';
import { Sheet } from './Sheet';
import { Slider } from './Slider';

const st = () => useStore.getState();
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** A level, with a minus that is one. */
const level = (v: number) => (v > -70 ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}` : '< −70');
const trimText = (v: number) => (v === 0 ? '0 dB' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} dB`);
const noExt = (name: string) => name.replace(/\.[^.]+$/, '');
const seconds = (v: number) => `${v.toFixed(1)} s`;

// ── how loud ────────────────────────────────────────────────────────────

/** What both sheets share: how loud the songs are, and how loud beside each other. */
export function LevelsPicker({ disabled }: { disabled: boolean }) {
  const mode = useStore((s) => s.albumLevels);
  const target = useStore((s) => s.targetLufs);
  // A style picked in the list brings a loudness of its own.
  const apart = useStore((s) => s.batchItems.filter((it) => (findPreset(s, it.presetId)?.targetLufs ?? s.targetLufs) !== s.targetLufs).length);
  return (
    <div className="levels">
      <Slider label="How loud" value={target} min={-24} max={-6} rest={-24} step={0.1} ends={['Quiet', 'Loud']} format={(v) => `${level(v)} LUFS`} disabled={disabled}
        title="Streaming services play songs at about −14 LUFS, and turn louder ones down · Shift for fine steps · double-click for −14"
        onChange={(v) => st().nudgeTarget(v - st().targetLufs)} onReset={() => st().nudgeTarget(-14 - st().targetLufs)} />
      <Seg label="How loud the songs are beside each other" value={mode} disabled={disabled} onPick={(m) => st().setAlbumLevels(m)} options={[
        { id: 'target', label: 'All equally loud' }, { id: 'record', label: 'Keep the differences' },
      ]} />
      <p className="note">{mode === 'record'
        ? `The loudest song ends up this loud. The others stay as much quieter as they are now, up to ${RECORD_RANGE_DB} dB.`
        : apart === 0 ? 'Every song ends up this loud.'
        : apart === 1 ? 'Every song ends up this loud, except the one you picked a style for. It is as loud as that style.'
        : `Every song ends up this loud, except the ${apart} you picked a style for. They are as loud as their styles.`}</p>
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
const HEAD = 18;

function drawStrip(ctx: CanvasRenderingContext2D, w: number, h: number, pal: CanvasPalette, bars: StripBar[], songs: StripSong[], hover: number | null): void {
  const yOf = (v: number) => h - 1 - ((Math.max(LOW_LUFS, Math.min(HIGH_LUFS, v)) - LOW_LUFS) / (HIGH_LUFS - LOW_LUFS)) * (h - HEAD - 2);
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.well;
  ctx.fillRect(0, 0, w, h);
  ctx.font = `12px 'IBM Plex Mono', monospace`;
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
      ctx.fillText(String(s.no), Math.round(left) + 2, 3);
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

/** Two songs side by side: apart with a gap, one over the other where they flow together. */
function JoinMark({ kind }: { kind: JoinKind }) {
  return (
    <svg className="amark" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true">
      {kind === 'fade'
        ? <><path d="M0 1h10l8 8H0z" /><path d="M26 1H16L8 9h18z" /></>
        : <><rect x="0" y="1" width="10" height="8" /><rect x="16" y="1" width="10" height="8" /></>}
    </svg>
  );
}

const JOINS: readonly { id: JoinKind; label: string }[] = [{ id: 'gap', label: 'Silence' }, { id: 'fade', label: 'One flows into the next' }];

/** Between a song and the next: said in a line, and changed for just these two behind it. */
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
  const said = join.kind === 'fade' ? `They overlap for ${seconds(join.sec)}` : join.sec === 0 ? 'No silence' : `${seconds(join.sec)} of silence`;
  let note = '';
  if (join.short) {
    const shorter = fadeRoomSec(row.keptSec ?? Infinity) <= fadeRoomSec(next.keptSec ?? Infinity) ? no : no + 1;
    note = join.short === 'cut' ? `Song ${shorter} is too short for ${seconds(join.askedSec)}` : `Song ${shorter} is too short to overlap`;
  }
  return (
    <div className="ajoin">
      <JoinMark kind={join.kind} />
      {disabled ? <span className="note">{said}</span> : (
        <Popover label={said} lit={join.own} align="left" title={`Between song ${no} and song ${no + 1}`}>
          <PopChoice name={`Between song ${no} and song ${no + 1}`} value={kind} options={JOINS}
            onPick={(k) => { if (k !== kind) set({ kind: k, sec: usual[k] }); }} />
          <div className="popgroup popsliders">
            <Slider label="How long" value={sec} min={kind === 'gap' ? 0 : FADE_MIN_SEC} max={kind === 'gap' ? GAP_MAX_SEC : FADE_MAX_SEC}
              rest={usual[kind]} step={0.1} format={seconds} onChange={(v) => set({ kind, sec: v })} />
          </div>
          {join.own && <div className="popgroup"><button type="button" className="popitem plain" onClick={() => set(null)}><span className="popword">Same as the others</span></button></div>}
        </Popover>
      )}
      {note && <span className="note warn">{note}</span>}
    </div>
  );
}

// ── the sheet ───────────────────────────────────────────────────────────

export function AlbumDialog() {
  const open = useStore((s) => s.albumOpen);
  return open ? <Album /> : null;
}

function Album() {
  const view = useStore(albumView);
  const items = useStore((s) => s.batchItems);
  const upc = useStore((s) => s.albumUpc);
  const gap = useStore((s) => s.albumGapSec);
  const fade = useStore((s) => s.albumFadeSec);
  const joinKind = useStore((s) => s.albumJoin);
  const offer = useStore((s) => s.albumOrder);
  const orderWas = useStore((s) => s.albumOrderWas);
  const assembling = useStore((s) => s.albumAssembling);
  const batchRunning = useStore((s) => s.batchRunning);
  const result = useStore((s) => s.albumResult);
  const dir = useStore((s) => s.batchDir);
  const meta = useStore((s) => s.meta);
  const dragging = useStore((s) => s.fileDrag !== null && s.fileDrag.images < s.fileDrag.count);

  const listRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [codes, setCodes] = useState(() => !!upc || items.some((i) => i.isrc));

  const landed = result?.landed;
  // The strip shows the order on offer while there is one, each song's join going with it.
  const shown = useMemo(() => {
    if (!offer) return view.rows;
    const byId = new Map(view.rows.map((r) => [r.id, r]));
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

  // A button that goes with what it did takes the focus with it: the sheet
  // takes it back, so Esc and Space still find it.
  const busy = assembling !== null;
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) document.querySelector<HTMLElement>('.dialog.album')?.focus({ preventScroll: true });
  }, [offer, busy, result]);

  const bridge = (window as any).jmaster;
  const hasBridge = Boolean(bridge?.appendFile);
  const locked = busy || batchRunning;
  const { rows, runtimeSec, waiting } = view;
  const known = rows.filter((r) => r.keptSec !== undefined).length;
  const tooLong = runtimeSec > CD_MAX_SEC;
  const ownJoins = rows.filter((r) => r.join?.own).length;
  const same = !!offer && offer.every((o, i) => o.was === i);
  const close = () => st().openAlbum(false);
  // A full-length code whose check digit fails; a short one is still typing.
  const upcBad = upc.length >= 12 && !ean13(upc);

  const showRow = (id: number) => {
    listRef.current?.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    setHover(id);
  };
  const make = async () => {
    if (!st().batchDir) await st().chooseBatchDir();
    if (st().batchDir) void st().assembleAlbum();
  };

  return (
    <Sheet title="Album" className="album" busy={busy} onClose={close}
      onKeyDown={(e) => {
        // Esc leaves an order on offer first, the sheet after.
        if (e.key === 'Escape' && offer && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); st().dismissAlbumOrder(); }
      }}
      foot={offer ? (
        <>
          <span className="grow" />
          {!same && <button type="button" className="btn btn-secondary" onClick={() => st().dismissAlbumOrder()}>Keep my order</button>}
          <button type="button" className="btn btn-accent" disabled={!same && locked}
            onClick={() => (same ? st().dismissAlbumOrder() : st().applyAlbumOrder())}>{same ? 'Back to the songs' : 'Use this order'}</button>
        </>
      ) : (
        <>
          {orderWas ? (
            <button type="button" className="btn btn-secondary" disabled={locked} onClick={() => st().undoAlbumOrder()}>Put my order back</button>
          ) : rows.length > 1 && (
            <button type="button" className="btn btn-secondary" disabled={locked} onClick={() => st().suggestAlbumOrder()}
              title="From how fast, loud and bright each song is, and how it opens and closes. Nothing moves until you say so">Suggest an order</button>
          )}
          <span className="grow" />
          {result && bridge?.showInFolder && (
            <button type="button" className="btn btn-secondary" onClick={() => bridge.showInFolder(result.imagePath)}>Show in folder</button>
          )}
          {result ? <button type="button" className="btn btn-accent" onClick={close}>Done</button> : (
            <button type="button" className="btn btn-accent" disabled={locked || items.length === 0 || !hasBridge || tooLong} onClick={() => void make()}
              title="One WAV with all the songs, the list of tracks (CUE) and a manifest: what a pressing plant asks for">
              {busy ? 'Making the CD image' : `Make the CD image${dir ? '' : '…'}`}</button>
          )}
        </>
      )}>
      {rows.length === 0 ? <p className="note">There are no songs yet. Drop some in this window.</p> : (
        <>
          <div className="arun">
            <AlbumStrip songs={songs} bars={bars} hover={hover} onPick={showRow}
              label={`The album to scale: ${rows.length} songs, ${clock(runtimeSec)}. Orange is where each lands, grey where it was.`} />
            <p className={tooLong ? 'note warn' : 'note'}>
              {known === 0 ? 'Measuring the songs…'
                : `${clock(runtimeSec)}${waiting > 0 ? ' so far' : ''}, and a CD holds 79:57.${tooLong ? ' Take a song out to make it fit.' : ''}`}
            </p>
          </div>
          {!offer && (
            <div className="albumset">
              <section><h2>Loudness</h2><LevelsPicker disabled={locked} /></section>
              <section>
                <h2>Between the songs</h2>
                <div className="between">
                  <Seg label="Between the songs" value={joinKind} disabled={locked} onPick={(k) => st().setAlbumJoin(k)} options={JOINS} />
                  <Seconds kind={joinKind} sec={joinKind === 'fade' ? fade : gap} disabled={locked} />
                </div>
                {ownJoins > 0 && <p className="note">{ownJoins} set by hand. <button type="button" className="link" disabled={locked} onClick={() => st().clearItemJoins()}>Make them all the same</button></p>}
              </section>
              <section>
                <h2>Name</h2>
                <div className="albumname">
                  <input type="text" value={meta.album} disabled={busy} spellCheck={false} placeholder="Album" aria-label="Album" onChange={(e) => st().setMeta('album', e.target.value)} />
                  <input type="text" value={meta.artist} disabled={busy} spellCheck={false} placeholder="Artist" aria-label="Artist" onChange={(e) => st().setMeta('artist', e.target.value)} />
                </div>
                <div className="codes">
                  <Tick label="UPC and ISRC codes" on={codes} disabled={busy} onChange={setCodes} title="A barcode for the album (UPC or EAN) and an ISRC for each song, if your distributor gave you them" />
                  {codes && <input type="text" value={upc} disabled={busy} placeholder="UPC or EAN" spellCheck={false}
                    aria-label="Barcode of the album, UPC or EAN" aria-invalid={upcBad} className={upcBad ? 'invalid' : undefined}
                    title={upcBad ? 'One of the digits is wrong: the last one doesn’t match the others' : undefined}
                    onChange={(e) => st().setAlbumUpc(e.target.value)} />}
                </div>
              </section>
            </div>
          )}
          {offer ? <Offer offer={offer} rows={shown} same={same} onHover={setHover} /> : (
            <div className={`alist ${held !== null ? 'dragging' : ''} ${dragging && !locked ? 'over' : ''} ${codes ? 'coded' : ''}`} ref={listRef} role="list" aria-label="The songs in order">
              <div className="arow ahead" aria-hidden="true">
                <span /><span /><span className="num">Was</span><span className="num">{landed ? 'Is now' : 'Will be'}</span><span className="num">By ear</span>{codes && <span>ISRC</span>}
              </div>
              {rows.map((r, i) => (
                <div key={r.id} role="listitem" className={`agroup ${held === r.id ? 'held' : hover === r.id ? 'on' : ''}`}
                  onPointerEnter={() => setHover(r.id)} onPointerLeave={() => setHover(null)}>
                  <SongLine r={r} no={i + 1} of={rows.length} out={landed?.[r.id]} codes={codes} list={listRef} locked={locked} busy={busy} onHeld={setHeld} />
                  {i < rows.length - 1 && r.join && (
                    <JoinLine row={r} no={i + 1} next={rows[i + 1]} usual={{ gap, fade }} disabled={locked} set={(join) => st().setItemJoin(r.id, join)} />
                  )}
                </div>
              ))}
            </div>
          )}
          {assembling && (
            <div className="rendering" role="status">
              <span>{assembling.phase}</span><span className="num">{Math.round(assembling.pct * 100)}%</span>
              <div className="progress-track"><div className="progress-fill" style={{ width: `${assembling.pct * 100}%` }} /></div>
            </div>
          )}
          {result && <Made result={result} />}
        </>
      )}
      {!hasBridge && <p className="note warn">A CD image can only be made in the desktop app.</p>}
    </Sheet>
  );
}

/** How long the silence or the overlap is, for the whole album. */
function Seconds({ kind, sec, disabled }: { kind: JoinKind; sec: number; disabled: boolean }) {
  const fade = kind === 'fade';
  const set = (v: number) => (fade ? st().setAlbumFade(v) : st().setAlbumGap(v));
  return (
    <div className="stepper">
      <button type="button" disabled={disabled} aria-label="Shorter" onClick={() => set(sec - 0.5)}>−</button>
      <Scrub label={fade ? 'How long they overlap, seconds' : 'How long the silence is, seconds'} value={sec} disabled={disabled}
        min={fade ? FADE_MIN_SEC : 0} max={fade ? FADE_MAX_SEC : GAP_MAX_SEC} step={0.1} notch={0.5} perPx={0.05}
        home={fade ? 4 : 2} format={seconds} onChange={set} />
      <button type="button" disabled={disabled} aria-label="Longer" onClick={() => set(sec + 0.5)}>+</button>
    </div>
  );
}

type Landed = NonNullable<NonNullable<ReturnType<typeof st>['albumResult']>['landed']>[number];

function SongLine({ r, no, of, out, codes, list, locked, busy, onHeld }: {
  r: AlbumRow; no: number; of: number; out: Landed | undefined; codes: boolean;
  list: RefObject<HTMLDivElement | null>; locked: boolean; busy: boolean; onHeld: (id: number | null) => void;
}) {
  const item = useStore((s) => s.batchItems.find((i) => i.id === r.id));
  if (!item) return null;
  const lands = out ? out.lufs : r.lands;
  const badIsrc = !!item.isrc && !ISRC_RE.test(item.isrc);
  return (
    <div className="arow" data-row={r.id}>
      <Grip id={r.id} no={no} of={of} name={r.name} list={list} locked={locked} onHeld={onHeld} />
      <span className="atrack"><span className="cut" title={r.name}>{noExt(r.name)}</span><HouseChip item={item} /></span>
      {r.unreadable ? <span className="fault aspan">Can’t read this file</span> : (
        <>
          <span className="num ain" title="How loud the song is as it came, in LUFS">{r.lufs === undefined ? '…' : level(r.lufs)}</span>
          <span className={`num aland ${out && !out.reached ? 'warn' : ''}`}
            title={out && !out.reached ? 'Its peaks reached the limit before it was as loud as asked' : out ? 'How loud it came out, in LUFS' : 'How loud it will be, in LUFS'}>
            {lands === null ? '…' : level(lands)}</span>
        </>
      )}
      <Scrub label={`Louder or quieter for ${r.name}, dB`} className={r.trimDb !== 0 ? 'atrim on' : 'atrim'} value={r.trimDb} disabled={locked}
        min={TRIM_MIN_DB} max={TRIM_MAX_DB} step={TRIM_STEP_DB} notch={TRIM_STEP_DB} perPx={0.1} home={0}
        format={trimText} title="Make this song louder or quieter than the plan. Drag it, or click to type"
        onChange={(v) => st().setItemTrim(r.id, v)} />
      {codes && (
        <input type="text" value={item.isrc ?? ''} disabled={busy} placeholder="ISRC" spellCheck={false}
          aria-label={`ISRC for ${r.name}`} aria-invalid={badIsrc} className={badIsrc ? 'invalid' : undefined}
          title={badIsrc ? 'An ISRC has 12 characters: 2 letters for the country, 3 for the owner, 2 digits for the year and 5 for the number' : undefined}
          onChange={(e) => st().setItemIsrc(r.id, e.target.value)} />
      )}
    </div>
  );
}

/** An order on offer: where each song would go, and why there. */
function Offer({ offer, rows, same, onHover }: {
  offer: NonNullable<ReturnType<typeof st>['albumOrder']>; rows: AlbumRow[]; same: boolean; onHover: (id: number | null) => void;
}) {
  return (
    <section className="aoffer" aria-label="A suggested order">
      <h2>{same ? 'Your order is the one J-Master would choose' : 'A suggested order'}</h2>
      <ol>
        {offer.map((o, i) => (
          <li key={o.id} onPointerEnter={() => onHover(o.id)} onPointerLeave={() => onHover(null)}>
            <span className="num">{i + 1}</span>
            <span className="cut" title={rows[i]?.name}>{noExt(rows[i]?.name ?? '')}</span>
            <span className="aenergy" title="Its energy, from how loud it is and how it is played" aria-hidden="true"><i style={{ width: `${Math.round(o.energy * 100)}%` }} /></span>
            <span className="note">{o.was === i ? 'stays' : `was ${o.was + 1}`}</span>
            <span className="note cut" title={o.reason}>{o.reason}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Made({ result }: { result: NonNullable<ReturnType<typeof st>['albumResult']> }) {
  const outs = result.landed ? Object.values(result.landed) : [];
  const shorts = outs.filter((o) => !o.reached).length;
  const gaveWay = Math.max(0, ...outs.map((o) => o.pulledDb));
  return (
    <div className="amade">
      <dl className="facts">
        <div><dt>CD image</dt><dd title={result.imagePath}>{baseName(result.imagePath)}, {clock(result.totalMin * 60)}</dd></div>
        <div><dt>List of tracks</dt><dd title={result.cuePath}>{baseName(result.cuePath)}</dd></div>
      </dl>
      {shorts > 0 && <p className="note warn">{shorts} {shorts === 1 ? 'song is' : 'songs are'} quieter than asked, because the peaks reached the limit first.</p>}
      {gaveWay > 0.05 && <p className="note warn">Where songs overlap, they were turned down by up to {gaveWay.toFixed(1)} dB to stay under the peak limit.</p>}
    </div>
  );
}
