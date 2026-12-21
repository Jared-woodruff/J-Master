import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { Knob } from './Knob';
import { Scrub } from './Scrub';
import { AdvEqDrawer } from './AdvEqDrawer';
import { FadeCurve, eqBandActive, type MacroValues } from '../audio/dsp/params';
import { fadeGainAt } from '../audio/dsp/fades';
import { parseClock } from '../lib/entry';

const pct = (v: number) => `${Math.round(v * 100)}`;
const signedPct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;

const HOW = 'drag, wheel or arrows · Shift for fine · double-click resets';

interface Module {
  key: keyof MacroValues;
  label: string;
  caption: string;
  hint: string;
  min: number;
  max: number;
  /** Where the module does nothing: its lamp is out, and a double-click goes there. */
  rest: number;
  bipolar?: boolean;
  format: (v: number) => string;
  /** The meter its live arc shows: what it is taking off right now. */
  live?: 'deharshGrDb' | 'compGrDb';
}

/** The console's eight modules, in the order the sound goes through them. */
const MODULES: Module[] = [
  { key: 'tone', label: 'Tone', caption: 'WARM ◂ ▸ BRIGHT', min: -1, max: 1, rest: 0, bipolar: true, format: signedPct,
    hint: 'Spectral tilt from warm to bright: ±4.5 dB around 700 Hz' },
  { key: 'shape', label: 'Shape', caption: 'SCOOP ◂ ▸ FWD', min: -1, max: 1, rest: 0, bipolar: true, format: signedPct,
    hint: 'Mid contour: scooped (wall of sound) to forward (presence)' },
  { key: 'air', label: 'Air', caption: '13 KHZ SHELF', min: 0, max: 1, rest: 0, format: pct,
    hint: 'Sheen: a 13 kHz shelf, up to +6 dB' },
  { key: 'smooth', label: 'Smooth', caption: 'DE-HARSH', min: 0, max: 1, rest: 0, format: pct, live: 'deharshGrDb',
    hint: 'Dynamic de-harsh: cuts harsh highs only when they flare up · the inner arc is what it is taking off now' },
  { key: 'character', label: 'Character', caption: 'HARMONICS', min: 0, max: 1, rest: 0, format: pct,
    hint: 'Harmonic drive: 4× oversampled tape and tube colour' },
  { key: 'density', label: 'Density', caption: 'GLUE COMP', min: 0, max: 1, rest: 0, format: pct, live: 'compGrDb',
    hint: 'Glue compression with auto make-up: thickness without pumping · the inner arc is what it is taking off now' },
  { key: 'impact', label: 'Impact', caption: 'SOFT ◂ ▸ PUNCH', min: -1, max: 1, rest: 0, bipolar: true, format: signedPct,
    hint: 'Transient contour: soften to punch, up to ±6 dB on attacks' },
  { key: 'width', label: 'Width', caption: 'BASS SAFE', min: 0, max: 2, rest: 1, bipolar: true, format: (v) => `${Math.round(v * 100)}%`,
    hint: 'Stereo width with the bass anchored below 140 Hz and the highs opened most' },
];

/** Full sweep of a live arc, dB: square-root scaled, as the gain-reduction meters are. */
const LIVE_FULL_DB = 12;

const CURVES: { id: FadeCurve; label: string; name: string }[] = [
  { id: 'linear', label: 'LIN', name: 'straight' },
  { id: 'smooth', label: 'S', name: 'S-curve' },
  { id: 'exp', label: 'EXP', name: 'exponential' },
  { id: 'log', label: 'LOG', name: 'logarithmic' },
];

export function ConsolePanel() {
  const macros = useStore((s) => s.macros);
  const setMacro = useStore((s) => s.setMacro);
  const fadeInSec = useStore((s) => s.fadeInSec);
  const fadeOutSec = useStore((s) => s.fadeOutSec);
  const fadeInCurve = useStore((s) => s.fadeInCurve);
  const fadeOutCurve = useStore((s) => s.fadeOutCurve);
  const activeSlot = useStore((s) => s.activeSlot);
  const hasB = useStore((s) => s.snapshots.B !== null);
  const switchSlot = useStore((s) => s.switchSlot);
  const undoDepth = useStore((s) => s.undoDepth);
  const redoDepth = useStore((s) => s.redoDepth);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const advEqOpen = useStore((s) => s.advEqOpen);
  const setAdvEqOpen = useStore((s) => s.setAdvEqOpen);
  const advEqActive = useStore((s) => s.advEq.some((b) => eqBandActive(b)));
  const matchActive = useStore((s) => s.matchEqGains.length > 0);
  const stems = useStore((s) => s.stems);
  const setStem = useStore((s) => s.setStem);
  const stemsOpen = useStore((s) => s.stemsOpen);
  const setStemsOpen = useStore((s) => s.setStemsOpen);
  const airRestore = useStore((s) => s.airRestore);
  const airRestoreHz = useStore((s) => s.airRestoreHz);
  const setAirRestore = useStore((s) => s.setAirRestore);
  const cutoffHz = useStore((s) => s.source?.checks.cutoffHz ?? null);
  const sourceFix = useStore((s) => s.sourceFix);
  const setSourceFix = useStore((s) => s.setSourceFix);
  const setBassMono = useStore((s) => s.setBassMono);
  const bassMono = useStore((s) => s.bassMono);
  const trimStartSec = useStore((s) => s.trimStartSec);
  const trimEndSec = useStore((s) => s.trimEndSec);
  const durationSec = useStore((s) => s.source?.durationSec ?? 0);
  const clearTrim = useStore((s) => s.clearTrim);
  const setTrim = useStore((s) => s.setTrim);
  const loaded = useStore((s) => s.loaded);
  const balanceDb = useStore((s) => s.balanceDb);
  const setBalance = useStore((s) => s.setBalance);
  const autoCenter = useStore((s) => s.autoCenter);
  const balanceOffset = useStore((s) => s.source?.balanceOffsetDb ?? 0);
  const stemsActive = stems.bass !== 0 || stems.drums !== 0 || stems.vocal !== 0 || stems.air !== 0 || airRestore > 0;
  const trimmed = trimStartSec > 0 || trimEndSec > 0;
  const trimmedEnd = trimEndSec > 0 ? trimEndSec : durationSec;

  // A module switched out keeps its setting here until it is switched back
  // in. Anything that sets the console afresh (a preset, a slot, a track)
  // forgets it: that setting belonged to the console before.
  const [parked, setParked] = useState<Partial<MacroValues>>({});
  const presetId = useStore((s) => s.lastPresetId);
  const sourceKey = useStore((s) => s.source);
  const amount = useStore((s) => s.presetAmount);
  useEffect(() => { setParked({}); }, [presetId, amount, sourceKey, activeSlot]);
  const switchModule = (m: Module) => {
    const v = macros[m.key];
    if (v !== m.rest) {
      setParked((p) => ({ ...p, [m.key]: v }));
      setMacro(m.key, m.rest);
    } else if (parked[m.key] !== undefined) {
      setMacro(m.key, parked[m.key]!);
      setParked((p) => ({ ...p, [m.key]: undefined }));
    }
  };

  // The live arcs: written straight to the dials, 46 times a second.
  const arcs = useRef<Partial<Record<keyof MacroValues, SVGPathElement | null>>>({});
  const bindArc = useMemo(() => Object.fromEntries(MODULES.filter((m) => m.live).map((m) =>
    [m.key, (el: SVGPathElement | null) => { arcs.current[m.key] = el; }])), []);
  useEffect(() => {
    const last: Record<string, string> = {};
    return engine.onMeters((f) => {
      for (const m of MODULES) {
        const el = m.live && arcs.current[m.key];
        if (!el) continue;
        const db = f.idle ? 0 : f[m.live!];
        const v = Math.sqrt(Math.max(0, Math.min(1, db / LIVE_FULL_DB))).toFixed(3);
        if (last[m.key] === v) continue;
        last[m.key] = v;
        el.style.setProperty('--live', v);
      }
    });
  }, []);

  const restoreFrom = (airRestore > 0 ? airRestoreHz : cutoffHz && cutoffHz < 20000 ? cutoffHz : airRestoreHz) / 1000;

  return (
    <div className="panel panel-console">
      <div className="panel-head">
        <span className="title">Console</span>
        <span className="headtools">
          <span className="seg">
            <button className="segicon" disabled={undoDepth === 0} title="Undo · Ctrl+Z" aria-label="Undo" onClick={undo}><TurnIcon /></button>
            <button className="segicon" disabled={redoDepth === 0} title="Redo · Ctrl+Y" aria-label="Redo" onClick={redo}><TurnIcon redo /></button>
          </span>
          <span className="seg">
            <button className={advEqOpen ? 'on' : ''}
              title={`Advanced 6-band parametric EQ${advEqActive ? ' · bands active' : ''}`}
              aria-pressed={advEqOpen}
              onClick={() => setAdvEqOpen(!advEqOpen)}>
              EQ{advEqActive && <span className="seglamp" aria-label="active" />}
            </button>
            <button className={stemsOpen ? 'on' : ''}
              title={`Lanes: bass / drums / vocal / air trims, and AIR RESTORE for band-limited sources${stemsActive ? ' · in use' : ''}`}
              aria-pressed={stemsOpen}
              onClick={() => setStemsOpen(!stemsOpen)}>
              LANES{stemsActive && <span className="seglamp" aria-label="active" />}
            </button>
          </span>
          {matchActive && (
            <button className="chipfix" onClick={() => useStore.getState().clearMatch()}
              title="An EQ fitted to your reference is in the chain · click to take it off">MATCHED ×</button>
          )}
          {bassMono && (
            <button className="chipfix" onClick={() => setBassMono(false)}
              title="Bass is mono below 140 Hz (a check-sheet fix) · click to take the fix off">BASS MONO ×</button>
          )}
          {sourceFix !== 'none' && (
            <button className="chipfix" onClick={() => setSourceFix('none')}
              title={`${sourceFix === 'flip' ? 'The right side is turned over (it arrived out of phase)' : `The ${sourceFix} side plays on both (the other arrived silent)`} · click to take the fix off`}>
              {sourceFix === 'flip' ? 'PHASE FIXED' : `${sourceFix === 'left' ? 'L' : 'R'} ON BOTH`} ×
            </button>
          )}
          <span className="seg">
            <button
              className={activeSlot === 'A' ? 'on' : ''} aria-pressed={activeSlot === 'A'}
              title="Console snapshot A · key A switches"
              onClick={() => switchSlot('A')}
            >A</button>
            <button
              className={activeSlot === 'B' ? 'on' : ''} aria-pressed={activeSlot === 'B'}
              title={hasB ? 'Console snapshot B · key A switches' : 'Console snapshot B (starts as a copy of A) · key A switches'}
              onClick={() => switchSlot('B')}
            >B</button>
          </span>
        </span>
      </div>
      <div className="console-body">
        <div className="knobrow" role="group" aria-label="Signal path">
          {MODULES.map((m) => {
            const v = macros[m.key];
            const inUse = v !== m.rest;
            const held = !inUse && parked[m.key] !== undefined;
            return (
              <div className={`knobcell ${inUse ? 'live' : ''}`} key={m.key} title={`${m.hint} · ${HOW}`}>
                <button className={`node ${inUse ? 'on' : held ? 'held' : ''}`} aria-pressed={inUse}
                  disabled={!inUse && !held}
                  aria-label={`${m.label} in the chain`}
                  title={inUse ? `${m.label.toUpperCase()} is in · click to hear the master without it`
                    : held ? `${m.label.toUpperCase()} is out · click to bring it back at ${m.format(parked[m.key]!)}`
                    : `${m.label.toUpperCase()} is at rest: turn the dial to bring it in`}
                  onClick={() => switchModule(m)}><span /></button>
                <Knob label={m.label} value={v} min={m.min} max={m.max} defaultValue={m.rest}
                  bipolarFrom={m.bipolar ? m.rest : undefined}
                  entryScale={100} format={m.format} onChange={(n) => {
                    // Turned by hand: whatever it was switched out from is history.
                    if (parked[m.key] !== undefined) setParked((p) => ({ ...p, [m.key]: undefined }));
                    setMacro(m.key, n);
                  }}
                  liveRef={m.live ? bindArc[m.key] : undefined} />
                <span className="spec kcaption">{m.caption}</span>
              </div>
            );
          })}
        </div>

        {stemsOpen && <div className="stemrow">
          <span className="spec stemlabel">STEM<br />LANES</span>
          {(['bass', 'drums', 'vocal', 'air'] as const).map((lane) => (
            <div className="knobcell" key={lane}>
              <Knob label={lane} value={stems[lane]} min={-3} max={3} defaultValue={0} bipolarFrom={0}
                step={0.1}
                format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)} dB`}
                onChange={(v) => setStem(lane, +v.toFixed(1))} />
            </div>
          ))}
          <div className="knobcell restore"
            title={`Air restore: grows a new top octave from the band below it, for sources that stop short (most AI generators and every MP3) · this one ${cutoffHz && cutoffHz < 19500 ? `stops at ${(cutoffHz / 1000).toFixed(1)} kHz` : 'reaches 20 kHz, so it has nothing to restore'} · ${HOW}`}>
            <Knob label="Restore" value={airRestore} min={0} max={1} defaultValue={0}
              step={0.01} entryScale={100}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setAirRestore(v)} />
          </div>
          <span className="spec stemhint">
            {/* Each phrase holds together; a wrap only falls between them. */}
            {['LANE TRIMS ±3 dB', 'BASS <120 Hz', 'DRUMS = TRANSIENTS', 'VOCAL = CENTRE 250–3.5k', 'AIR >8 kHz',
              `RESTORE = NEW HARMONICS ABOVE ${restoreFrom.toFixed(1)} kHz`].map((t, i, all) => (
              <Fragment key={t}><span className="nw">{t}{i < all.length - 1 ? ' ·' : ''}</span>{' '}</Fragment>
            ))}
          </span>
        </div>}

        <AdvEqDrawer open={advEqOpen} />

        <div className="trackbay" role="group" aria-label="This track">
          <div className="baycell">
            <span className="spec baylabel">TRIM</span>
            <div className="bayrow">
              <Scrub label="Trim the start" className="clock" value={trimStartSec} min={0} max={Math.max(0, trimmedEnd - 1)}
                step={0.01} perPx={0.05} notch={0.1} home={0} format={clock} toEntry={clock} parse={parseClock}
                title="What the export keeps: where it starts · drag, or click and type · the brackets on the waveform do the same"
                onChange={(v) => setTrim('start', v)} />
              <span className="spec arrow">→</span>
              <Scrub label="Trim the end" className="clock" value={trimmedEnd} min={Math.min(durationSec, trimStartSec + 1)} max={durationSec}
                step={0.01} perPx={0.05} notch={0.1} home={durationSec} format={clock} toEntry={clock} parse={parseClock}
                title="What the export keeps: where it ends · drag, or click and type · the brackets on the waveform do the same"
                onChange={(v) => setTrim('end', v)} />
              {trimmed && <button className="bayx" onClick={clearTrim} title="Keep the whole file again" aria-label="Clear the trim">×</button>}
            </div>
          </div>
          <FadeCell which="in" sec={fadeInSec} curve={fadeInCurve} />
          <FadeCell which="out" sec={fadeOutSec} curve={fadeOutCurve} />
          <div className="baycell">
            <span className="spec baylabel" title="These four are fixes to this track's own faults: a new track starts without them, and A/B slots and presets never carry them">BALANCE</span>
            <div className="bayrow">
              <div className="stepper" role="group" aria-label="Balance">
                <button onClick={() => setBalance(balanceDb - 0.1)} aria-label="Shift left">−</button>
                <Scrub label="Balance" value={balanceDb} min={-3} max={3} step={0.1} perPx={0.03} notch={0.1} home={0}
                  format={(v) => (Math.abs(v) < 0.05 ? 'CENTRE' : `${v < 0 ? 'L' : 'R'} ${Math.abs(v).toFixed(1)}`)}
                  title="Left and right, dB · drag, wheel, or click and type (minus is left)"
                  onChange={setBalance} />
                <button onClick={() => setBalance(balanceDb + 0.1)} aria-label="Shift right">+</button>
              </div>
              {Math.abs(balanceOffset) >= 0.05 && (
                <button className="btn btn-sm btn-ghost baybtn" disabled={!loaded} onClick={autoCenter}
                  title={`The source image leans ${balanceOffset >= 0 ? 'right' : 'left'} by ${Math.abs(balanceOffset).toFixed(1)} dB · correct it`}
                  aria-label="Auto-centre">AUTO</button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Undo / redo: a hooked arrow, square-ended like every other mark on the console. */
function TurnIcon({ redo = false }: { redo?: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
      style={redo ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4.5 2.5 2 5l2.5 2.5M2 5h5.5a2.5 2.5 0 0 1 0 5H5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="square" />
    </svg>
  );
}

/** m:ss.s */
function clock(sec: number): string {
  const t = Math.round(sec * 10) / 10;
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
}

/** What a fade shape looks like: sampled from the fade itself. */
const CURVE_PATH = Object.fromEntries(CURVES.map((c) => [c.id, Array.from({ length: 13 }, (_, i) =>
  `${i === 0 ? 'M' : 'L'}${(1 + i * (16 / 12)).toFixed(2)} ${(11 - fadeGainAt(i / 12, 1, 0, c.id, c.id, 100) * 10).toFixed(2)}`).join(' ')]));

function FadeCell({ which, sec, curve }: { which: 'in' | 'out'; sec: number; curve: FadeCurve }) {
  const setFade = useStore((s) => s.setFade);
  const setFadeCurve = useStore((s) => s.setFadeCurve);
  const at = CURVES.findIndex((c) => c.id === curve);
  const next = CURVES[(at + 1) % CURVES.length];
  const text = (v: number) => (v > 0 && v < 0.1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(1)}s`);
  return (
    <div className="baycell">
      <span className="spec baylabel">FADE {which.toUpperCase()}</span>
      <div className="bayrow">
        <div className="stepper" role="group" aria-label={`Fade ${which} seconds`}>
          <button onClick={() => setFade(which, Math.max(0, +(sec - 0.5).toFixed(1)))} aria-label="Decrease">−</button>
          <Scrub label={`Fade ${which}`} value={sec} min={0} max={600} step={0.1} perPx={0.05} notch={0.5} home={0}
            format={text} title="Seconds · drag, wheel, or click and type"
            onChange={(v) => setFade(which, v)} />
          <button onClick={() => setFade(which, +(sec + 0.5).toFixed(1))} aria-label="Increase">+</button>
        </div>
        <button className="curvebtn" onClick={() => setFadeCurve(which, next.id)}
          aria-label={`Fade ${which} shape: ${CURVES[at]?.name}`}
          title={`Shape: ${CURVES[at]?.name} · click for ${next.name}`}>
          <svg viewBox="0 0 18 12" width="18" height="12" aria-hidden="true"
            style={which === 'out' ? { transform: 'scaleX(-1)' } : undefined}>
            <path d={CURVE_PATH[curve]} />
          </svg>
          <span>{CURVES[at]?.label}</span>
        </button>
      </div>
    </div>
  );
}
