// Sound, Part by part: one setting drawn along the song, right under the
// waveform. Click a part of the song and move the slider: that part has
// more or less of it. The line itself can be dragged as well, or drawn by
// moving the slider while the song plays. Below that, what the song's own
// parts suggest.
import { useRef, useState } from 'react';
import { useStore, rideTipsOf } from '../state/store';
import { RIDE_KEYS, layShape, rideMoves, rideRange, type RideKey, type RideLane } from '../audio/dsp/ride';
import { tipLaid, tipWhere, type RideTip } from '../audio/analysis/ride-tips';
import { RIDE_NAME, rideText } from '../lib/ride-view';
import { LIFT_RAMP_SEC, partTo } from '../lib/ride-strip';
import { partAt, type SongPart } from '../lib/sections';
import { HOW, SETTINGS } from '../lib/settings';
import { mmss } from '../lib/tempo-text';
import { useRiddenValue } from '../lib/use-ride-value';
import { Icon } from './Icon';
import { FixRow } from './Problems';
import { RideStrip } from './RideStrip';
import { Slider } from './Slider';

const VOLUME_HINT = 'The song’s own volume, before the limiter: up to 6 dB more or less';
const hintOf = (key: RideKey): string => SETTINGS.find((m) => m.key === key)?.hint ?? VOLUME_HINT;

export function OverTime() {
  return (
    <div className="overtime">
      <div className="alongsong">
        <Keys />
        <RideStrip />
      </div>
      <Hand />
      <Suggestions />
    </div>
  );
}

/** Which setting the line is for. A lamp marks the ones that already change. */
function Keys() {
  const lane = useStore((s) => s.rideLane);
  const lit = useStore((s) => RIDE_KEYS.filter((k) => rideMoves(s.rides[k])).join());
  const writing = useStore((s) => RIDE_KEYS.filter((k) => s.rideHold?.[k] !== undefined).join());
  const setRideLane = useStore((s) => s.setRideLane);
  return (
    <div className="ridekeys" role="radiogroup" aria-label="The setting to change from part to part">
      {RIDE_KEYS.map((k) => {
        const busy = writing.split(',').includes(k), on = busy || lit.split(',').includes(k);
        return (
          <button key={k} type="button" role="radio" aria-checked={lane === k} className="ridekey" title={hintOf(k)} onClick={() => setRideLane(k)}>
            {RIDE_NAME[k]}{on && <span className={`lamp signal ${busy ? 'busy' : ''}`} role="img" aria-label={busy ? 'being recorded' : 'changes along the song'} />}
          </button>
        );
      })}
    </div>
  );
}

/** Keys and turns of the wheel this close together are one change, and one step to undo. */
const ONE_CHANGE_MS = 800;
let changes = 0;

/** The part of the song the slider is for, as it stood when a change of it began. */
interface Change { key: RideKey; part: SongPart; sec: number; lane: RideLane | undefined; id: string; at: number }

/**
 * The slider for the part the song stands in (or for the loop), and the way
 * to record moves of it instead. Held, it stays with the part it was taken
 * hold of in, however far the song plays on.
 */
function Hand() {
  const key = useStore((s) => s.rideLane);
  const armed = useStore((s) => s.rideArmed);
  const playing = useStore((s) => s.playing);
  const writing = useStore((s) => s.rideHold?.[key] !== undefined);
  const moves = useStore((s) => rideMoves(s.rides[key]));
  const listening = useStore((s) => s.tempo === null);
  const [held, setHeld] = useState<{ part: SongPart; sec: number } | null>(null);
  const change = useRef<Change | null>(null);
  const st = () => useStore.getState();

  // (Said as one string: a new object for each frame would draw it again each time.)
  const here = useStore((s) => { const p = partAt(s, s.playheadSec); return p.whole ? '' : `${p.name}|${p.a}|${p.b}`; });
  const [name, a, b] = held && !held.part.whole ? [held.part.name, held.part.a, held.part.b] : here.split('|');
  const part = name ? `${name[0].toUpperCase()}${name.slice(1)}, ${mmss(+a)} to ${mmss(+b)}` : null;

  const v = useRiddenValue(key, held?.sec);
  const base = useStore((s) => (key === 'level' ? 0 : s.macros[key]));
  const setting = SETTINGS.find((m) => m.key === key);
  const [min, max] = rideRange(key);
  const rest = setting?.rest ?? 0;
  // One volume for the whole song is what the Loudness step is for: here it only changes along the way.
  const idle = key === 'level' && !part && !armed;

  const begin = (): Change => {
    const s = st(), sec = s.playheadSec;
    return { key, part: partAt(s, sec), sec, lane: s.rides[key], id: `slider-${++changes}`, at: 0 };
  };
  const set = (value: number, from: number) => {
    const s = st();
    if (!part || (s.rideArmed && s.playing)) { s.turnKnob(key, value, from); return; }
    const now = performance.now();
    let c = change.current;
    if (!c || c.key !== key || (!held && (now - c.at > ONE_CHANGE_MS || c.part.a !== partAt(s, s.playheadSec).a))) c = begin();
    c.at = now;
    change.current = c;
    s.drawRide(key, partTo(key, c.lane, c.part.a, c.part.b, c.sec, base, value, s.source?.durationSec ?? 0), c.id);
  };
  const reset = () => {
    const s = st();
    if (part && !(s.rideArmed && s.playing)) {
      const p = partAt(s, s.playheadSec);
      s.drawRide(key, layShape(key, s.rides[key], p.a, p.b, 0, LIFT_RAMP_SEC, s.source?.durationSec ?? 0), `slider-${++changes}`);
    } else if (key === 'level' || (s.rideArmed && s.playing)) s.turnKnob(key, rest);
    else s.setMacro(key, rest);
  };
  const letGo = () => { change.current = null; setHeld(null); };

  return (
    <div className="ridehand">
      <div>
        {(moves || writing) && (
          <button type="button" className="btn btn-ghost" onClick={() => st().clearRide(key)}
            title={`${RIDE_NAME[key]} stays the same through the whole song again`}>Remove the changes</button>
        )}
      </div>
      <div onPointerDownCapture={(e) => {
        if (e.button !== 0 || !(e.target as Element).closest('.sl-track') || idle || (armed && playing)) return;
        change.current = begin();
        setHeld({ part: change.current.part, sec: change.current.sec });
      }} onPointerUp={letGo} onPointerCancel={letGo} onLostPointerCapture={letGo}>
        <Slider key={key} label={RIDE_NAME[key]} value={v} min={min} max={max} rest={part && !armed ? base : rest} disabled={idle} moving={(moves && !held) || writing}
          ends={setting?.ends ?? ['Quieter', 'Louder']} format={setting?.format ?? ((x) => rideText('level', x))} entryScale={setting ? 100 : 1}
          title={idle ? 'Loop the stretch you want to change, or drag the line' : `${hintOf(key)} · ${HOW}`}
          onChange={set} onReset={reset}
          aside={!armed && <span className="ridepart">{part ?? 'The whole song'}</span>} />
      </div>
      <div className="ridesay">
        <p className="note" role="status">
          {armed
            ? !playing ? 'Press play, then move the slider: the master repeats your moves.'
              : writing ? `Recording ${RIDE_NAME[key]}. It stays where you leave it until you pause.`
              : 'Move the slider: the master repeats your moves.'
            : part || listening ? 'Click a part of the song, then move the slider.'
              : 'J-Master hears no separate parts in this song. Loop the stretch you want to change, then move the slider.'}
        </p>
        <button type="button" className={`btn btn-sm btn-ghost recbtn ${armed ? 'on' : ''} ${armed && playing ? 'rolling' : ''}`} aria-pressed={armed}
          onClick={() => st().setRideArmed(!armed)}
          title={armed ? 'The slider is for one part of the song again · W' : 'For more than one change in a part: play the song and move the slider, and the master repeats your moves · W'}>
          <Icon name={armed ? 'stop' : 'moves'} size={16} />{armed ? 'Stop recording' : 'Record your moves'}
        </button>
      </div>
    </div>
  );
}

function Suggestions() {
  const tips = useStore(rideTipsOf);
  const rides = useStore((s) => s.rides);
  const listening = useStore((s) => s.tempo === null);
  if (listening) return <p className="note">Listening to the parts of the song…</p>;
  if (tips.length === 0) return null;
  return (
    <section className="ridetips">
      <h3>Suggested for this song</h3>
      <ul className="fixes">{tips.map((t) => <Suggestion key={t.id} tip={t} done={tipLaid(t, rides)} />)}</ul>
    </section>
  );
}

function Suggestion({ tip, done }: { tip: RideTip; done: boolean }) {
  const toggle = () => useStore.getState().toggleRideTip(tip);
  return (
    <FixRow yours done={done} name={tip.name} why={`${tip.found}.`} title={`${tip.does} from ${tipWhere(tip)}`}>
      {done ? (
        <><span className="fixdone">Done</span><button type="button" className="btn btn-sm btn-secondary" onClick={toggle}>Undo</button></>
      ) : (
        <button type="button" className="btn btn-secondary" onClick={toggle}>{tip.fix}</button>
      )}
    </FixRow>
  );
}
