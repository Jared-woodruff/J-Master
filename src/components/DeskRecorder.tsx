// SIT IN's recorder, beside the waveform: the microphone, how loud it is,
// the count-in, and REC. The recording itself is state/desk.ts.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { timecode } from '../lib/wave-math';
import type { DeskState } from '../state/desk';
import '../styles/desk.css';

const FAULT: Record<NonNullable<DeskState['deskInputFault']>, string> = {
  blocked: 'WINDOWS KEEPS THE MICROPHONE FROM DESKTOP APPS',
  none: 'NO MICROPHONE FOUND · PLUG ONE IN',
  busy: 'IT WON’T OPEN · ANOTHER APP MAY BE USING IT',
};

export function DeskRecorder() {
  const roll = useStore((s) => s.deskRolling);
  const input = useStore((s) => s.deskInput);
  const inputs = useStore((s) => s.deskInputs);
  const opening = useStore((s) => s.deskInputOpening);
  const fault = useStore((s) => s.deskInputFault);
  const countIn = useStore((s) => s.deskCountIn);
  const pulse = useStore((s) => !!s.tempo && s.tempo.bpm > 0);
  const timed = useStore((s) => (s.deskInput ? s.deskTimings[s.deskInput.label] : undefined));
  const recordTake = useStore((s) => s.recordTake);
  const openMic = useStore((s) => s.openMic);
  const closeMic = useStore((s) => s.closeMic);
  const refreshMics = useStore((s) => s.refreshMics);
  const setCountIn = useStore((s) => s.setCountIn);
  const checkTiming = useStore((s) => s.checkTiming);
  const { beat, sec } = useRoll(roll);
  const bridge = (window as any).jmaster;

  // One that is plugged in now is in the list now.
  useEffect(() => {
    const md = navigator.mediaDevices;
    void refreshMics();
    const onChange = () => void refreshMics();
    md?.addEventListener?.('devicechange', onChange);
    return () => md?.removeEventListener?.('devicechange', onChange);
  }, [refreshMics]);

  const taking = roll?.kind === 'take', timing = roll?.kind === 'timing', counting = taking && beat >= 0;
  const listed = input && !inputs.some((x) => x.id === input.id) ? [input, ...inputs] : inputs;

  return (
    <div className="deskrec" role="group" aria-label="Recorder">
      <button className={`rec ${taking ? 'on rolling' : ''} ${counting ? 'counting' : ''}`} aria-pressed={taking} disabled={timing}
        title={taking ? 'Stop: what you sang or played is worked into the song · S or Space'
          : `REC: ${countIn ? (pulse ? 'counts you in on the bar, then records' : 'rolls two seconds early, then records') : 'records at once'} over the song, from the playhead · a loop gives you a take for every lap · S`}
        onClick={() => void recordTake()}>
        {counting && roll.counts.length > 0 ? (
          <span className="beats" aria-label={`Count ${beat}`}>
            {roll.counts.map((_, i) => <b key={i} className={i + 1 === beat ? 'now' : i + 1 < beat ? 'gone' : ''}>{i + 1}</b>)}
          </span>
        ) : (
          <><span aria-hidden="true" />{timing ? 'SIX CLICKS…' : counting ? 'ROLLING…' : taking ? `RECORDING ${timecode(sec)}` : 'REC'}</>
        )}
      </button>
      <div className="recbody">
        {input ? (
          <>
            <div className="microw">
              <select className="micselect" aria-label="Microphone" value={input.id} disabled={!!roll || opening} title={input.label}
                onChange={(e) => void openMic(e.target.value)}>
                {listed.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
              <button className="lanebtn off" disabled={!!roll} aria-label="Turn the microphone off" title="Turn the microphone off" onClick={closeMic}>✕</button>
            </div>
            <MicLevel />
            <p className="spec rechint">HEADPHONES ON: WHAT THE SPEAKERS PLAY IS RECORDED TOO</p>
          </>
        ) : fault ? (
          <>
            <p className="spec rechint fault" role="alert">{FAULT[fault]}</p>
            <div className="microw">
              {fault === 'blocked' && bridge?.openMicSettings && (
                <button className="btn btn-sm btn-secondary" title="Windows’ own page: microphone access for desktop apps" onClick={() => bridge.openMicSettings()}>SETTINGS…</button>
              )}
              <button className="btn btn-sm btn-secondary" disabled={opening} onClick={() => void openMic()}>TRY AGAIN</button>
            </div>
          </>
        ) : (
          <>
            <button className="btn btn-sm btn-secondary micopen" disabled={opening}
              title="Opens the microphone, so you can set its level. Nothing is recorded until you press REC, and nothing leaves this computer"
              onClick={() => void openMic()}>{opening ? 'OPENING…' : 'MICROPHONE ON'}</button>
            <p className="spec rechint">HEADPHONES ON: WHAT THE SPEAKERS PLAY IS RECORDED TOO</p>
          </>
        )}
        <div className="microw recopts">
          <button className={`btn btn-sm btn-toggle ${countIn ? 'on' : ''}`} aria-pressed={countIn} disabled={!!roll}
            title={pulse ? 'Count-in: four clicks before you come in, on the song’s own beat · never recorded' : 'Count-in: this song has no steady pulse to count, so it rolls two seconds before you come in'}
            onClick={() => setCountIn(!countIn)}><span className="lamp" aria-hidden="true" />COUNT-IN</button>
          <button className={`btn btn-sm btn-toggle ${timed !== undefined ? 'on' : ''}`} disabled={!!roll}
            title={`${timed !== undefined ? `Timing checked: ${Math.round(Math.abs(timed) * 1000)} ms made good. ` : ''}Hold an earpiece to the microphone and press: six clicks play, and what you record from then on lies exactly on the beat. Once for every microphone`}
            onClick={() => void checkTiming()}><span className="lamp" aria-hidden="true" />TIMING</button>
        </div>
      </div>
    </div>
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
      const next = top <= FLOOR_DB ? 'SILENT' : `${top < -0.05 ? '−' : ''}${Math.abs(top).toFixed(0)} dB`;
      if (next !== said && text.current) { said = next; text.current.textContent = next; }
      box.current?.classList.toggle('hot', top > -6 && top <= -0.5);
      box.current?.classList.toggle('over', top > -0.5);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="miclevel" ref={box} title="How loud the microphone comes in · its loudest moments belong between −18 and −6 dB. Set it at the microphone or the interface, not here">
      <span className="miclane"><span className="micbar" ref={bar} /><i style={{ left: '70%' }} /><i style={{ left: '90%' }} /></span>
      <span className="micdb" ref={text} />
    </div>
  );
}
