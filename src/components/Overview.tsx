// The first thing after a song opens: one button that does all of it, and
// under it the four steps that button takes. Each is a card that shows how
// the song stands and says, in the words of somebody who wants something,
// what can be done there. After the button has run, everything it did has a
// switch of its own.
import { useMemo, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { loudnessStory } from '../lib/level-text';
import { slopeDb, spectrumBands, xToHz } from '../lib/meter-math';
import { STEPS, type Step, type Tab } from '../lib/places';
import { checkState, formatText, inPlay, problemsOf, putRight, signed, toDecide, soundUntouched, stepStatus, styleOf, workedOn } from '../lib/step-status';
import { exportNames, useTyped } from '../lib/export-names';
import { useCover } from '../lib/use-cover';
import { changesOf, type Change } from '../lib/what-was-done';
import { Tick } from './Choice';
import { Icon } from './Icon';
import { CHECK_ICON } from './Problems';

export function Overview() {
  return (
    <section className="overview" aria-label="Overview">
      <OverviewHead />
      <div className="cards">
        {STEPS.map((step, i) => <StepCard key={step.id} step={step} n={i + 1} />)}
      </div>
    </section>
  );
}

function OverviewHead() {
  const busy = useStore((s) => s.masterItBusy);
  const done = useStore((s) => s.masterItReport !== null);
  const yours = useStore(toDecide);
  const begun = useStore(workedOn);
  const left = useStore((s) => (soundUntouched(s) ? null : styleOf(s).name ?? ''));
  const go = useStore((s) => s.go);
  const masterIt = () => void useStore.getState().masterIt();
  const exportIt = <button type="button" className="btn btn-xl btn-accent" onClick={() => go('export')} title="Choose a format and save the master · E">Export</button>;

  if (busy) {
    return (
      <header className="ovhead">
        <h1 className="display">Listening to the song</h1>
        <p>It takes a few seconds to hear what the song needs.</p>
        <div className="ovgo"><button type="button" className="btn btn-xl btn-accent" disabled>Master it for me</button><div className="loadbar"><span /></div></div>
      </header>
    );
  }
  if (done) {
    return (
      <header className="ovhead">
        <h1 className="display">Mastered</h1>
        <p>Press play, then switch between Before and After to hear what changed. Untick anything you don’t want.</p>
        <Changes />
        <div className="ovgo">
          {exportIt}
          {yours > 0 && (
            <button type="button" className="btn btn-xl btn-secondary" onClick={() => go('problems')}
              title="What would change the music itself, or can’t be put right, J-Master leaves to you">{yours === 1 ? 'One thing' : `${yours} things`} to decide</button>
          )}
          <button type="button" className="btn btn-xl btn-ghost" onClick={() => useStore.getState().undoMasterIt()}
            title="Back to how it was before J-Master did anything. One undo brings it all back">Undo everything</button>
        </div>
      </header>
    );
  }
  if (begun) {
    return (
      <header className="ovhead">
        <h1 className="display">Your master so far</h1>
        <p>Switch between Before and After to hear what changed. Open a step to go on, or export it as it is.</p>
        <div className="ovgo">
          {exportIt}
          <button type="button" className="btn btn-xl btn-secondary" onClick={masterIt}
            title="Fixes what is wrong, picks a style that suits the song and sets the loudness. One Undo takes it all back">Master it for me</button>
        </div>
      </header>
    );
  }
  return (
    <header className="ovhead">
      <h1 className="display">Ready to master</h1>
      <p>
        {left !== null
          ? `It still has the ${left ? `style of your last song, ${left}. Keep it` : 'settings of your last song. Keep them'}, or let J-Master listen to this one, fix what is wrong and pick a style that suits it.`
          : 'J-Master listens to the song, fixes what is wrong, picks a style that suits it and sets the loudness. You can change everything afterwards.'}
      </p>
      <div className="ovgo">
        <button type="button" className="btn btn-xl btn-accent" onClick={masterIt}>Master it for me</button>
        <span className="note">or open a step and do it yourself</span>
      </div>
    </header>
  );
}

/** Everything it did, each with its switch. */
function Changes() {
  // (As one string: a list made anew for every frame would draw it again each time.)
  const list = useStore((s) => JSON.stringify(changesOf(s)));
  const setChange = useStore((s) => s.setChange);
  return (
    <ul className="changes" aria-label="What J-Master did">
      {(JSON.parse(list) as Change[]).map((c) => (
        <li key={c.id}><Tick label={c.text} on={c.on} title={c.why} onChange={(on) => setChange(c.id, on)} /></li>
      ))}
    </ul>
  );
}

/** What each card shows of its step: always this song, never an illustration. */
const PICTURE: Record<Step['id'], ReactNode> = {
  clean: <CleanPicture />, sound: <SoundPicture />, loudness: <LoudnessPicture />, export: <ExportPicture />,
};

function StepCard({ step, n }: { step: Step; n: number }) {
  const text = useStore((s) => stepStatus(step.id, s).text);
  const tone = useStore((s) => stepStatus(step.id, s).tone);
  const goStep = useStore((s) => s.goStep);
  return (
    <article className="card">
      {/* The whole card is a button; the ways in stand on top of it. */}
      <button type="button" className="cardgo" onClick={() => goStep(step.id)} aria-label={`${step.name}: ${text}`} title={`${step.hint} · ${n}`} />
      <header className="cardhead">
        <span className="cardnum display" aria-hidden="true">{n}</span>
        <h2 className="display">{step.name}</h2>
      </header>
      <p className={`cardstate ${tone}`}>{text}</p>
      <div className={`cardpic ${step.id}`}>{PICTURE[step.id]}</div>
      <ul className="wishes">
        {step.tabs.map((t) => <Wish key={t.place} tab={t} />)}
      </ul>
    </article>
  );
}

/** What there is to do about problems, as they stand. */
function wishFor(s: ReturnType<typeof useStore.getState>, tab: Tab): string {
  if (tab.place !== 'problems' || problemsOf(s).open.length > 0) return tab.wish;
  return toDecide(s) > 0 ? 'See what is left to decide' : putRight(s) > 0 ? 'See what was fixed' : 'See what was checked';
}

function Wish({ tab }: { tab: Tab }) {
  const text = useStore((s) => wishFor(s, tab));
  // (Problems says how it stands in words.)
  const on = useStore((s) => tab.place !== 'problems' && inPlay(tab.place, s));
  const go = useStore((s) => s.go);
  return (
    <li>
      <button type="button" onClick={() => go(tab.place)} title={on ? `${tab.name}: in use` : tab.name}>
        {text}{on && <span className="lamp signal" role="img" aria-label="in use" />}<Icon name="next" size={16} />
      </button>
    </li>
  );
}

/** Everything that was looked at, and how it stands now. */
function CleanPicture() {
  const checks = useStore((s) => s.diagChecks);
  const issues = useStore((s) => s.diagIssues);
  const fixed = useStore((s) => problemsOf(s).fixed.map((i) => i.id).join(' '));
  const done = new Set(fixed.split(' '));
  return (
    <ul className="pic-checks">
      {checks.map((c) => {
        const how = checkState(c, issues, done);
        return <li key={c.id} className={how}><Icon name={CHECK_ICON[how]} size={16} />{c.label}</li>;
      })}
    </ul>
  );
}

const BARS = 28;
/** The quietest bar stands this far under the loudest, dB. */
const DEEP = 42;

/** A spectrum as the ear weighs it: level for a balanced song. */
function heard(db: Float32Array | null | undefined): number[] | null {
  if (!db || db.length === 0) return null;
  const bands = new Float32Array(BARS);
  spectrumBands(db, engine.sampleRate, bands);
  return Array.from(bands, (v, i) => v + slopeDb(xToHz((i + 0.5) / BARS)));
}

/**
 * The song's own balance, bass at the left and highs at the right: grey as
 * it came, orange as the master has it, with a line at each bar where it
 * was. Both at the same loudness, so that only the sound differs.
 */
function Balance({ changed }: { changed: boolean }) {
  const source = useStore((s) => s.source);
  // The engine keeps the master's; it is there anew whenever one has landed.
  const landed = useStore((s) => s.masterEstimate);
  const { was, is } = useMemo(() => {
    const before = source && heard(engine.readAverageDb());
    if (!before) return { was: [], is: null };
    const master = changed ? engine.processedPreview : null;
    const turn = master ? master.integrated - source.lufs : 0;
    const after = heard(master?.averageDb)?.map((v) => v - turn) ?? null;
    const top = Math.max(...before, ...(after ?? []));
    const tall = (v: number) => Math.max(0, 1 - (top - v) / DEEP);
    return { was: before.map(tall), is: after?.map(tall) ?? null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, landed, changed]);
  return (
    <div className="pic-balance">
      <div className={`balance ${is ? 'after' : ''}`} aria-hidden="true">
        {was.map((v, i) => (
          <i key={i}><span style={{ height: `${(is?.[i] ?? v) * 100}%` }} />{is && <b style={{ bottom: `${v * 100}%` }} />}</i>
        ))}
      </div>
      <div className="ends"><span>Bass</span><span>Highs</span></div>
    </div>
  );
}

function SoundPicture() {
  return <Balance changed={!useStore(soundUntouched)} />;
}

/** The two ends of the scale, LUFS. */
const QUIET = -30, LOUD = -6;
const along = (lufs: number): string => `${Math.max(0, Math.min(1, (lufs - QUIET) / (LOUD - QUIET))) * 100}%`;

/** Quiet to loud, with where the song came in and where the master goes out, and what that comes to. */
function LoudnessPicture() {
  const before = useStore((s) => (s.source && s.source.lufs > -69 ? s.source.lufs : null));
  const after = useStore((s) => (s.masterEstimate?.measured ? s.masterEstimate.lufs : s.targetLufs));
  return (
    <>
      <div className="lscale">
        {before !== null && (
          <span className="lmark before" style={{ left: along(before) }}><span>Before</span><b className="num">{signed(before)}</b></span>
        )}
        <i className="lbase" />
        <span className="lmark after" style={{ left: along(after) }}><span>After</span><b className="num">{signed(after)}</b></span>
        <span className="lend">Quiet</span><span className="lend loud">Loud</span>
      </div>
      <p className="note">{loudnessStory(before, after)}</p>
    </>
  );
}

function ExportPicture() {
  const format = useStore((s) => formatText(s).split(', ')[0]);
  const cover = useCover(useStore((s) => s.coverArt));
  const typed = useTyped();
  const title = useStore((s) => exportNames(s, typed).title), artist = useStore((s) => s.meta.artist);
  return (
    <div className="outgoing">
      <div className="sleeve">{cover ? <img src={cover} alt="" /> : <span className="display">{format}</span>}</div>
      <div><b title={title}>{title}</b><span className="note">{artist}</span></div>
    </div>
  );
}
