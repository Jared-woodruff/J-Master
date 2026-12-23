// RIDE's row over the waveform: which knob to look at, what the song itself
// suggests, and what is being written. The strip under the wave shows the
// line; the fader beside it is the hand.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useStore, rideTipsOf } from '../state/store';
import { engine } from '../audio/engine';
import { RIDE_KEYS, rideMoves, rideRange } from '../audio/dsp/ride';
import { MACRO_RANGE } from '../audio/dsp/params';
import { RIDE_NAME, rideEffect, rideMeasured, rideText } from '../lib/ride-view';
import { tipLaid, tipWhere } from '../audio/analysis/ride-tips';
import { useRiddenValue } from '../lib/use-ride-value';
import { pageScrollsUnder } from '../lib/scroll';
import '../styles/ride.css';

export function RideBar() {
  const lane = useStore((s) => s.rideLane);
  const setRideLane = useStore((s) => s.setRideLane);
  const rides = useStore((s) => s.rides);
  const hold = useStore((s) => s.rideHold);
  const armed = useStore((s) => s.rideArmed);
  const playing = useStore((s) => s.playing);
  const tips = useStore(rideTipsOf);
  const measuring = useStore((s) => s.tempo === null);
  const clearRide = useStore((s) => s.clearRide);
  const toggleRideTip = useStore((s) => s.toggleRideTip);
  const name = RIDE_NAME[lane];
  const riding = rideMoves(rides[lane]);
  const writing = hold ? RIDE_KEYS.filter((k) => hold[k] !== undefined) : [];

  const status = writing.length > 0
    ? `${playing ? 'WRITING' : 'READY WITH'} ${writing.map((k) => RIDE_NAME[k]).join(' + ')} · ${playing ? 'IT HOLDS UNTIL YOU PAUSE' : 'PRESS PLAY'}`
    : armed ? (playing ? 'RECORDING · MOVE ANY KNOB, OR THE FADER' : 'REC IS ON · PRESS PLAY AND MOVE THE KNOBS')
    : null;

  return (
    <div className="ridebar" role="group" aria-label="Ride">
      <span className="wseg" role="group" aria-label="The knob to ride">
        {RIDE_KEYS.map((k) => (
          <button key={k} className={`${lane === k ? 'on' : ''} ${hold?.[k] !== undefined ? 'writing' : rideMoves(rides[k]) ? 'rides' : ''}`}
            aria-pressed={lane === k}
            title={`${k === 'level' ? 'The song’s own level, before the limiter: up to ±6 dB' : `The ${RIDE_NAME[k]} knob`}${rideMoves(rides[k]) ? ' · it rides' : ''}`}
            onClick={() => setRideLane(k)}>{RIDE_NAME[k]}</button>
        ))}
      </span>
      {status ? (
        <span className={`spec ridestatus ${armed ? 'armed' : ''}`} role="status">{status}</span>
      ) : tips.length > 0 ? (
        <span className="ridetips" role="group" aria-label="What this song suggests">
          <span className="spec tipword">SUGGESTED</span>
          {tips.map((t) => {
            const on = tipLaid(t, rides);
            return (
              <button key={t.id} className={`ridetip ${on ? 'on' : t.fault ? 'fault' : ''}`} aria-pressed={on}
                title={`${t.found}. ${on ? `${t.does} is laid at ${tipWhere(t)} · click to take it off` : `Lays ${t.does} at ${tipWhere(t)}${t.gives ? `, which gives back about ${Math.abs(t.gives).toFixed(1)} dB` : ''} · click to lay it, click again to take it off`}`}
                onClick={() => toggleRideTip(t)}>
                <span className="lamp" aria-hidden="true" /><span className="tipfound">{t.name}<i aria-hidden="true">→</i></span><b>{t.does}</b>
              </button>
            );
          })}
        </span>
      ) : (
        <span className="spec ridestatus" role="status" title={measuring ? undefined : 'A part of the song moves as one: drag the line up or down in it. Or press REC, play the song and move the knob'}>
          {measuring ? 'READING THE SONG’S PARTS…' : 'DRAG THE LINE, OR REC AND PLAY IT IN'}
        </span>
      )}
      <button className="btn btn-sm btn-ghost rideclear" disabled={!riding && writing.length === 0}
        title={riding ? `Take the ride off ${name}` : `${name} has no ride`}
        onClick={() => clearRide(lane)}>CLEAR</button>
    </div>
  );
}

const TICKS = Array.from({ length: 13 }, (_, i) => i / 12);

/** The chosen knob as one long fader: the hand of the ride, and its motor. */
export function RideFader() {
  const key = useStore((s) => s.rideLane);
  const armed = useStore((s) => s.rideArmed);
  const setRideArmed = useStore((s) => s.setRideArmed);
  const playing = useStore((s) => s.playing);
  const writing = useStore((s) => s.rideHold?.[key] !== undefined);
  const base = useStore((s) => (key === 'level' ? 0 : s.macros[key]));
  const measures = useStore((s) => s.tempo?.measures ?? null);
  const v = useRiddenValue(key);
  const [lo, hi] = rideRange(key);
  const rest = key === 'level' ? 0 : key === 'width' ? 1 : 0;
  const name = RIDE_NAME[key];
  // LEVEL only means something as a ride: without REC there is nothing for it to set.
  const inert = key === 'level' && !armed;
  const drag = useRef<{ y: number; at: number; sent: number } | null>(null);
  const [held, setHeld] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);

  const turn = (to: number, from: number) => useStore.getState().turnKnob(key, to, from);
  const clamp = (x: number) => Math.max(lo, Math.min(hi, x));
  const home = () => {
    const s = useStore.getState();
    if (key === 'level' || (s.rideArmed && s.playing)) turn(rest, v);
    else s.setMacro(key, rest);
  };
  const step = (dir: number, fine: boolean, big = false) => turn(clamp(v + dir * ((hi - lo) / (big ? 10 : fine ? 200 : 50))), v);

  const latest = useRef({ step, inert });
  latest.current = { step, inert };
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (d === 0 || e.ctrlKey || latest.current.inert) return;
      if (document.activeElement !== el && pageScrollsUnder(el)) return;
      e.preventDefault();
      latest.current.step(d < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const end = () => { drag.current = null; setHeld(false); };
  const at = (x: number) => (1 - (x - lo) / (hi - lo)) * 100;
  const from = at(rest), to = at(v);
  const text = key === 'level' ? rideText('level', v)
    : key === 'width' ? `${Math.round(v * 100)}%`
    : `${MACRO_RANGE[key][0] < 0 && v > 0 ? '+' : ''}${Math.round(v * 100)}`;
  // What the ride adds here, in dB of the line on the strip.
  const effect = useMemo(() => rideEffect(key, measures, engine.sampleRate), [key, measures]);
  const lift = effect(v) - effect(base);
  const under = key === 'level' ? 'BEFORE THE LIMITER'
    : rideMeasured(key) && Math.abs(lift) >= 0.05 ? `${lift > 0 ? '+' : '−'}${Math.abs(lift).toFixed(1)} dB` : ' ';

  return (
    <div className="ridefader" role="group" aria-label={`${name} fader`}>
      <button className={`rec ${armed ? 'on' : ''} ${armed && playing ? 'rolling' : ''}`} aria-pressed={armed}
        title={armed ? 'REC is on: every knob you touch while the song plays writes its moves · click to stop recording · W'
          : 'REC: play the song and move the knobs; the master plays your moves back · W'}
        onClick={() => setRideArmed(!armed)}>
        <span aria-hidden="true" />REC
      </button>
      <div ref={trackRef} className={`rtrack ${held ? 'held' : ''} ${writing ? 'writing' : ''} ${inert ? 'inert' : ''}`}
        role="slider" tabIndex={inert ? -1 : 0} aria-orientation="vertical" aria-disabled={inert || undefined}
        aria-label={name} aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={+v.toFixed(3)} aria-valuetext={text}
        title={inert ? 'LEVEL is a ride: press REC and play, or drag a part of the line up or down'
          : `${name} · drag, wheel or arrows · Shift for fine · double-click resets`}
        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
          if (e.button !== 0 || inert) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, at: v, sent: v };
          setHeld(true);
        }}
        onPointerMove={(e: ReactPointerEvent<HTMLDivElement>) => {
          const d = drag.current;
          if (!d) return;
          if (e.buttons === 0) { end(); return; }
          const h = e.currentTarget.clientHeight || 1;
          // The cap stays under the hand: the whole travel is the whole range.
          d.at = clamp(d.at + ((d.y - e.clientY) / h) * (hi - lo) * (e.shiftKey ? 0.2 : 1));
          d.y = e.clientY;
          turn(d.at, d.sent);
          d.sent = d.at;
        }}
        onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={() => { if (!inert) home(); }}
        onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
          if (inert || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') step(1, e.shiftKey);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') step(-1, e.shiftKey);
          else if (e.key === 'PageUp') step(1, false, true);
          else if (e.key === 'PageDown') step(-1, false, true);
          else if (e.key === 'Home') home();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}>
        {TICKS.map((t) => <i key={t} className={t === 0 || t === 0.5 || t === 1 ? 'long' : ''} style={{ top: `${t * 100}%` }} />)}
        <span className="rslot" />
        <span className="rfill" style={{ top: `${Math.min(from, to)}%`, height: `${Math.abs(from - to)}%` }} />
        <span className="rcap" style={{ top: `${to}%` }} />
      </div>
      <div className="rname">{name}</div>
      <div className="rval">{text}</div>
      <div className="spec runder">{under}</div>
    </div>
  );
}
