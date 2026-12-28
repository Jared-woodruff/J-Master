// The open step: its tabs, what is behind the one you are on, and the way
// on to the next step. One orange button at a time leads the eye: the fixes
// while there is something to fix, the next step when there isn't.
import type { ReactNode } from 'react';
import { useStore } from '../state/store';
import { nextStep, stepOf, type Place, type Tab } from '../lib/places';
import { inPlay, problemsOf } from '../lib/step-status';
import { Icon } from './Icon';
import { Problems } from './Problems';
import { Edges } from './Edges';
import { StyleTab } from './StyleTab';
import { Equaliser } from './Equaliser';
import { Parts } from './Parts';
import { OverTime } from './OverTime';
import { MatchTab } from './MatchTab';
import { Loudness } from './Loudness';
import { ExportTab } from './ExportTab';

const BODY: Record<Exclude<Place, 'start'>, ReactNode> = {
  problems: <Problems />, edges: <Edges />,
  style: <StyleTab />, parts: <Parts />, eq: <Equaliser />, time: <OverTime />, match: <MatchTab />,
  loudness: <Loudness />,
  export: <ExportTab />,
};

/** A step with one screen asks what that screen is for. */
const TITLE: Partial<Record<Place, string>> = {
  loudness: 'Where will the song be played?', export: 'Which files do you need?',
};

export function Stage() {
  const place = useStore((s) => s.place);
  const saved = useStore((s) => s.exportStats !== null);
  const step = stepOf(place);
  if (!step || place === 'start') return null;
  const next = nextStep(step);
  return (
    <section className="stage" aria-label={step.name}>
      <header className="tabrow">
        {step.tabs.length > 1
          ? <div className="tabs" role="tablist" aria-label={step.name}>{step.tabs.map((t) => <TabButton key={t.place} tab={t} on={t.place === place} />)}</div>
          : <h2>{place === 'export' && saved ? step.name : TITLE[place]}</h2>}
        {next && <NextButton to={next.id} name={next.name} />}
      </header>
      {/* A new tab starts at its top, and what ran only in the old one has ended with it. */}
      <div className={`stagebody ${place}`} key={place} role={step.tabs.length > 1 ? 'tabpanel' : undefined}>
        {BODY[place]}
      </div>
    </section>
  );
}

function TabButton({ tab, on }: { tab: Tab; on: boolean }) {
  const lit = useStore((s) => inPlay(tab.place, s));
  const go = useStore((s) => s.go);
  return (
    <button type="button" role="tab" aria-selected={on} className="tab" title={lit ? `${tab.hint} · in use` : tab.hint} onClick={() => go(tab.place)}>
      {tab.name}{lit && <span className="lamp signal" role="img" aria-label="in use" />}
    </button>
  );
}

function NextButton({ to, name }: { to: Parameters<ReturnType<typeof useStore.getState>['goStep']>[0]; name: string }) {
  const goStep = useStore((s) => s.goStep);
  // While there are fixes to put in, theirs is the orange button.
  const waits = useStore((s) => s.place === 'problems' && problemsOf(s).open.length > 0);
  return (
    <button type="button" className={`btn ${waits ? 'btn-secondary' : 'btn-accent'} nextbtn`} onClick={() => goStep(to)}>
      Next: {name}<Icon name="next" size={18} />
    </button>
  );
}
