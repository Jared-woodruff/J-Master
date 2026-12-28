// The four steps, always in the same place once one is open: where you are,
// how each one stands, and the way to any other.
import { useStore } from '../state/store';
import { STEPS, stepOf, type Step } from '../lib/places';
import { stepStatus } from '../lib/step-status';
import { changesText } from '../lib/what-was-done';
import { Icon } from './Icon';

export function StepBar() {
  const at = useStore((s) => stepOf(s.place)?.id ?? null);
  const go = useStore((s) => s.go);
  const made = useStore(changesText);
  const exporting = useStore((s) => s.exporting !== null);
  return (
    <nav className="steps" aria-label="Steps" inert={exporting}>
      <button type="button" className="stepcell all" onClick={() => go('start')}
        title={`${made ? 'What J-Master did, each with a switch, and all' : 'All'} four steps at a glance · 0`}>
        <Icon name="steps" />
        <span className="steptext"><span className="stepname">Overview</span>{made && <span className="stepstate">{made}</span>}</span>
      </button>
      {STEPS.map((step, i) => <StepCell key={step.id} step={step} n={i + 1} on={at === step.id} />)}
    </nav>
  );
}

function StepCell({ step, n, on }: { step: Step; n: number; on: boolean }) {
  const text = useStore((s) => stepStatus(step.id, s).text);
  const brief = useStore((s) => stepStatus(step.id, s).brief) ?? text;
  const tone = useStore((s) => stepStatus(step.id, s).tone);
  const goStep = useStore((s) => s.goStep);
  return (
    <button type="button" className={`stepcell ${on ? 'on' : ''}`} aria-current={on ? 'step' : undefined}
      onClick={() => goStep(step.id)} title={`${step.hint} · ${n}`}>
      <span className="stepnum" aria-hidden="true">{n}</span>
      <span className="steptext">
        <span className="stepname">{step.name}</span>
        <span className={`stepstate ${tone}`}><span className="full">{text}</span><span className="brief">{brief}</span></span>
      </span>
    </button>
  );
}
