// Compare versions: up to six versions of one song, told apart by ear. They
// have letters instead of names, one clock and one loudness; the wave you
// hear is orange, the line across them is where you are, and each says what
// its checks make of it. What J-Master can't put right gets a note to paste
// back into the generator.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  canHear, consoleBusy, isKept, MAX_TAKES, takeKey, takesPlayer, useTakes, verdictOf, type Take,
} from '../state/takes';
import { ENDING_SEC, HOOK_SEC, startIn, type TakePlace } from '../audio/takes-player';
import { cutShort, STAMP, type TakeReport } from '../lib/take-verdict';
import { palette } from '../lib/palette';
import { timecode } from '../lib/wave-math';
import { Seg, Tick } from './Choice';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const PLACES: { id: TakePlace; label: string; title: string }[] = [
  { id: 'time', label: 'Same time', title: 'All of them at the same time of the song · S' },
  { id: 'hook', label: 'Loudest part', title: `Each at its own loudest part, ${HOOK_SEC} seconds of it over and over · H` },
  { id: 'end', label: 'Ending', title: `The last ${ENDING_SEC} seconds of each · N` },
];

function useTakeKeys(): void {
  useEffect(() => {
    // Space presses a button that Tab brought you to. One that was only
    // clicked has the focus too, and there Space is still the transport.
    let tabbed = false;
    const onPointer = () => { tabbed = false; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') { tabbed = true; return; }
      // Esc, ? and everything with Ctrl are the app's; under another sheet
      // (Search, the shortcuts) the keys are that sheet's.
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
  }, []);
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

/** A version's waveform as bars, on the time axis all of them share; outside `from`..`to` (of the version, 0 to 1) it is dimmed. */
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

/** What a row says was found: the worst of it, and how many more there are. */
function foundIn(r: TakeReport, short: boolean): string {
  const all = [...(short && r.note.length === 0 ? ['Much shorter than the longest'] : []), ...(r.worst ? [r.worst.says] : [])];
  const more = r.failed + (short ? 1 : 0) - 1;
  return all.length === 0 ? 'Nothing wrong' : more > 0 ? `${all[0]}, and ${more} more` : all[0];
}

function TakeRow({ t, span, headRef }: { t: Take; span: number; headRef: (el: HTMLElement | null) => void }) {
  const on = useTakes((s) => s.selected === t.id);
  const place = useTakes((s) => s.place);
  const revealed = useTakes((s) => s.revealed);
  // Tab stops at the version being heard, or at the first when there is none.
  const stop = useTakes((s) => (s.selected ?? s.takes.find(canHear)?.id) === t.id);
  const { select, seekTake, keep, kill, remove } = useTakes.getState();
  const verdict = verdictOf(t);
  const out = verdict === 'killed', kept = isKept(t);
  const ready = canHear(t);
  const start = startIn(place, t), length = place === 'hook' ? HOOK_SEC : ENDING_SEC;
  const word = t.report ? STAMP[t.report.verdict] : ready ? 'Checking' : t.status === 'reading' ? 'Opening' : 'Waiting';
  const short = ready && cutShort(t.durationSec, span);
  const found = t.report ? foundIn(t.report, short) : '';
  const all = [...(short ? [`Length: ${timecode(t.durationSec)}, the longest is ${timecode(span)}`] : []), ...(t.report?.found ?? [])];

  return (
    <div className={`take ${on ? 'on' : ''} ${out ? 'out' : ''}`} onClick={() => select(t.id)}>
      <button type="button" className="display tk-letter" role="radio" aria-checked={on} aria-disabled={!ready} tabIndex={stop ? 0 : -1}
        aria-label={`Version ${t.letter}${revealed ? `, ${t.name}` : ''}. ${word}. ${found}`}>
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
            <TakeWave wave={t.wave} share={t.durationSec / span} tone={on ? 'on' : out ? 'killed' : 'rest'}
              from={place === 'time' ? 0 : start / t.durationSec} to={place === 'time' ? 1 : (start + length) / t.durationSec} />
          ) : t.status === 'reading' && <div className="loadbar"><span /></div>}
          {ready && <i className="tk-head" ref={headRef} />}
        </div>
        <div className="tk-line">
          {revealed && <span className="tk-name cut" title={t.name}>{t.name}</span>}
          <span className="num">{ready ? timecode(t.durationSec) : ''}</span>
        </div>
      </div>
      <div className="tk-found" title={t.report && all.length > 0 ? all.join(' · ') : undefined}>
        <strong>{word}</strong>{found && <span>{found}</span>}
      </div>
      <div className="tk-say" role="group" aria-label={`Your say on version ${t.letter}`}>
        <button type="button" className={`btn btn-sm ${kept ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={kept} disabled={!ready}
          title={kept ? 'You keep it · click to take that back' : 'Keep it · K'}
          onClick={(e) => { e.stopPropagation(); keep(t.id); }}>{kept && <Icon name="check" size={14} />}Keep</button>
        <button type="button" className={`btn btn-sm ${out ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={out} disabled={!ready}
          title={out ? 'You ruled it out · click to take that back' : 'Rule it out · X'}
          onClick={(e) => { e.stopPropagation(); kill(t.id); }}>Rule out</button>
        <button type="button" className="tool square" aria-label={`Remove version ${t.letter}`} title="Remove it from the list"
          onClick={(e) => { e.stopPropagation(); remove(t.id); }}><Icon name="close" size={16} /></button>
      </div>
    </div>
  );
}

/** Fixes named beside the list; the rest are counted. */
const MAX_FIXES = 4;

/** Beside the list: what can be done for the version being heard. */
function TakeCard({ t, span }: { t: Take; span: number }) {
  const [copied, setCopied] = useState(false);
  const r = t.report;
  const note = r?.note.join('\n') ?? '';
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    if (await copyText(note)) setCopied(true);
    else useStore.getState().pushToast('Can’t copy that. Select the text and press Ctrl+C.', 'warn');
  };

  if (!r) return <p className="note">Checking version {t.letter}…</p>;
  const short = cutShort(t.durationSec, span);
  return (
    <>
      <h2>Version {t.letter}: {STAMP[r.verdict].toLowerCase()}</h2>
      {short && <p>At {timecode(t.durationSec)} it is much shorter than the longest version, so it may have been cut off.</p>}
      {note && (
        <section className="tk-note">
          <p>J-Master can’t put this right. Paste these lines into your generator and make the song again:</p>
          <pre>{note}</pre>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
        </section>
      )}
      {r.fixes.length > 0 ? (
        <section>
          <p>J-Master has a fix for {r.fixes.length === 1 ? 'this' : 'these'}:</p>
          <ul>
            {r.fixes.slice(0, MAX_FIXES).map((f) => <li key={f.what}>{f.what}</li>)}
            {r.fixes.length > MAX_FIXES && <li>{r.fixes.length - MAX_FIXES} more</li>}
          </ul>
        </section>
      ) : !note && (
        <p>{r.failed === 0 ? (short ? `Everything else is fine.` : `All ${r.ran} checks are fine. It is ready to master.`)
          : r.worst?.check === 'peaks' ? 'A few peaks were cut off before this file was made. Nothing brings them back, but a few are seldom heard.'
          : 'There is no fix for what the checks found. Listen for it, and decide by ear.'}</p>
      )}
    </>
  );
}

export function TakesSheet() {
  const open = useStore((s) => s.takesOpen);
  return open ? <Takes /> : null;
}

function Takes() {
  const { takes, selected, place, playing, revealed, moves } = useTakes();
  const { pick, toggle, setPlace, reveal, master, keptToBatch } = useTakes.getState();
  const dragging = useStore((s) => s.fileDrag !== null && (s.fileDrag.images < s.fileDrag.count || s.fileDrag.count === 0));
  const busy = useStore(consoleBusy);
  const heads = useRef(new Map<number, HTMLElement>());
  const clock = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useTakeKeys();
  const close = () => useStore.getState().openTakes(false);

  const at = takes.find((t) => t.id === selected) ?? null;
  const kept = takes.filter(isKept).length;
  const room = MAX_TAKES - takes.length;
  /** The time axis they share: the longest version fills it. */
  const span = Math.max(1, ...takes.filter(canHear).map((t) => t.durationSec));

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

  // Focus on a letter goes along when the keys choose another.
  useEffect(() => {
    if (document.activeElement?.getAttribute('role') !== 'radio') return;
    list.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, [selected]);

  if (takes.length === 0) {
    return (
      <Sheet title="Compare versions" className="takes" onClose={close}>
        <div className={`sheetdrop ${dragging ? 'over' : ''}`}>
          <h2>{dragging ? 'Drop them here' : 'Can’t choose between versions?'}</h2>
          <p>Add up to six versions of one song. They play in step and equally loud, with letters for names, so your ears choose and not the file names.</p>
          <button type="button" className="btn btn-accent btn-lg" onClick={() => void pick()}>Add versions</button>
          <span className="note">or drop them in this window</span>
        </div>
      </Sheet>
    );
  }

  const verdict = at && verdictOf(at);
  return (
    <Sheet title="Compare versions" lead="They play in step and equally loud. Click one to hear it, keep the ones you like and rule out the rest." className="takes" onClose={close}
      foot={(
        <>
          <button type="button" className="btn btn-ghost" onClick={() => useTakes.getState().clear()}>Remove all</button>
          <span className="grow" />
          {kept > 1 && (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={keptToBatch} title="They go into the list under Several songs">Master the {kept} you keep</button>
          )}
          {/* The way on, unless what it says of this one is to make it again. */}
          <button type="button" className={`btn ${verdict === 'back' ? 'btn-secondary' : 'btn-accent'}`} disabled={!at || verdict === 'killed' || busy} onClick={() => void master()}
            title="Opens it as your song">Master version {at?.letter ?? ''}</button>
        </>
      )}>
      <div className="tk-bar">
        <button type="button" className="playbtn" disabled={!at} onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause · Space' : 'Play them all in step · Space'}><Icon name={playing ? 'pause' : 'play'} /></button>
        <span className="num"><span ref={clock} /> <span className="of">/ {timecode(at?.durationSec ?? 0)}</span></span>
        <Seg label="Where to listen" value={place} onPick={setPlace} options={PLACES} />
        <span className="grow" />
        <Tick label="Show the names" on={revealed} onChange={reveal} title="Which file is which · R" />
        <button type="button" className="btn btn-secondary" disabled={room === 0} onClick={() => void pick()}
          title={room > 0 ? `Room for ${room} more. You can also drop them in` : 'Six is the most'}>Add versions</button>
      </div>
      <div className="tk-main">
        <div className="tk-rows" role="radiogroup" aria-label="Versions" ref={list}>
          {takes.map((t) => (
            <TakeRow key={t.id} t={t} span={span}
              headRef={(el) => { if (el) heads.current.set(t.id, el); else heads.current.delete(t.id); }} />
          ))}
          {dragging && <div className="tk-drop">{room > 0 ? `Drop to add, room for ${room} more` : 'Six is the most. Remove one first'}</div>}
        </div>
        <aside className="tk-side">{at ? <TakeCard key={at.id} t={at} span={span} /> : <p className="note">Opening the first one…</p>}</aside>
      </div>
      <div className="sr" role="status">
        {at ? `Version ${at.letter}${verdict ? `. ${STAMP[verdict]}${isKept(at) ? ', you keep it' : ''}` : ''}` : ''}
      </div>
    </Sheet>
  );
}
