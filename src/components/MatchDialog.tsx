// MATCH: bring this master to a sound you trust. ONE TRACK takes a single
// reference; HOUSE SOUND takes what your own releases have in common. Both
// measure tonal balance, loudness and width, and offer a curve capped at
// ±6 dB with the target and the width that go with it. The balance is all
// that is copied: what is played, and how it was mixed, stays the song's.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, houseNote, type BatchItem } from '../state/store';
import { MATCH_EQ_CENTERS } from '../audio/dsp/params';
import {
  HOUSE_MAX, HOUSE_NAME_MAX, PROFILE_BANDS, balanceDistance, fitWeight, houseAverage, houseFit, matchPicture,
  type HouseSong, type MatchPicture,
} from '../lib/house-sound';
import { lufsText } from '../lib/level-text';
import { palette, type CanvasPalette } from '../lib/palette';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { WELL_FONT } from './meters/book';
import { Phrases } from './Phrases';
import '../styles/match.css';

/** This far from the rest (dB), a release is worth a second look: the house leans its way. */
const ODD_DB = 5;

// ── the picture ────────────────────────────────────────────────────────

/** Room at the foot of the plot for the frequency labels. */
const FOOT = 15;
/** The share of the rest that is the correction's own strip. */
const STRIP = 0.35;
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];

/**
 * Over a shared frequency axis: what the track is brought to in white, the
 * track itself in grey, how far the releases differ as a quiet band; under
 * them the correction in orange. `strip` is false while there is no track to
 * correct: the house then has the whole height.
 */
function drawMatch(
  ctx: CanvasRenderingContext2D, w: number, h: number, pal: CanvasPalette, pic: MatchPicture,
  gains: readonly number[] | null, strip: boolean,
): void {
  const low = strip ? Math.round((h - FOOT) * STRIP) : 0;
  const split = h - FOOT - low;
  const mid = split + low / 2;
  const xOf = (hz: number) => (Math.log(hz / 20) / Math.log(1000)) * w;
  const yOf = (db: number) => ((pic.top - db) / (pic.top - pic.bottom)) * split;
  const yFix = (db: number) => mid - (db / 8) * (low / 2);
  const dbText = (db: number) => (db > 0 ? `+${db}` : db < 0 ? `−${-db}` : '0 dB');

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
  if (strip) {
    for (const db of [-6, 0, 6]) {
      ctx.globalAlpha = db === 0 ? 1 : 0.6;
      ctx.fillRect(0, Math.round(yFix(db)), w, 1);
    }
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = pal.spec;
    ctx.fillRect(0, Math.round(split), w, 1);
  }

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
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.beginPath();
  along(pic.to);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = pal.text;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  if (strip && gains) {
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
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // A square mark on each band, as the advanced EQ draws its nodes.
    gains.forEach((g, i) => ctx.fillRect(Math.round(xOf(MATCH_EQ_CENTERS[i])) - 2, Math.round(yFix(g)) - 2, 4, 4));
  }

  ctx.globalAlpha = 1;
  ctx.font = WELL_FONT;
  ctx.fillStyle = pal.spec;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  // Every second rule goes without where they are close, and one that would run into the strip's own.
  const every = yOf(0) - yOf(6) < 13 ? 12 : 6;
  const foot = strip ? yFix(6) - 11 : h;
  for (const db of rules) if (db % every === 0 && yOf(db) > 12 && yOf(db) <= foot) ctx.fillText(dbText(db), 5, Math.round(yOf(db)) - 1);
  // Its zero line goes without: the curve starts on it more often than not.
  if (strip) for (const db of [-6, 6]) ctx.fillText(dbText(db), 5, Math.round(yFix(db)) - 1);
  ctx.textAlign = 'center';
  for (const hz of GRID_HZ) ctx.fillText(hz >= 1000 ? `${hz / 1000}K` : `${hz}`, xOf(hz), h - 2);
}

function MatchPlot({ picture, gains, children }: {
  picture: MatchPicture; gains: readonly number[] | null; children: ReactNode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useStore((s) => s.theme);
  const hasTrack = useStore((s) => s.source !== null);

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
      drawMatch(ctx, w, h, palette(), picture, gains, hasTrack);
    };
    draw();
    // Device pixels: a window that moves to a sharper screen redraws too.
    const ro = new ResizeObserver(draw);
    ro.observe(canvas, { box: 'device-pixel-content-box' });
    return () => ro.disconnect();
  }, [picture, gains, theme, hasTrack]);

  const said = gains
    ? `The correction: ${gains.map((g, i) => `${g > 0 ? '+' : ''}${g.toFixed(1)} dB at ${MATCH_EQ_CENTERS[i]} Hz`).join(', ')}`
    : hasTrack ? 'The correction shows here once this track is measured'
    : 'The average balance of the releases';
  return (
    <div className="mwell">
      <div className="mlegend">{children}</div>
      <canvas ref={canvasRef} role="img" aria-label={said} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <span className="spec">{label}</span>
      <span className="leader" />
      <span className="spec-value">{children}</span>
    </div>
  );
}

// ── one track ──────────────────────────────────────────────────────────

function TrackSide() {
  const source = useStore((s) => s.source);
  const matchRef = useStore((s) => s.matchRef);
  const src = useStore((s) => s.srcProfile);
  const bands = matchRef?.bands;
  const picture = useMemo(() => (bands ? matchPicture(bands, src?.bands ?? null) : null), [bands, src]);

  if (!source) return null;
  if (!matchRef || !picture) {
    return (
      <div className="spec" style={{ padding: '8px 0', whiteSpace: 'normal' }}>
        LOAD OR DROP A REFERENCE TRACK. ITS TONAL BALANCE, LOUDNESS AND WIDTH ARE
        MEASURED AGAINST {source.name.toUpperCase()}.
      </div>
    );
  }
  return (
    <>
      <div className="statgrid">
        <div className="row">
          <span className="spec">REFERENCE</span>
          <span className="leader" />
          <span className="spec-value mcut" title={matchRef.name}>{matchRef.name}</span>
        </div>
        <Row label="LOUDNESS">REF {lufsText(matchRef.lufs)} · SRC {lufsText(source.lufs)}</Row>
        <Row label="WIDTH SUGGESTION">{Math.round(matchRef.suggestedWidth * 100)}%</Row>
      </div>
      <MatchPlot picture={picture} gains={matchRef.deltaGains}>
        <span className="spec"><i />THE REFERENCE</span>
        <span className="spec"><i className="src" />THIS TRACK</span>
        <span className="spec"><i className="fix" />THE CORRECTION</span>
      </MatchPlot>
    </>
  );
}

// ── the house ──────────────────────────────────────────────────────────

/** The house's name, typed in place. */
function HouseName() {
  const name = useStore((s) => s.houseSound.name);
  const nameHouse = useStore((s) => s.nameHouse);
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef<string | null>(null);
  live.current = draft;
  // A click outside the sheet closes it with the name still being typed.
  useEffect(() => () => { if (live.current !== null) useStore.getState().nameHouse(live.current); }, []);
  const commit = () => { if (draft !== null) nameHouse(draft); setDraft(null); };
  return (
    <input
      type="text" className="mhouse" value={draft ?? name} maxLength={HOUSE_NAME_MAX} spellCheck={false}
      aria-label="Name of your house sound" title="Name it: your label, your project, your sound"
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
    <div className="mreading">
      <div className="mrow">
        <span className="spec" role="status">MEASURING {at.done + 1} OF {at.total}</span>
        <span className="spec mcut" title={at.name}>{at.name}</span>
        <button className="mstop" onClick={() => useStore.getState().stopHouseReading()} title="Leave the rest · what is in stays in">STOP</button>
      </div>
      <div className="mbar"><i style={{ width: `${Math.round(((at.done + 0.5) / at.total) * 100)}%` }} /></div>
    </div>
  );
}

function SongList({ songs, reading }: { songs: HouseSong[]; reading: { done: number; total: number; name: string } | null }) {
  const listRef = useRef<HTMLDivElement>(null);
  const avg = houseAverage(songs);
  // As they come in, the newest is in view.
  const busy = reading !== null;
  useEffect(() => {
    const el = listRef.current;
    if (el && busy) el.scrollTop = el.scrollHeight;
  }, [songs.length, busy]);

  const remove = (song: HouseSong, i: number, byKey: boolean) => {
    useStore.getState().removeHouseSong(song);
    // The button went with its row. From the keyboard, the focus goes to the
    // one in its place; from the mouse to the sheet, or the next Space (play)
    // would take out another.
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const left = list.querySelectorAll<HTMLElement>('.mremove');
      const to = byKey ? left[Math.min(i, left.length - 1)] : list.closest<HTMLElement>('.dialog');
      to?.focus({ preventScroll: true });
    });
  };

  return (
    <div>
      {reading ? <Reading at={reading} /> : (
        <div className="boxlabel mlabel">
          <span className="spec">{songs.length} OF {HOUSE_MAX} RELEASES</span>
          <span className="spec">{songs.length > 1 ? 'LOUDNESS · OFF THE AVERAGE' : 'LOUDNESS'}</span>
        </div>
      )}
      <div className="mlist" ref={listRef}>
        {songs.map((song, i) => {
          const far = avg && songs.length > 1 ? balanceDistance(avg, song.bands) : null;
          const odd = far !== null && far >= ODD_DB;
          return (
            // Two releases may share a name: their numbers tell them apart.
            <div className="msong" key={`${song.name}:${song.lufs}:${song.bands[12]}`}>
              <span className="mname" title={song.name}>{song.name}</span>
              <span className="spec-value mlufs">{lufsText(song.lufs)}</span>
              <span
                className={`spec-value moff ${odd ? 'odd' : ''}`}
                title={odd ? 'Its balance is far from the others · take it out if this isn\'t the sound you are after' : undefined}
              >
                {far === null ? '' : `${far.toFixed(1)} dB`}
              </span>
              <button className="mremove" aria-label={`Take ${song.name} out of the house sound`}
                title="Take it out of the house sound" onClick={(e) => remove(song, i, e.detail === 0)}>×</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HouseSide() {
  const { name, songs } = useStore((s) => s.houseSound);
  const source = useStore((s) => s.source);
  const src = useStore((s) => s.srcProfile);
  const every = useStore((s) => s.houseEvery);
  const reading = useStore((s) => s.houseReading);
  const addHouseSongs = useStore((s) => s.addHouseSongs);
  const avg = houseAverage(songs);
  const fit = src ? houseFit(songs, src) : null;
  const picture = useMemo(() => {
    const a = houseAverage(songs);
    return a && matchPicture(a.bands, src?.bands ?? null, songs.length > 1 ? a.spread : null, src ? fitWeight(songs, a, src.bands) : undefined);
  }, [songs, src]);

  if (!avg || !picture) {
    return (
      <div className="mfeed">
        {reading ? <Reading at={reading} /> : (
          <>
            <div className="spec">FEED IT YOUR BEST RELEASES</div>
            <p className="mnote">
              Pick 1 to {HOUSE_MAX} finished songs, or drop them here. Each is measured once: its balance, its loudness, its
              width. J-Master keeps those numbers and the file name, on this PC only, and lets the audio go.
            </p>
            <p className="mnote">
              A new track then gets its own curve toward what they have in common, and less of it where they differ
              from each other. It copies the balance, not the arrangement: what is played, and how it was mixed, stays as it is.
            </p>
            <button className="btn btn-accent" onClick={() => void addHouseSongs()}>ADD RELEASES…</button>
          </>
        )}
      </div>
    );
  }

  const offs = songs.length > 1 ? songs.map((s) => balanceDistance(avg, s.bands)) : [];
  const measuring = 'MEASURING THIS TRACK…';
  return (
    <>
      <div className="mrow">
        <span className="spec">NAME</span>
        <HouseName />
        <button className="btn btn-sm btn-secondary" disabled={songs.length >= HOUSE_MAX}
          title={songs.length >= HOUSE_MAX ? `It holds ${HOUSE_MAX} · take one out to add another` : 'Or drop them on this sheet'}
          onClick={() => void addHouseSongs()}>
          ADD RELEASES…
        </button>
      </div>
      <MatchPlot picture={picture} gains={fit?.deltaGains ?? null}>
        <span className="spec"><i />{name}</span>
        {songs.length > 1 && <span className="spec"><i className="spread" />HOW FAR THEY DIFFER</span>}
        {source && <span className="spec"><i className="src" />THIS TRACK</span>}
        {source && <span className="spec"><i className="fix" />THE CORRECTION</span>}
      </MatchPlot>
      <div className="statgrid">
        <Row label="LOUDNESS">HOUSE {lufsText(avg.lufs)}{source ? ` · SRC ${lufsText(source.lufs)}` : ''}</Row>
        {source && <Row label="WIDTH SUGGESTION">{fit ? `${Math.round(fit.suggestedWidth * 100)}%` : measuring}</Row>}
        {source && (
          <Row label="THIS TRACK'S BALANCE">
            {src ? `${balanceDistance(avg, src.bands).toFixed(1)} dB OFF` : measuring}
            {src && offs.length > 0 ? ` · YOUR RELEASES ${Math.min(...offs).toFixed(1)} TO ${Math.max(...offs).toFixed(1)}` : ''}
          </Row>
        )}
      </div>
      <SongList songs={songs} reading={reading} />
      <div className="mevery">
        <button className={`btn btn-sm btn-toggle ${every ? 'on' : ''}`} aria-pressed={every}
          onClick={() => useStore.getState().setHouseEvery(!every)}>
          <span className={`lamp ${every ? 'signal' : ''}`} />
          EVERY NEW TRACK
        </button>
        <p className="mnote">
          Each track you load, and every track in BATCH and ALBUM, takes its own curve by itself. The loudness target and the
          width follow only when you press APPLY.
        </p>
      </div>
    </>
  );
}

/** In a queue's row: this track goes out fitted to the house sound. */
export function HouseChip({ item }: { item: BatchItem }) {
  const note = useStore((s) => houseNote(s, item));
  const name = useStore((s) => s.houseSound.name);
  if (!note) return null;
  return (
    <span className={`hchip ${note}`}
      title={note === 'fitted' ? `Goes out with its own curve from ${name}` : `Takes its own curve from ${name} once it is measured`}>
      HOUSE
    </span>
  );
}

// ── the sheet ──────────────────────────────────────────────────────────

export function MatchDialog() {
  const open = useStore((s) => s.matchOpen);
  const mode = useStore((s) => s.matchMode);
  const source = useStore((s) => s.source);
  const loading = useStore((s) => s.matchLoading);
  const hasRef = useStore((s) => s.matchRef !== null);
  const hasHouse = useStore((s) => s.houseSound.songs.length > 0);
  const full = useStore((s) => s.houseSound.songs.length >= HOUSE_MAX);
  const houseName = useStore((s) => s.houseSound.name);
  const reading = useStore((s) => s.houseReading !== null);
  const active = useStore((s) => s.matchEqGains.length > 0);
  const openMatch = useStore((s) => s.openMatch);
  const setMatchMode = useStore((s) => s.setMatchMode);
  const loadReference = useStore((s) => s.loadReference);
  const applyMatch = useStore((s) => s.applyMatch);
  const applyHouse = useStore((s) => s.applyHouse);
  const clearMatch = useStore((s) => s.clearMatch);
  /** Songs a drag holds over the window. */
  const over = useStore((s) => (s.fileDrag ? s.fileDrag.count - s.fileDrag.images : 0));
  const sheetRef = useSheetFocus<HTMLDivElement>(open);

  // What had the focus can go with what it belonged to (ADD RELEASES in an
  // empty house, the last release's ×): the sheet takes it.
  useEffect(() => {
    if (open && document.activeElement === document.body) sheetRef.current?.focus({ preventScroll: true });
  }, [open, mode, hasHouse, reading, active, sheetRef]);

  if (!open) return null;

  const house = mode === 'house';
  const ready = house ? hasHouse : hasRef;
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !loading) openMatch(false); }}>
      <div className="dialog frame" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef}
        aria-label={house ? 'House sound' : 'Reference match'} style={{ width: 620 }}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div>
          <div className="mhead">
            <div className="display dtitle">{house ? 'House sound' : 'Reference match'}</div>
            <span className="seg" role="group" aria-label="Match to">
              <button className={house ? '' : 'on'} aria-pressed={!house} disabled={!source}
                title={source ? 'One reference track you trust' : 'Load a track first'}
                onClick={() => setMatchMode('track')}>
                ONE TRACK{hasRef && <span className="seglamp" aria-label="loaded" />}
              </button>
              <button className={house ? 'on' : ''} aria-pressed={house} disabled={loading}
                title="What your own releases have in common"
                onClick={() => setMatchMode('house')}>
                HOUSE SOUND{hasHouse && <span className="seglamp" aria-label="has releases in it" />}
              </button>
            </span>
          </div>
          <div className="spec dsub">
            <Phrases text={house
              ? 'BRINGS THIS MASTER TO YOUR OWN RELEASES · THEIR BALANCE, NOT THEIR ARRANGEMENT · ±6 DB CAP'
              : 'SHAPE THIS MASTER TOWARD A TRACK YOU TRUST · ±6 DB CAP'} />
          </div>
        </div>

        {house ? <HouseSide /> : <TrackSide />}

        <div className="drow" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {!house && (
              <button className="btn btn-secondary" disabled={loading} onClick={() => void loadReference()}>
                {loading ? 'ANALYSING…' : hasRef ? 'CHANGE REFERENCE' : 'LOAD REFERENCE'}
              </button>
            )}
            {active && (
              <button className="btn btn-ghost" onClick={clearMatch}>CLEAR MATCH</button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary" disabled={loading} onClick={() => openMatch(false)}>CLOSE</button>
            {ready && (
              <button className="btn btn-accent" disabled={loading || !source} title={source ? undefined : 'Load a track first'}
                onClick={() => { if (house) void applyHouse(); else applyMatch(); }}>
                APPLY MATCH →
              </button>
            )}
          </div>
        </div>

        {over > 0 && !loading && (
          <div className="mveil" aria-hidden="true">
            <div className="dropband">
              <span className="spec">
                {!house && over === 1 ? 'DROP TO USE AS THE REFERENCE'
                  : full ? `${houseName} HOLDS ${HOUSE_MAX} RELEASES · TAKE ONE OUT FIRST`
                  : `DROP TO ADD ${over === 1 ? 'IT' : `ALL ${over}`} TO ${house ? houseName : 'YOUR HOUSE SOUND'}`}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
