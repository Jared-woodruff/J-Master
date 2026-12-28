// Clean up, Problems: what is wrong with the song, in plain words, with a
// button for each that puts it right, and one for all of them. What would
// change the music itself, and what nothing can put right, stands apart: it
// is never counted as something to fix. Nothing is changed until a button
// is pressed (or you asked for it on every new song), and every fix can be
// taken out again.
import { useRef, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import type { DiagIssue } from '../state/diagnosis';
import { checkState, clippedOf, problemsOf, putRight, strayBass, straySide, type CheckState } from '../lib/step-status';
import { bpmText, driftRange, mmss, slipText } from '../lib/tempo-text';
import { dbtpText, lufsText } from '../lib/level-text';
import { Tick } from './Choice';
import { Highs } from './Highs';
import { Icon, type IconName } from './Icon';

/** The ids of the fixes that are in. */
function useFixed(): ReadonlySet<string> {
  const ids = useStore((s) => problemsOf(s).fixed.map((i) => i.id).join(' '));
  return new Set(ids.split(' '));
}

export function Problems() {
  const issues = useStore((s) => s.diagIssues);
  const listening = useStore((s) => s.tempo === null);
  const tempo = useStore((s) => !!s.tempo?.drift || s.driftRepair !== null || s.repairing !== null);
  const clipped = useStore((s) => clippedOf(s) !== null);
  const right = useStore(putRight);
  const bass = useStore(strayBass);
  const side = useStore(straySide);
  const autoFix = useStore((s) => s.autoFix);
  const fixed = useFixed();
  // Set by hand, it is in sight; put in by its button, it has a row of its own above.
  const [highs, setHighs] = useState(() => {
    const s = useStore.getState();
    return (s.airRestore > 0 && !fixed.has('air')) || (s.deshimmer > 0 && !fixed.has('shimmer'));
  });
  const col = useRef<HTMLDivElement>(null);
  const st = () => useStore.getState();
  const adjust = (which: 'air' | 'shimmer') => {
    setHighs(true);
    requestAnimationFrame(() => {
      const slider = col.current?.querySelectorAll<HTMLElement>('#highs [role=slider]')[which === 'air' ? 0 : 1];
      slider?.scrollIntoView({ block: 'nearest' });
      slider?.focus();
    });
  };

  const faults = issues.filter((i) => i.recommended);
  const asked = issues.filter((i) => !i.recommended);
  const open = faults.filter((i) => !fixed.has(i.id)).length;
  const yours = asked.length > 0 || tempo || clipped;
  const clear = open === 0 && !listening;
  const stray = bass || side !== 'none';

  return (
    <div className="cols wide-first">
      <div className="col" ref={col}>
        <header className={`colhead ${clear ? 'clear' : ''}`}>
          {clear && <Icon name="check" size={32} />}
          <h3 className={clear ? 'display' : undefined}>
            {open > 0 ? `${open} ${open === 1 ? 'problem' : 'problems'} to fix`
              : listening ? 'Listening to the song…'
              : right > 0 ? `${right} ${right === 1 ? 'problem' : 'problems'} fixed`
              : yours ? 'Nothing to fix'
              : 'No problems found'}
          </h3>
          {open > 1 && (
            <button type="button" className="btn btn-accent" onClick={() => st().applyDiagFixes()}
              title="Every fix below, in one go. Undo takes them all back">{open === 2 ? 'Fix both' : `Fix all ${open}`}</button>
          )}
        </header>
        {faults.length > 0 || stray ? (
          <ul className="fixes">
            {faults.map((i) => (
              <Fix key={i.id} issue={i} done={fixed.has(i.id)} lead={open === 1}
                adjust={i.id === 'air' || i.id === 'shimmer' ? () => adjust(i.id as 'air' | 'shimmer') : undefined} />
            ))}
            {side !== 'none' && (
              <Stray name={side === 'flip' ? 'One side is turned over' : `The ${side} side plays on both`} onUndo={() => st().setSourceFix('none')} />
            )}
            {bass && <Stray name="The bass is centred" onUndo={() => st().setBassMono(false)} />}
          </ul>
        ) : !yours && !listening && <p className="note">This song came in clean.</p>}

        {yours && (
          <section>
            <header className="yourcall"><h3>For you to decide</h3><p className="note">J-Master does none of this by itself.</p></header>
            <ul className="fixes">
              <TempoRow />
              {asked.map((i) => <Fix key={i.id} issue={i} done={fixed.has(i.id)} />)}
              {clipped && (
                <FixRow yours done={false} name="The peaks are clipped"
                  why="The loudest moments were cut flat before the song got here. It can sound rough: if you hear it, make or export the song again." />
              )}
            </ul>
          </section>
        )}
        <footer className="besides">
          <Highs open={highs} onOpen={setHighs} />
          <Tick label="Fix the problems of every new song right away" on={autoFix} onChange={(on) => st().setAutoFix(on)}
            title="As soon as a song opens. What changes the music itself stays your decision" />
        </footer>
      </div>
      <Checked fixed={fixed} />
    </div>
  );
}

function Fix({ issue, done, lead = false, adjust }: { issue: DiagIssue; done: boolean; lead?: boolean; adjust?: () => void }) {
  const st = () => useStore.getState();
  const tip = issue.action.type === 'ride' ? issue.action.tip : null;
  return (
    <FixRow done={done} yours={!issue.recommended} title={issue.spec} name={issue.label} why={issue.why}>
      {tip && done && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { st().setRideLane(tip.key); st().go('time'); }}>Show me</button>
      )}
      {adjust && done && <button type="button" className="btn btn-sm btn-ghost" onClick={adjust}>More or less</button>}
      {done ? (
        <>
          <span className="fixdone">{issue.recommended ? 'Fixed' : 'Done'}</span>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => st().unfixIssue(issue.id)}>Undo</button>
        </>
      ) : (
        <button type="button" className={`btn ${lead ? 'btn-accent' : 'btn-secondary'}`} onClick={() => st().fixIssue(issue.id)}>{issue.fixLabel}</button>
      )}
    </FixRow>
  );
}

/** A fix that is on although nothing in this song asks for it. */
function Stray({ name, onUndo }: { name: string; onUndo: () => void }) {
  return (
    <FixRow done name={name} why="This song doesn’t need it any more.">
      <button type="button" className="btn btn-sm btn-secondary" onClick={onUndo}>Undo</button>
    </FixRow>
  );
}

/** One thing found in the song: what it is, and the button that sees to it. A fault wears a warning; what is for you to decide doesn't. */
export function FixRow({ done, yours = false, name, why, title, children }: {
  done: boolean; yours?: boolean; name: string; why: ReactNode; title?: string; children?: ReactNode;
}) {
  return (
    <li className={`fix ${done ? 'done' : yours ? 'yours' : ''}`} title={title}>
      <Icon name={done ? 'check' : yours ? 'info' : 'alert'} />
      <div className="fixtext"><strong>{name}</strong><span>{why}</span></div>
      {children && <div className="fixgo">{children}</div>}
    </li>
  );
}

/** A tempo that drifts: put right on a sheet of its own, because it makes a new version of the whole song. */
function TempoRow() {
  const tempo = useStore((s) => s.tempo);
  const repair = useStore((s) => s.driftRepair);
  const repairing = useStore((s) => s.repairing);
  const st = () => useStore.getState();
  const openIt = () => st().openRepair(true);
  const drift = tempo?.drift ?? null;

  if (repairing) {
    return (
      <FixRow yours done={false} name="Steadying the tempo" why={<span className="progress-track"><span className="progress-fill" style={{ width: `${repairing.pct * 100}%` }} /></span>}>
        <button type="button" className="btn btn-sm btn-secondary" onClick={openIt}>Show it</button>
      </FixRow>
    );
  }
  if (repair) {
    return (
      <FixRow done name={`The tempo is steady at ${bpmText(repair.targetBpm)} BPM`} why="The steadied song plays in place of your file, which stays as it was.">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void st().saveRepairedWav()}
          title="The steadied song by itself, without the master, to use in another program">Save as WAV</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={openIt}>Change</button>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => st().revertRepair()}>Undo</button>
      </FixRow>
    );
  }
  if (!drift || !tempo) return null;
  const show = () => {
    const s = st();
    const total = s.source?.durationSec ?? 0;
    const first = drift.regions[0];
    s.setTempoLane(true);
    if (first && first.endSec - first.startSec < total * 0.8) {
      const pad = Math.max(4, (first.endSec - first.startSec) * 0.08);
      s.focusWave(Math.max(0, first.startSec - pad), Math.min(total, first.endSec + pad));
    } else s.focusWave(0, total);
  };
  return (
    <FixRow yours done={false} name="The tempo drifts"
      title={`A steady beat laid over the song would be up to ${slipText(drift, tempo.bpm)} off`}
      why={`It goes from ${driftRange(drift)}, so a video or a loop won’t stay in time with it.`}>
      <button type="button" className="btn btn-sm btn-ghost" onClick={show} title="Draw the tempo under the waveform">Show me</button>
      <button type="button" className="btn btn-secondary" onClick={openIt}>Steady the tempo</button>
    </FixRow>
  );
}

/** The mark of a check, by how it stands. */
export const CHECK_ICON: Record<CheckState, IconName> = { pass: 'check', fixed: 'check', open: 'alert', yours: 'info' };

/** Everything that was looked at, the good with the bad. */
function Checked({ fixed }: { fixed: ReadonlySet<string> }) {
  const checks = useStore((s) => s.diagChecks);
  const issues = useStore((s) => s.diagIssues);
  const listening = useStore((s) => s.tempo === null);
  return (
    <div className="col">
      <header className="colhead"><h3>What was checked</h3></header>
      <ul className="checks">
        {checks.map((c) => {
          const how = checkState(c, issues, fixed);
          return (
            <li key={c.id} className={how} title={c.detail}>
              <Icon name={CHECK_ICON[how]} size={16} />
              <span>{c.label}</span><b>{how === 'fixed' ? 'Fixed' : c.spec}</b>
            </li>
          );
        })}
        {listening && <li className="wait"><span className="lamp signal" /><span>Tempo</span><b>Listening…</b></li>}
      </ul>
      <Measurements />
    </div>
  );
}

function Measurements() {
  const s = useStore((x) => x.source);
  if (!s) return null;
  const heard = s.lufs > -70 && s.truePeakDb > -150;
  const rows: [string, string, string][] = heard ? [
    ['Loudness', lufsText(s.lufs), 'Measured over the whole song (EBU R 128)'],
    ['True peak', dbtpText(s.truePeakDb), 'The highest the sound gets once it is played'],
    ['Peak to loudness', `${(s.truePeakDb - s.lufs).toFixed(1)} dB`, 'Under 8 dB is squashed already, over 14 dB is very dynamic'],
    ['Loudness range', `${s.lra.toFixed(1)} LU`, 'How far the quiet parts and the loud parts are from each other'],
    ['Loudest 3 seconds', lufsText(s.maxShortTerm), ''],
    ['Loudest moment', lufsText(s.maxMomentary), 'Over 400 milliseconds'],
  ] : [];
  return (
    <details className="more">
      <summary>Measurements</summary>
      <dl className="facts">
        {rows.map(([name, value, tip]) => <div key={name} title={tip || undefined}><dt>{name}</dt><dd className="num">{value}</dd></div>)}
        <div><dt>Length</dt><dd className="num">{mmss(s.durationSec)}</dd></div>
      </dl>
    </details>
  );
}
