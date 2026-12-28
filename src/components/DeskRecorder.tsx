// The recorder of Vocals, drums, bass: the microphone, how loud it is, a count
// before you come in, and Record. The recording itself is state/desk.ts.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { mmss } from '../lib/tempo-text';
import type { DeskState } from '../state/desk';
import { Tick } from './Choice';
import { Icon } from './Icon';

const FAULT: Record<NonNullable<DeskState['deskInputFault']>, string> = {
  blocked: 'Windows keeps desktop apps from using the microphone.',
  none: 'No microphone found. Plug one in and try again.',
  busy: 'The microphone won’t open. Another app may be using it.',
};

export function DeskRecorder() {
  const roll = useStore((s) => s.deskRolling);
  const input = useStore((s) => s.deskInput);
  const countIn = useStore((s) => s.deskCountIn);
  const pulse = useStore((s) => !!s.tempo && s.tempo.bpm > 0);
  const refreshMics = useStore((s) => s.refreshMics);
  const { beat, sec } = useRoll(roll);
  const st = () => useStore.getState();

  // One that is plugged in now is in the list now.
  useEffect(() => {
    const md = navigator.mediaDevices;
    void refreshMics();
    const onChange = () => void refreshMics();
    md?.addEventListener?.('devicechange', onChange);
    return () => md?.removeEventListener?.('devicechange', onChange);
  }, [refreshMics]);

  const taking = roll?.kind === 'take', timing = roll?.kind === 'timing', counting = taking && beat >= 0;
  return (
    <div className={`recorder ${roll ? 'rolling' : ''}`} role="group" aria-label="Recorder">
      <button type="button" className={`btn btn-lg btn-secondary recbtn ${taking ? 'on' : ''} ${taking && !counting ? 'rolling' : ''}`} aria-pressed={taking} disabled={timing}
        title={taking ? 'Stop · S or Space' : 'Records over the song from where the playhead stands. With a loop on, every round is a recording of its own · S'}
        onClick={() => void st().recordTake()}>
        {counting && roll.counts.length > 0 ? (
          <span className="beats" aria-label={`Count ${beat}`}>
            {roll.counts.map((_, i) => <b key={i} className={i + 1 === beat ? 'now' : i + 1 < beat ? 'gone' : ''}>{i + 1}</b>)}
          </span>
        ) : (
          <><Icon name={taking ? 'stop' : 'record'} size={18} />{timing ? 'Six clicks…' : counting ? 'Get ready…' : taking ? <>Stop<span className="num">{mmss(sec)}</span></> : 'Record'}</>
        )}
      </button>
      <Microphone />
      <div className="recopts">
        <Tick label="Count me in" on={countIn} disabled={!!roll} onChange={(on) => st().setCountIn(on)}
          title={pulse ? 'Four clicks on the song’s own beat before you come in. They are never recorded' : 'This song has no steady beat to count, so it plays two seconds before you come in'} />
        {input && <Timing />}
      </div>
      {!roll && <p className="note rechint">Wear headphones, or the song ends up in your recording.</p>}
    </div>
  );
}

/** Off, on, or why it won't come on. */
function Microphone() {
  const roll = useStore((s) => s.deskRolling);
  const input = useStore((s) => s.deskInput);
  const inputs = useStore((s) => s.deskInputs);
  const opening = useStore((s) => s.deskInputOpening);
  const fault = useStore((s) => s.deskInputFault);
  const st = () => useStore.getState();
  const bridge = (window as any).jmaster;

  if (input) {
    const listed = !inputs.some((x) => x.id === input.id) ? [input, ...inputs] : inputs;
    return (
      <div className="mic">
        <select aria-label="Microphone" value={input.id} disabled={!!roll || opening} title={input.label} onChange={(e) => void st().openMic(e.target.value)}>
          {listed.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        <button type="button" className="tool square" disabled={!!roll} aria-label="Turn the microphone off" title="Turn the microphone off" onClick={() => st().closeMic()}>
          <Icon name="close" size={16} />
        </button>
        <MicLevel />
      </div>
    );
  }
  if (fault) {
    return (
      <div className="mic">
        <p className="note warn" role="alert">{FAULT[fault]}</p>
        {fault === 'blocked' && bridge?.openMicSettings && (
          <button type="button" className="btn btn-secondary" title="Opens the page in Windows where you can allow it" onClick={() => bridge.openMicSettings()}>Open Windows settings</button>
        )}
        <button type="button" className="btn btn-secondary" disabled={opening} onClick={() => void st().openMic()}>Try again</button>
      </div>
    );
  }
  return (
    <div className="mic">
      <button type="button" className="btn btn-secondary" disabled={opening} onClick={() => void st().openMic()}
        title="To choose one and see how loud it is. Nothing is recorded until you press Record, and nothing leaves this computer">
        <Icon name="mic" size={18} />{opening ? 'Opening it…' : 'Set up the microphone'}
      </button>
    </div>
  );
}

/** How late this computer hears its own clicks: once known, every recording lies on the beat. */
function Timing() {
  const busy = useStore((s) => s.deskRolling !== null);
  const timed = useStore((s) => (s.deskInput ? s.deskTimings[s.deskInput.label] : undefined));
  return (
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void useStore.getState().checkTiming()}
      title={`Hold an earpiece to the microphone and press. Six clicks play, and from then on your recordings lie exactly on the beat. Once for every microphone${timed !== undefined ? ` · ${Math.round(Math.abs(timed) * 1000)} ms made up for now` : ''}`}>
      {timed !== undefined && <Icon name="check" size={18} />}{timed !== undefined ? 'Timing checked' : 'Check the timing'}
    </button>
  );
}

/** Where the recording is: the beat being counted (-1 once you are in), and how long it has run since. */
function useRoll(roll: DeskState['deskRolling']): { beat: number; sec: number } {
  const [at, setAt] = useState({ beat: 0, sec: 0 });
  useEffect(() => {
    setAt({ beat: 0, sec: 0 });
    if (!roll) return;
    let raf = 0, since: number | null = null;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const heard = engine.heardSec(true);
      if (heard === null) return;
      // Once in, it stays in: a loop takes the song back, not the recording.
      if (since === null && heard >= roll.fromSec - 0.02) since = now;
      const next = since === null ? { beat: roll.counts.filter((c) => c <= heard + 0.02).length, sec: 0 } : { beat: -1, sec: Math.floor((now - since) / 1000) };
      setAt((was) => (was.beat === next.beat && was.sec === next.sec ? was : next));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [roll]);
  return at;
}

const FLOOR_DB = -60;

/** How loud the microphone is, and the loudest it was a moment ago. */
function MicLevel() {
  const box = useRef<HTMLDivElement>(null), bar = useRef<HTMLSpanElement>(null), text = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0, last = performance.now(), shown = FLOOR_DB, top = FLOOR_DB, topAt = 0, said = '';
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const db = Math.max(FLOOR_DB, engine.inputPeakDb());
      shown = Math.max(db, shown - (now - last) * 0.03);
      last = now;
      if (db >= top || now - topAt > 1500) { top = db; topAt = now; }
      if (bar.current) bar.current.style.transform = `scaleX(${((Math.min(0, shown) - FLOOR_DB) / -FLOOR_DB).toFixed(3)})`;
      const next = top <= FLOOR_DB ? 'silent' : `${top < -0.05 ? '−' : ''}${Math.abs(top).toFixed(0)} dB`;
      if (next !== said && text.current) { said = next; text.current.textContent = next; }
      box.current?.classList.toggle('hot', top > -6 && top <= -0.5);
      box.current?.classList.toggle('over', top > -0.5);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="miclevel" ref={box} title="How loud you come in. Your loudest moments belong between the two marks. Turn it up or down at the microphone itself">
      <span className="miclane"><span className="micbar" ref={bar} /><i style={{ left: '70%' }} /><i style={{ left: '90%' }} /></span>
      <span className="micdb num" ref={text} />
    </div>
  );
}
