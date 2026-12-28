// Steady the tempo: stretches a song whose tempo drifts onto one steady
// beat, pitch unchanged (src/audio/analysis/repair.ts). Shows the drift,
// lets you pick the tempo, says what it will do before it runs, and follows
// it while it stretches. The file on disk is never touched: the steadied
// song plays in its place until it is undone, and can be saved as a WAV of
// its own.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { deskInUse } from '../state/desk';
import { engine, type TempoDrift, type TempoInfo } from '../audio/engine';
import { planRepair, REPAIR_MAX_STRETCH } from '../audio/analysis/repair';
import { bpmText, mmss } from '../lib/tempo-text';
import { Seg } from './Choice';
import { Sheet } from './Sheet';

type Choice = 'start' | 'average' | 'custom';

/** Past this much, it runs but asks for a careful listen (past REPAIR_MAX_STRETCH it is refused). */
const WARN_STRETCH = 0.1;

/** A tempo a grid would be set to: the whole number when it's that close, else a tenth. */
function gridBpm(bpm: number): number {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) <= 0.3 ? whole : Math.round(bpm * 10) / 10;
}

function pct(x: number): string {
  return `${(Math.abs(x) * 100).toFixed(1)}%`;
}

export function RepairDialog() {
  const open = useStore((s) => s.repairOpen);
  const source = useStore((s) => s.source);
  return open && source ? <Repair /> : null;
}

function Repair() {
  const source = useStore((s) => s.source);
  const tempo = useStore((s) => s.tempo);
  const repair = useStore((s) => s.driftRepair);
  const repairing = useStore((s) => s.repairing);
  const loading = useStore((s) => s.loading);
  const inUse = useStore(deskInUse);
  const { openRepair, repairDrift, cancelRepair } = useStore.getState();
  const [choice, setChoice] = useState<Choice>('start');
  const [custom, setCustom] = useState('');

  // What a repair starts from: the file's own analysis, even while a
  // repair plays (re-read when the song or its analysis changes).
  const base = useMemo(() => engine.repairBase(), [source, tempo]);
  const startBpm = base ? gridBpm(base.tempo.drift?.refBpm ?? base.tempo.bpm) : 0;
  const avgBpm = base ? gridBpm(base.tempo.bpm) : 0;

  // Opening shows the tempo in force: the repair's, else where the song sets out.
  useEffect(() => {
    const t = useStore.getState().driftRepair?.targetBpm;
    if (t === undefined || t === startBpm) { setChoice('start'); setCustom(String(startBpm || '')); }
    else if (t === avgBpm) { setChoice('average'); setCustom(String(avgBpm)); }
    else { setChoice('custom'); setCustom(String(t)); }
  }, [startBpm, avgBpm]);

  const target = choice === 'start' ? startBpm : choice === 'average' ? avgBpm : Number(custom);
  const inRange = Number.isFinite(target) && target >= 40 && target <= 300;
  const curve = base?.tempo.curve ?? null;

  const plan = useMemo(() => {
    if (!base || !curve || !inRange) return null;
    try {
      return planRepair(curve, target, engine.sampleRate, Math.round(base.durationSec * engine.sampleRate));
    } catch {
      return null;
    }
  }, [base, curve, target, inRange]);

  const busy = repairing !== null;
  const worst = plan ? Math.max(plan.maxStretch, -plan.minStretch) : 0;
  const tooFar = worst > REPAIR_MAX_STRETCH;
  const same = repair !== null && Math.abs(repair.targetBpm - target) < 0.005;
  const delta = plan && base ? plan.outLength / engine.sampleRate - base.durationSec : 0;
  const slower = plan && plan.maxStretch > 0.0005 ? `up to ${pct(plan.maxStretch)} slower` : '';
  const faster = plan && plan.minStretch < -0.0005 ? `up to ${pct(plan.minStretch)} faster` : '';
  const phase = !repairing ? ''
    : repairing.pct < 0.04 ? 'Getting the song ready'
    : repairing.pct < 0.999 ? 'Stretching the song'
    : 'Checking the result';

  return (
    <Sheet title="Steady the tempo" className="repairsheet" onClose={() => openRepair(false)}
      foot={busy ? (
        <button type="button" className="btn btn-secondary" onClick={cancelRepair}>Stop</button>
      ) : (
        <>
          <button type="button" className="btn btn-secondary" onClick={() => openRepair(false)}>Cancel</button>
          <button type="button" className="btn btn-accent" disabled={!plan || tooFar || same || loading || inUse}
            onClick={() => void repairDrift(target)}>{same ? 'Steady at this tempo' : inRange ? `Steady it at ${bpmText(target)} BPM` : 'Steady it'}</button>
        </>
      )}>
      {!base || !curve ? <p className="note">Listening for the beat…</p> : (
        <>
          <DriftChart tempo={base.tempo} drift={base.tempo.drift ?? null} durSec={base.durationSec} target={inRange ? target : null} />
          <div className="tempochoice">
            <Seg label="The tempo to keep" value={choice} disabled={busy} onPick={setChoice} options={[
              { id: 'start', label: `As it starts: ${bpmText(startBpm)}`, title: 'The tempo the song has before it drifts' },
              { id: 'average', label: `Its average: ${bpmText(avgBpm)}`, title: 'The length of the song changes least' },
              { id: 'custom', label: 'My own' },
            ]} />
            {choice === 'custom' && (
              <label className="field short"><input type="number" min={40} max={300} step={0.1} value={custom} disabled={busy}
                aria-label="Tempo in BPM" onChange={(e) => setCustom(e.target.value)} /><span>BPM</span></label>
            )}
          </div>
          {plan && !tooFar && (
            <dl className="facts">
              <div><dt>Length</dt><dd>{mmss(base.durationSec)} becomes {mmss(base.durationSec + delta)}</dd></div>
              <div><dt>Speed</dt><dd>{[slower, faster].filter(Boolean).join(', ') || 'Hardly changes'}</dd></div>
            </dl>
          )}
          <div className="tempowill" role="status">
            {repairing ? (
              <div className="rendering">
                <span>{phase}</span><span className="num">{Math.round(repairing.pct * 100)}%</span>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${repairing.pct * 100}%` }} /></div>
              </div>
            ) : (
              <p className={`note ${inUse || tooFar || worst > WARN_STRETCH ? 'warn' : ''}`}>
                {inUse ? 'Stems or recordings lie over this song, and they would no longer fit it. Remove them under Vocals, drums, bass first.'
                  : !inRange ? 'Choose a tempo from 40 to 300 BPM.'
                  : tooFar ? `That is more than ${pct(REPAIR_MAX_STRETCH)} away from the song. Choose a tempo closer to it.`
                  : worst > WARN_STRETCH ? 'That is a big change. Listen closely to the drums and the bass afterwards.'
                  : 'The notes keep their pitch, and your file stays as it is. You can undo it at any time.'}
              </p>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

/** The tempo along the song, where it drifts, and the steady one it would get. */
function DriftChart({ tempo, drift, durSec, target }: { tempo: TempoInfo; drift: TempoDrift | null; durSec: number; target: number | null }) {
  const curve = tempo.curve;
  if (!curve) return null;
  const W = 600, H = 132, L = 46, T = 10, B = 24;
  const vals = [...curve.bpm.filter(Number.isFinite), ...(target ? [target] : [])];
  const lo = Math.min(...vals) - 0.4, hi = Math.max(...vals) + 0.4;
  const x = (sec: number) => L + (sec / durSec) * (W - L);
  const y = (bpm: number) => T + (1 - (bpm - lo) / (hi - lo)) * (H - T - B);
  const pts = curve.bpm
    .map((v, i) => (Number.isFinite(v) ? `${x(curve.startSec + i * curve.stepSec).toFixed(1)},${y(v).toFixed(1)}` : ''))
    .filter(Boolean).join(' ');
  const high = Math.max(...curve.bpm.filter(Number.isFinite)), low = Math.min(...curve.bpm.filter(Number.isFinite));
  return (
    <svg className="driftchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The tempo goes from ${bpmText(low)} to ${bpmText(high)} BPM`}>
      {drift?.regions.map((r) => (
        <rect key={r.startSec} x={x(r.startSec)} y={T} width={Math.max(1, x(r.endSec) - x(r.startSec))} height={H - T - B} className="drift-zone" />
      ))}
      <polyline points={pts} className="drift-curve" />
      {target !== null && <line x1={L} x2={W} y1={y(target)} y2={y(target)} className="drift-target" />}
      <text x={0} y={y(high) + 4}>{bpmText(high)}</text>
      {y(low) - y(high) > 16 && <text x={0} y={y(low) + 4}>{bpmText(low)}</text>}
      <text x={L} y={H - 4}>0:00</text>
      <text x={W} y={H - 4} textAnchor="end">{mmss(durSec)}</text>
    </svg>
  );
}
