// TAKES: versions of one song, told apart by ear. They have letters instead
// of names, one clock and one loudness; the wave you hear is orange, the
// line across them is where you are, and each take carries a stamp that
// says what to do with it. What no console can put right gets a note to
// paste back into the generator.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  canHear, commonLufs, consoleBusy, isKept, MAX_TAKES, takeKey, takesPlayer, useTakes, verdictOf, type Take,
} from '../state/takes';
import { ENDING_SEC, HOOK_SEC, startIn, type TakePlace } from '../audio/takes-player';
import { STAMP, type TakeReport } from '../lib/take-verdict';
import { lufsText } from '../lib/level-text';
import { palette } from '../lib/palette';
import { timecode } from '../lib/wave-math';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { Phrases } from './Phrases';
import '../styles/takes.css';

const PLACES: { id: TakePlace; name: string; title: string }[] = [
  { id: 'time', name: 'SAME TIME', title: 'Every take at the same time of the song · S' },
  { id: 'hook', name: 'HOOK', title: `Each take at its own loudest peak, ${HOOK_SEC} s of it, round and round · H` },
  { id: 'end', name: 'ENDING', title: `The last ${ENDING_SEC} s of each take · N` },
];

/** What the footer says each key does. */
const HINTS: [keys: string, does: string][] = [
  ['A - F', 'SWITCH'], ['SPACE', 'PLAY'], ['← →', '5 S'], ['S', 'SAME TIME'], ['H', 'HOOK'], ['N', 'ENDING'],
  ['K', 'KEEP'], ['X', 'KILL'], ['R', 'NAMES'], ['ESC', 'CLOSE'],
];

function useTakeKeys(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    // Space presses a button that Tab brought you to. One that was only
    // clicked has the focus too, and there Space is still the transport.
    let tabbed = false;
    const onPointer = () => { tabbed = false; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') { tabbed = true; return; }
      // Esc, ? and everything with Ctrl are the app's; under another sheet
      // (the palette, KEYS) the keys are that sheet's.
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || document.querySelectorAll('.scrim').length > 1) return;
      const el = e.target as HTMLElement;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable) return;
      if (e.code === 'Space' && tabbed && el.tagName === 'BUTTON' && el.closest('.takes')) return;
      const act = takeKey(e);
      if (!act) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat || e.code.startsWith('Arrow')) act();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [open]);
}

/** To the clipboard; false when the window won't have it. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* not allowed, or not in front: the older way */ }
  const before = document.activeElement as HTMLElement | null;
  const box = document.createElement('textarea');
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  before?.focus({ preventScroll: true });
  return ok;
}

/** A take's waveform as bars, on the time axis all of them share; outside `from`..`to` (of the take, 0 to 1) it is dimmed. */
function TakeWave({ wave, share, tone, from, to }: {
  wave: NonNullable<Take['wave']>; share: number; tone: 'on' | 'rest' | 'killed'; from: number; to: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (w === 0 || h === 0) return;
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d')!, pal = palette();
      g.fillStyle = tone === 'on' ? pal.signal : tone === 'killed' ? pal.bar : pal.src;
      // Whole device pixels, or the bars come out in different widths.
      const bar = Math.max(1, Math.round(2 * dpr)), step = bar + Math.max(1, Math.round(dpr));
      const n = wave.mins.length, bars = Math.max(1, Math.floor((w * share) / step));
      for (let i = 0; i < bars; i++) {
        const a = Math.floor((i * n) / bars), z = Math.max(a + 1, Math.floor(((i + 1) * n) / bars));
        let peak = 0;
        for (let k = a; k < z && k < n; k++) peak = Math.max(peak, wave.maxs[k], -wave.mins[k]);
        const at = (i + 0.5) / bars;
        g.globalAlpha = at >= from && at <= to ? 1 : 0.26;
        const half = Math.max(1, Math.round(Math.min(1, peak) * (h / 2 - 2 * dpr)));
        g.fillRect(i * step, Math.round(h / 2) - half, bar, half * 2);
      }
    };
    draw();
    // In device pixels: a move to a screen with another scale counts too.
    const size = new ResizeObserver(draw);
    size.observe(canvas, { box: 'device-pixel-content-box' });
    return () => size.disconnect();
  }, [wave, share, tone, from, to]);
  return <canvas ref={ref} aria-hidden="true" />;
}

/** What a row says about its take: the worst check and what it found, and how many more there are. */
function foundIn(r: TakeReport): { check: string; says: string } {
  if (!r.worst) return { check: `ALL ${r.ran} CHECKS`, says: 'PASS' };
  return { check: r.failed > 1 ? `${r.worst.check} · +${r.failed - 1}` : r.worst.check, says: r.worst.says };
}

function TakeRow({ t, span, headRef }: { t: Take; span: number; headRef: (el: HTMLElement | null) => void }) {
  const on = useTakes((s) => s.selected === t.id);
  const place = useTakes((s) => s.place);
  const revealed = useTakes((s) => s.revealed);
  // Tab stops at the take being heard, or at the first when there is none.
  const stop = useTakes((s) => (s.selected ?? s.takes.find(canHear)?.id) === t.id);
  const { select, seekTake, restamp, remove } = useTakes.getState();
  const verdict = verdictOf(t);
  const found = t.report && foundIn(t.report);
  const ready = canHear(t);
  const start = startIn(place, t), length = place === 'hook' ? HOOK_SEC : ENDING_SEC;
  const word = verdict ? STAMP[verdict] : ready ? 'CHECKING' : t.status === 'reading' ? 'READING' : 'WAITING';

  return (
    <div className={`take ${on ? 'on' : ''} ${verdict === 'killed' ? 'killed' : ''}`} onClick={() => select(t.id)}>
      <button className="display tk-letter" role="radio" aria-checked={on} aria-disabled={!ready} tabIndex={stop ? 0 : -1}
        aria-label={`Take ${t.letter}${revealed ? `, ${t.name}` : ''}. ${found ? `${found.check}: ${found.says}` : word}`}>
        {t.letter}
      </button>
      <div className="tk-track">
        <div className="tk-wave"
          onPointerDown={(e) => {
            if (e.button !== 0 || !ready) return;
            const box = e.currentTarget.getBoundingClientRect();
            seekTake(t.id, ((e.clientX - box.left) / box.width) * span);
          }}>
          {t.wave ? (
            <TakeWave wave={t.wave} share={t.durationSec / span} tone={on ? 'on' : verdict === 'killed' ? 'killed' : 'rest'}
              from={place === 'time' ? 0 : start / t.durationSec} to={place === 'time' ? 1 : (start + length) / t.durationSec} />
          ) : t.status === 'reading' && <div className="loadbar"><span /></div>}
          {ready && <i className="tk-head" ref={headRef} />}
        </div>
        <div className="tk-line">
          {ready && <span>{timecode(t.durationSec)}</span>}
          {revealed && <span className="tk-name" title={t.name}>{t.name}</span>}
        </div>
      </div>
      <div className="tk-found" title={t.report && t.report.failed > 0
        ? `${t.report.failed} of ${t.report.ran} checks found something · ${t.report.found.join(' · ')}` : undefined}>
        {found && <><span className="spec">{found.check}</span><span className="tk-says">{found.says}</span></>}
      </div>
      <div className="tk-stamp">
        <button className={`stamp ${verdict ?? 'wait'}`} disabled={!verdict}
          onClick={(e) => { e.stopPropagation(); restamp(t.id); }}
          aria-label={`${word}, take ${t.letter}${t.mine ? ', your call' : ''}`}
          title={!verdict ? undefined
            : t.mine ? `Your call${t.report ? ` · the checks said ${STAMP[t.report.verdict]}` : ''} · click for the next stamp`
            : 'What the checks make of it · click to change it'}>
          {word}
        </button>
        {t.mine && <span className="tk-mine" aria-hidden="true">{isKept(t) ? 'KEPT' : 'YOUR CALL'}</span>}
      </div>
      <button className="tk-x" onClick={(e) => { e.stopPropagation(); remove(t.id); }}
        aria-label={`Remove take ${t.letter}`} title={`Remove take ${t.letter}`}>×</button>
    </div>
  );
}

/** Fixes named beside the list; fewer under a note, which matters more. */
const MAX_FIXES = 4, MAX_FIXES_NOTED = 2;

/** Beside the list: what can be done for the take being heard. */
function TakeCard({ t }: { t: Take }) {
  const [copied, setCopied] = useState<string | null>(null);
  const r = t.report;
  const note = r?.note.join('\n') ?? '';
  const shown = r?.fixes.slice(0, note ? MAX_FIXES_NOTED : MAX_FIXES) ?? [];
  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    if (await copyText(note)) setCopied(note);
    else useStore.getState().pushToast('COULDN’T COPY · SELECT THE NOTE AND PRESS CTRL+C', 'warn');
  };

  if (!r) return <div className="tk-card"><span className="spec">CHECKING TAKE {t.letter}…</span></div>;
  return (
    <>
      {note && (
        <section className="tk-note" aria-label={`Note to the band, take ${t.letter}`}>
          <div className="tk-notehead">NOTE TO THE BAND · {t.letter}</div>
          {r.note.map((line) => <p className="tk-direction" key={line}>{line}</p>)}
          <p>Paste it into your generator and roll again.</p>
          <button className="tk-copy" onClick={() => void copy()}>{copied === note ? 'COPIED' : 'COPY'}</button>
        </section>
      )}
      {shown.length > 0 ? (
        <section className="tk-card" aria-label={`What the console offers, take ${t.letter}`}>
          <span className="spec">THE CONSOLE OFFERS · {t.letter}</span>
          {shown.map((f, i) => (
            <div className="tk-fix" key={i}><span>{f.what}</span><b>{f.how}</b></div>
          ))}
          {r.fixes.length > shown.length && (
            <div className="tk-fix"><span>+{r.fixes.length - shown.length} MORE IN ITS CHECK SHEET</span></div>
          )}
        </section>
      ) : !note && (
        <section className="tk-card">
          <span className="spec">NOTHING TO FIX · {t.letter}</span>
          <p>{t.mine === 'back' ? 'You sent this one back. The checks found nothing a new roll has to change, so there is no note for it.'
            : r.failed === 0 ? `All ${r.ran} checks pass. It is ready for the console.`
            : r.worst?.check === 'PEAKS' ? 'A few peaks were clipped before this file was made. Nothing brings them back, and a few seldom matter.'
            : 'The console has no fix for what the checks found. Listen for it, and decide by ear.'}</p>
        </section>
      )}
    </>
  );
}

export function TakesSheet() {
  const open = useStore((s) => s.takesOpen);
  const sheetRef = useSheetFocus<HTMLDivElement>(open);
  useTakeKeys(open);
  if (!open) return null;
  const close = () => useStore.getState().openTakes(false);
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="dialog frame takes" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef} aria-label="Takes">
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>
        <Takes close={close} />
      </div>
    </div>
  );
}

function Takes({ close }: { close: () => void }) {
  const { takes, selected, place, playing, revealed, moves } = useTakes();
  const { pick, clear, toggle, setPlace, reveal, master, keptToBatch } = useTakes.getState();
  const dragging = useStore((s) => s.fileDrag !== null && (s.fileDrag.images < s.fileDrag.count || s.fileDrag.count === 0));
  const busy = useStore(consoleBusy);
  const heads = useRef(new Map<number, HTMLElement>());
  const clock = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const ready = takes.filter(canHear);
  const at = takes.find((t) => t.id === selected) ?? null;
  const common = commonLufs(ready);
  const kept = takes.filter(isKept).length;
  const room = MAX_TAKES - takes.length;
  /** The time axis they share: the longest take fills it. */
  const span = Math.max(1, ...ready.map((t) => t.durationSec));

  // The playheads and the clock follow the audio, not React.
  useEffect(() => {
    let frame = 0;
    const paint = () => {
      const now = takesPlayer.heard();
      for (const t of takes) {
        const el = heads.current.get(t.id);
        if (el) el.style.transform = `translateX(${(((startIn(place, t) + now) / span) * 100).toFixed(3)}%)`;
      }
      if (clock.current) clock.current.textContent = timecode(at ? Math.min(at.durationSec, startIn(place, at) + now) : 0, 1);
    };
    const run = () => { paint(); frame = requestAnimationFrame(run); };
    if (playing) run(); else paint();
    return () => cancelAnimationFrame(frame);
  }, [takes, at, place, playing, span, moves]);

  // Focus on a take's letter goes along when the keys choose another.
  useEffect(() => {
    if (document.activeElement?.getAttribute('role') !== 'radio') return;
    list.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, [selected]);

  const head = (
    <div>
      <div className="display dtitle">Takes</div>
      <div className="spec dsub">
        <Phrases text={[
          takes.length > 0 ? `${takes.length} VERSION${takes.length > 1 ? 'S' : ''}` : 'SAME SPOT · SAME LOUDNESS',
          revealed ? 'NAMES SHOWN' : 'NAMES HIDDEN',
          ...(ready.length > 1 && common !== null ? [`ALL AT ${lufsText(common)}`] : []),
        ].join(' · ')} />
      </div>
    </div>
  );

  if (takes.length === 0) {
    return (
      <>
        {head}
        <div className={`tk-empty ${dragging ? 'over' : ''}`}>
          <div className="display">{dragging ? 'Drop to compare' : 'Can’t choose'}<span>{dragging ? '.' : '?'}</span></div>
          <p>
            Drop up to six versions of one song here. They get letters in a shuffled order and play in step
            at one loudness, so your ears choose and not the file names. Keep or kill each one with a key.
          </p>
          <button className="btn btn-accent" onClick={() => void pick()}>ADD TAKES →</button>
        </div>
        <div className="tk-foot"><span className="grow" /><button className="btn btn-secondary" onClick={close}>CLOSE</button></div>
      </>
    );
  }

  const verdict = at && verdictOf(at);
  return (
    <>
      {head}

      <div className="tk-bar">
        <div className="transport">
          <button className={playing ? 'play-on' : ''} disabled={!at} onClick={toggle}
            aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause · Space' : 'Play them all in step · Space'}>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path d={playing ? 'M2.5 2h4v12h-4zM9.5 2h4v12h-4z' : 'M3 1.5v13L14.5 8z'} fill="currentColor" />
            </svg>
          </button>
        </div>
        <div className="timecode"><span ref={clock} /> <span className="total">/ {timecode(at?.durationSec ?? 0)}</span></div>
        <div className="wseg pick" role="group" aria-label="Where to listen">
          {PLACES.map((p) => (
            <button key={p.id} className={place === p.id ? 'on' : ''} aria-pressed={place === p.id}
              onClick={() => setPlace(p.id)} title={p.title}>{p.name}</button>
          ))}
        </div>
        <span className="grow" />
        <button className={`btn btn-sm btn-toggle ${revealed ? 'on' : ''}`} aria-pressed={revealed} onClick={reveal}
          title={revealed ? 'Letters only again · R' : 'Show which file is which · R'}>
          <span className={`lamp ${revealed ? 'signal' : ''}`} />
          REVEAL NAMES
        </button>
        <button className="btn btn-sm btn-secondary" disabled={room === 0} onClick={() => void pick()}
          title={room > 0 ? `Room for ${room} more · or drop them here` : 'Six is all it holds'}>ADD TAKES</button>
        <button className="btn btn-sm btn-ghost" onClick={clear} title="Take them all out">CLEAR</button>
      </div>

      <div className="tk-main">
        <div className="tk-rows" role="radiogroup" aria-label="Takes" ref={list}>
          {takes.map((t) => (
            <TakeRow key={t.id} t={t} span={span}
              headRef={(el) => { if (el) heads.current.set(t.id, el); else heads.current.delete(t.id); }} />
          ))}
          {dragging && (
            <div className="tk-drop"><span className="spec">
              {room > 0 ? `DROP TO ADD · ROOM FOR ${room} MORE` : 'SIX IS ALL IT HOLDS · REMOVE ONE FIRST'}
            </span></div>
          )}
        </div>
        <div className="tk-side">
          {at ? <TakeCard key={at.id} t={at} /> : <div className="tk-card"><span className="spec">READING THE FIRST TAKE…</span></div>}
        </div>
      </div>

      <div className="tk-foot">
        <div className="spec tk-keys">
          {HINTS.map(([keys, does]) => <span className="nw" key={keys}><kbd>{keys}</kbd> {does}</span>)}
        </div>
        <div className="tk-acts">
          <button className="btn btn-secondary" onClick={close}>CLOSE</button>
          <button className="btn btn-secondary" disabled={kept === 0 || busy} onClick={keptToBatch}
            title={kept > 0 ? 'Queue every take you kept, to master them all' : 'Keep a take first · K'}>
            {kept > 0 ? `${kept} ` : ''}KEPT → BATCH
          </button>
          <button className="btn btn-accent" disabled={!at || verdict === 'killed' || busy} onClick={() => void master()}
            title="Open it in the console, as any file">MASTER TAKE {at?.letter ?? ''} →</button>
        </div>
      </div>

      <div className="tk-said" role="status">
        {at ? `Take ${at.letter}${verdict ? `. ${STAMP[verdict].toLowerCase()}${isKept(at) ? ', kept' : ''}` : ''}` : ''}
      </div>
    </>
  );
}
