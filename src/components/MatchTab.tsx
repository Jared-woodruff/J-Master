// Sound, Match a song: bring this master to a sound you trust. Either one
// song you like, or what your own releases have in common. Both measure
// balance, loudness and width and offer the difference as a curve of at
// most 6 dB. The balance is all that is copied: what is played, and how it
// was mixed, stays the song's own.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, matchOrigin } from '../state/store';
import { MATCH_EQ_CENTERS } from '../audio/dsp/params';
import {
  HOUSE_MAX, HOUSE_NAME_MAX, PROFILE_BANDS, balanceDistance, fitWeight, houseAverage, houseFit, houseInText, matchPicture, ownPicture,
  type HouseSong, type MatchPicture,
} from '../lib/house-sound';
import { lufsText } from '../lib/level-text';
import { pct } from '../lib/settings';
import { palette, type CanvasPalette } from '../lib/palette';
import { Seg, Tick } from './Choice';
import { Icon } from './Icon';

/** This far from the rest (dB), a release is worth a second look: the average leans its way. */
const ODD_DB = 5;

export function MatchTab() {
  const mode = useStore((s) => s.matchMode);
  const loading = useStore((s) => s.matchLoading);
  const house = mode === 'house';
  return (
    <div className="match">
      <Seg label="Match to" value={mode} disabled={loading} onPick={(m) => useStore.getState().setMatchMode(m)} options={[
        { id: 'track', label: 'A song you like' },
        { id: 'house', label: 'Your own releases' },
      ]} />
      {house ? <HouseSide /> : <TrackSide />}
    </div>
  );
}

/** What a side says before it has anything to go by. */
function Ask({ name, children, action }: { name: string; children: ReactNode; action: ReactNode }) {
  const source = useStore((s) => s.source), src = useStore((s) => s.srcProfile);
  useEffect(() => { if (source && !src) void useStore.getState().measureSong(); }, [source, src]);
  // Your song waits in the picture for the one it is to be compared with.
  const picture = useMemo(() => (src ? ownPicture(src.bands) : null), [src]);
  return (
    <div className="cols wide-first">
      <div className="col">
        {picture ? <MatchPlot picture={picture} gains={null} /> : <div className="matchplot" />}
        <ul className="matchkey"><Key kind="src">Your song</Key></ul>
      </div>
      <div className="col ask">
        <h3>{name}</h3>
        <p className="note">{children}</p>
        {action}
      </div>
    </div>
  );
}

/** Put it in, or say that it is in and take it out. */
function InOrOut({ kind, name, onApply, busy = false }: { kind: 'track' | 'house'; name: string; onApply: () => void; busy?: boolean }) {
  const from = useStore((s) => matchOrigin(s.matchEqGains));
  const active = useStore((s) => s.matchEqGains.length > 0);
  const mine = active && from?.kind === kind && from.name === name;
  return (
    <div className="matchgo">
      {mine
        ? <span className="fixdone"><Icon name="check" size={18} />In the master</span>
        : <button type="button" className="btn btn-lg btn-primary" disabled={busy} onClick={onApply}
          title="Takes over the curve, the loudness and the width. Undo brings yours back">Use this sound</button>}
      {active && <button type="button" className="btn btn-lg btn-secondary" onClick={() => useStore.getState().clearMatch()}
        title="The curve comes off. Loudness and width stay as they are">Remove the curve</button>}
    </div>
  );
}

// ── a song you like ────────────────────────────────────────────────────

function TrackSide() {
  const source = useStore((s) => s.source);
  const matchRef = useStore((s) => s.matchRef);
  const loading = useStore((s) => s.matchLoading);
  const src = useStore((s) => s.srcProfile);
  const st = () => useStore.getState();
  const bands = matchRef?.bands;
  const picture = useMemo(() => (bands ? matchPicture(bands, src?.bands ?? null) : null), [bands, src]);
  if (!source) return null;

  if (!matchRef || !picture) {
    return (
      <Ask name="Pick a song whose sound you like"
        action={<button type="button" className="btn btn-lg btn-primary" disabled={loading} onClick={() => void st().loadReference()}>{loading ? 'Listening to it…' : 'Choose a song…'}</button>}>
        J-Master compares its bass, middle and highs, its loudness and its width with your song. You see what would change, and one button makes your song sound like it. You can also drop the file here.
      </Ask>
    );
  }
  return (
    <div className="cols wide-first">
      <div className="col">
        <MatchPlot picture={picture} gains={matchRef.deltaGains} />
        <ul className="matchkey"><Key kind="to">{matchRef.name}</Key><Key kind="src">Your song</Key><Key kind="change">What changes</Key></ul>
      </div>
      <div className="col">
        <header className="colhead">
          <h3 className="cut" title={matchRef.name}>{matchRef.name}</h3>
          <button type="button" className="btn btn-sm btn-secondary" disabled={loading} onClick={() => void st().loadReference()}>{loading ? 'Listening…' : 'Choose another…'}</button>
        </header>
        <dl className="facts">
          <Fact name="Its loudness" value={lufsText(matchRef.lufs)} />
          <Fact name="Your song came in at" value={lufsText(source.lufs)} />
          <Fact name="Width it suggests" value={pct(matchRef.suggestedWidth)} />
        </dl>
        <InOrOut kind="track" name={matchRef.name} busy={loading} onApply={() => st().applyMatch()} />
      </div>
    </div>
  );
}

const Fact = ({ name, value, title }: { name: string; value: string; title?: string }) => (
  <div title={title}><dt>{name}</dt><dd className="num">{value}</dd></div>
);
const Key = ({ kind, children }: { kind: string; children: ReactNode }) => <li><i className={kind} /><span>{children}</span></li>;

// ── your own releases ──────────────────────────────────────────────────

function HouseSide() {
  const { name, songs } = useStore((s) => s.houseSound);
  const source = useStore((s) => s.source);
  const src = useStore((s) => s.srcProfile);
  const every = useStore((s) => s.houseEvery);
  const reading = useStore((s) => s.houseReading);
  const st = () => useStore.getState();
  const avg = houseAverage(songs);
  const fit = src ? houseFit(songs, src) : null;
  const picture = useMemo(() => {
    const a = houseAverage(songs);
    return a && matchPicture(a.bands, src?.bands ?? null, songs.length > 1 ? a.spread : null, src ? fitWeight(songs, a, src.bands) : undefined);
  }, [songs, src]);

  if (!source) return null;
  if (!avg || !picture) {
    return (
      <Ask name="Make your songs sound like one artist"
        action={reading ? <Reading at={reading} />
          : <button type="button" className="btn btn-lg btn-primary" onClick={() => void st().addHouseSongs()}>Choose your releases…</button>}>
        Pick up to {HOUSE_MAX} of your finished songs. J-Master measures what they have in common and brings every new song closer to it. Only the measurements are kept, on this computer.
      </Ask>
    );
  }
  return (
    <div className="cols wide-first">
      <div className="col">
        <MatchPlot picture={picture} gains={fit?.deltaGains ?? null} />
        <ul className="matchkey">
          <Key kind="to">{name}</Key>
          {songs.length > 1 && <Key kind="spread">How far your releases differ</Key>}
          <Key kind="src">Your song</Key><Key kind="change">What changes</Key>
        </ul>
        <div className="matchuse">
          <InOrOut kind="house" name={name} busy={!fit} onApply={() => void st().applyHouse()} />
          <dl className="facts">
            <Fact name="Their loudness" value={lufsText(avg.lufs)} />
            <Fact name="Width it suggests" value={fit ? pct(fit.suggestedWidth) : '…'} />
            <Fact name="This song is off by" value={src ? `${balanceDistance(avg, src.bands).toFixed(1)} dB` : '…'}
              title="How far its balance is from the average of your releases" />
          </dl>
        </div>
      </div>
      <div className="col">
        <header className="colhead">
          <HouseName />
          <button type="button" className="btn btn-sm btn-secondary" disabled={songs.length >= HOUSE_MAX || !!reading} onClick={() => void st().addHouseSongs()}
            title={songs.length >= HOUSE_MAX ? `It holds ${HOUSE_MAX} songs. Take one out to add another` : 'Or drop them here'}>Add songs…</button>
        </header>
        {reading && <Reading at={reading} />}
        <SongList songs={songs} />
        <Tick label="Do this for every new song" on={every} onChange={(on) => st().setHouseEvery(on)}
          title="Every song you open, and every song in a list or an album, gets its own curve. Loudness and width change only when you press the button" />
      </div>
    </div>
  );
}

/** What your sound is called, typed in place. */
function HouseName() {
  const name = useStore((s) => s.houseSound.name);
  const nameHouse = useStore((s) => s.nameHouse);
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef<string | null>(null);
  live.current = draft;
  // Leaving the tab with the name still being typed keeps it.
  useEffect(() => () => { if (live.current !== null) useStore.getState().nameHouse(live.current); }, []);
  const commit = () => { if (draft !== null) nameHouse(draft); setDraft(null); };
  return (
    <input
      type="text" className="housename" value={draft ?? name} maxLength={HOUSE_NAME_MAX} spellCheck={false}
      aria-label="Name of your sound" title="Click to rename"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); e.currentTarget.blur(); }
        else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); }
      }}
    />
  );
}

/** Releases being measured: which one, how far, and a way to leave it there. */
function Reading({ at }: { at: { done: number; total: number; name: string } }) {
  return (
    <div className="reading" role="status">
      <span className="cut" title={at.name}>Measuring {at.name}</span>
      <span className="num">{at.done + 1} of {at.total}</span>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => useStore.getState().stopHouseReading()} title="Leaves the rest out. What is in stays in">Stop</button>
      <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round(((at.done + 0.5) / at.total) * 100)}%` }} /></div>
    </div>
  );
}

function SongList({ songs }: { songs: HouseSong[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  const busy = useStore((s) => s.houseReading !== null);
  const avg = houseAverage(songs);
  // As they come in, the newest is in view.
  useEffect(() => {
    const el = listRef.current;
    if (el && busy) el.scrollTop = el.scrollHeight;
  }, [songs.length, busy]);

  const remove = (song: HouseSong, i: number, byKey: boolean) => {
    useStore.getState().removeHouseSong(song);
    // Its button went with it. From the keyboard the focus goes to the one in its place.
    if (byKey) requestAnimationFrame(() => {
      const left = listRef.current?.querySelectorAll<HTMLElement>('button');
      left?.[Math.min(i, left.length - 1)]?.focus();
    });
  };

  return (
    <ul className="releases" ref={listRef}>
      {songs.map((song, i) => {
        const far = avg && songs.length > 1 ? balanceDistance(avg, song.bands) : null;
        const odd = far !== null && far >= ODD_DB;
        return (
          // Two releases may share a name: their numbers tell them apart.
          <li key={`${song.name}:${song.lufs}:${song.bands[12]}`} title={far === null ? undefined : `Its balance is ${far.toFixed(1)} dB off the average`}>
            <span className="cut">{song.name}</span>
            {odd && <span className="note warn" title="Its balance is far from the others. Take it out if this isn’t the sound you are after">Sounds different</span>}
            <span className="num">{lufsText(song.lufs)}</span>
            <button type="button" className="tool square" aria-label={`Remove ${song.name}`} title="Remove from the list" onClick={(e) => remove(song, i, e.detail === 0)}>
              <Icon name="close" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── the picture ────────────────────────────────────────────────────────

const FONT = `12px 'IBM Plex Mono', monospace`;
/** Room at the foot of the plot for the frequency labels. */
const FOOT = 20;
/** The share of the rest that is the correction's own strip. */
const STRIP = 0.35;
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const SAID_HZ = [50, 200, 1000, 5000, 10000];

/**
 * Over a shared frequency axis: what the song is brought to in white, the
 * song itself in grey, how far the releases differ as a quiet band; under
 * them the correction in orange.
 */
function drawMatch(
  ctx: CanvasRenderingContext2D, w: number, h: number, pal: CanvasPalette, pic: MatchPicture, gains: readonly number[] | null,
): void {
  // Nothing to compare it with yet: no strip for what would change.
  const alone = pic.to.length === 0;
  const low = alone ? 0 : Math.round((h - FOOT) * STRIP);
  const split = h - FOOT - low;
  const mid = split + low / 2;
  const xOf = (hz: number) => (Math.log(hz / 20) / Math.log(1000)) * w;
  const yOf = (db: number) => ((pic.top - db) / (pic.top - pic.bottom)) * split;
  const yFix = (db: number) => mid - (db / 8) * (low / 2);
  const dbText = (db: number) => (db > 0 ? `+${db} dB` : db < 0 ? `−${-db} dB` : '0 dB');

  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.well;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = pal.hair;
  for (const hz of GRID_HZ) {
    ctx.globalAlpha = hz === 100 || hz === 1000 || hz === 10000 ? 1 : 0.5;
    ctx.fillRect(Math.round(xOf(hz)), 0, 1, h - FOOT);
  }
  const rules: number[] = [];
  for (let db = Math.ceil(pic.bottom / 6) * 6; db < pic.top; db += 6) rules.push(db);
  for (const db of rules) {
    ctx.globalAlpha = db === 0 ? 1 : 0.6;
    ctx.fillRect(0, Math.round(yOf(db)), w, 1);
  }
  for (const db of alone ? [] : [-6, 0, 6]) {
    ctx.globalAlpha = db === 0 ? 1 : 0.6;
    ctx.fillRect(0, Math.round(yFix(db)), w, 1);
  }
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = pal.spec;
  ctx.fillRect(0, Math.round(split), w, 1);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, split);
  ctx.clip();
  /** A line through the bands' centres, carried on flat to both edges. */
  const along = (v: readonly number[], back = false) => {
    const at: [number, number][] = [[0, v[0]], ...v.map((db, i): [number, number] => [((i + 0.5) / PROFILE_BANDS) * w, db]), [w, v[v.length - 1]]];
    if (back) at.reverse();
    at.forEach(([x, db], i) => (i === 0 && !back ? ctx.moveTo(x, yOf(db)) : ctx.lineTo(x, yOf(db))));
  };
  const { spread } = pic;
  if (spread) {
    ctx.beginPath();
    along(pic.to.map((v, i) => v + spread[i]));
    along(pic.to.map((v, i) => v - spread[i]), true);
    ctx.closePath();
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = pal.src;
    ctx.fill();
  }
  ctx.lineJoin = 'round';
  if (pic.src) {
    ctx.beginPath();
    along(pic.src);
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = pal.src;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  if (!alone) {
    ctx.beginPath();
    along(pic.to);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.text;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();

  if (gains) {
    const at = [[0, gains[0]], ...gains.map((g, i) => [xOf(MATCH_EQ_CENTERS[i]), g]), [w, gains[gains.length - 1]]];
    ctx.beginPath();
    ctx.moveTo(0, mid);
    for (const [x, g] of at) ctx.lineTo(x, yFix(g));
    ctx.lineTo(w, mid);
    ctx.closePath();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = pal.signal;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    at.forEach(([x, g], i) => (i === 0 ? ctx.moveTo(x, yFix(g)) : ctx.lineTo(x, yFix(g))));
    ctx.strokeStyle = pal.signal;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // A square mark on each band, as the equaliser draws its points.
    gains.forEach((g, i) => ctx.fillRect(Math.round(xOf(MATCH_EQ_CENTERS[i])) - 2, Math.round(yFix(g)) - 2, 4, 4));
  }

  ctx.globalAlpha = 1;
  ctx.font = FONT;
  ctx.fillStyle = pal.spec;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  /** A figure on its rule, on a backing of its own: the curves start here and would run through it. */
  const figure = (db: number, foot: number) => {
    const text = dbText(db);
    ctx.fillStyle = pal.well;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(3, foot - 14, ctx.measureText(text).width + 6, 14);
    ctx.globalAlpha = 1;
    ctx.fillStyle = pal.spec;
    ctx.fillText(text, 6, foot);
  };
  // Every second rule goes without where they are close.
  const every = yOf(0) - yOf(6) < 16 ? 12 : 6;
  for (const db of rules) if (db % every === 0 && yOf(db) > 16) figure(db, Math.round(yOf(db)) - 1);
  // The strip's own stand inside it. Its zero line goes without: the curve starts on it more often than not.
  if (!alone) { figure(-6, Math.round(yFix(-6)) - 1); figure(6, Math.round(yFix(6)) + 16); }
  ctx.textAlign = 'center';
  for (const hz of SAID_HZ) ctx.fillText(hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`, xOf(hz), h - 3);
}

function MatchPlot({ picture, gains }: { picture: MatchPicture; gains: readonly number[] | null }) {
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
      drawMatch(ctx, w, h, palette(), picture, gains);
    };
    draw();
    // Device pixels: a window that moves to a sharper screen redraws too.
    const ro = new ResizeObserver(draw);
    ro.observe(canvas, { box: 'device-pixel-content-box' });
    return () => ro.disconnect();
  }, [picture, gains, theme]);

  const said = gains
    ? `What changes: ${gains.map((g, i) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${Math.abs(g).toFixed(1)} dB at ${MATCH_EQ_CENTERS[i]} Hz`).join(', ')}`
    : 'What changes shows here once this song is measured';
  return <canvas className="matchplot" ref={canvasRef} role="img" aria-label={said} />;
}
