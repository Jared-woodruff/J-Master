import { useRef } from 'react';
import { useStore } from '../state/store';
import { PLATFORMS, type ClipMode } from '../audio/dsp/params';
import { Scrub } from './Scrub';

const CLIP: { id: ClipMode; label: string; title: string }[] = [
  { id: 'off', label: 'OUT', title: 'No clipper: the limiter does all the work' },
  { id: 'soft', label: 'SOFT', title: 'Rounds off the tallest peaks before the limiter: louder with less pumping, a little colour · 4× oversampled' },
  { id: 'hard', label: 'HARD', title: 'Shaves the tallest peaks flat before the limiter: the loudest, most forward option · best on drums-forward material · 4× oversampled' },
];

/**
 * Where an export of the console as it stands will land, from the
 * background solve: the line over the way out, so it is always in view.
 */
function Estimate() {
  const est = useStore((s) => s.masterEstimate);
  const pending = useStore((s) => s.previewPending);
  const failed = useStore((s) => s.previewFailed);
  const targetLufs = useStore((s) => s.targetLufs);
  const tooLong = useStore((s) => (s.source?.durationSec ?? 0) > 20 * 60);

  const HOW = 'What an export would measure right now: the whole track is rendered in the background each time the console settles, and playback runs at that same gain';
  let value: string;
  let detail: string;
  let lamp: 'run' | 'warn' | 'signal' | '' = 'run';
  if (est && !pending) {
    if (!est.measured) {
      value = 'TOO QUIET TO MEASURE';
      detail = 'It renders at unity gain, not at the target';
      lamp = 'warn';
    } else if (!est.reached) {
      value = `LANDS ${est.lufs.toFixed(1)} · ${(targetLufs - est.lufs).toFixed(1)} LU SHORT`;
      detail = 'The target is out of reach under this ceiling: lower the target, raise the ceiling, or bring CLIP in';
      lamp = 'warn';
    } else {
      value = `LANDS ${est.lufs.toFixed(1)} LUFS · ${est.truePeakDb.toFixed(1)} dBTP`;
      detail = `Limiter ${est.limiterMaxGrDb.toFixed(1)} dB at its deepest${est.clipMaxGrDb > 0.05 ? `, clip ${est.clipMaxGrDb.toFixed(1)} dB` : ''} · loudness range ${est.lra.toFixed(1)} LU`;
    }
  } else if (failed && !pending) {
    value = 'COULDN’T SOLVE';
    detail = 'The background render stopped (out of memory, most likely): it tries again at the next change, and an export still solves for itself';
    lamp = 'warn';
  } else if (pending || !tooLong) {
    value = 'SOLVING THE LOUDNESS…';
    detail = 'Rendering the whole track in the background';
    lamp = 'signal';
  } else {
    value = 'SOLVED ON EXPORT';
    detail = 'Over 20 minutes: solved when OUT is shown, or on export';
    lamp = '';
  }
  return (
    <div className={`estimate ${lamp === 'warn' ? 'warn' : ''} ${pending ? 'pending' : ''}`} role="status" title={`${detail} · ${HOW}`}>
      <span className={`lamp ${lamp}`} aria-hidden="true" />
      <span className="spec">{value}</span>
    </div>
  );
}

// ── the runway: loudness laid out left (quiet) to right (loud) ─────────
const RUN_LO = -18;
const RUN_HI = -6;
const run01 = (lufs: number): number => Math.max(0, Math.min(1, (lufs - RUN_LO) / (RUN_HI - RUN_LO)));
/**
 * Where the target sits among the places music goes, and where the export
 * will come down. Drag along it to set the target (the figure above it does
 * the same for the keyboard).
 */
function Runway() {
  const target = useStore((s) => s.targetLufs);
  const est = useStore((s) => s.masterEstimate);
  const nudgeTarget = useStore((s) => s.nudgeTarget);
  const ref = useRef<HTMLDivElement>(null);
  const put = (clientX: number, fine: boolean) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const raw = RUN_LO + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (RUN_HI - RUN_LO);
    const step = fine ? 0.1 : 0.5;
    nudgeTarget(Math.round(raw / step) * step - useStore.getState().targetLufs);
  };
  return (
    <div className="runway" aria-hidden="true"
      title="Quiet on the left, loud on the right · drag to set the target (Shift for tenths) · the square is where the export lands"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        put(e.clientX, e.shiftKey);
      }}
      onPointerMove={(e) => { if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) put(e.clientX, e.shiftKey); }}>
      <div className="runway-line" ref={ref}>
        {Array.from({ length: RUN_HI - RUN_LO + 1 }, (_, i) => (
          <i key={i} className="tick" style={{ left: `${(i / (RUN_HI - RUN_LO)) * 100}%` }} />
        ))}
        <i className="fill" style={{ transform: `scaleX(${run01(target)})` }} />
        <i className="at" style={{ left: `${run01(target) * 100}%` }} />
        {est?.measured && <i className={`lands ${est.reached ? '' : 'short'}`} style={{ left: `${run01(est.lufs) * 100}%` }} />}
      </div>
    </div>
  );
}

export function OutputBox() {
  const platformId = useStore((s) => s.platformId);
  const targetLufs = useStore((s) => s.targetLufs);
  const ceilingDb = useStore((s) => s.ceilingDb);
  const clipMode = useStore((s) => s.clipMode);
  const applyPlatform = useStore((s) => s.applyPlatform);
  const nudgeTarget = useStore((s) => s.nudgeTarget);
  const nudgeCeiling = useStore((s) => s.nudgeCeiling);
  const setClipMode = useStore((s) => s.setClipMode);
  const openExport = useStore((s) => s.openExport);

  return (
    <section className="outputbox" aria-label="Output">
      <div className="target-row">
        <div className="tgroup">
          <span className="spec">TARGET · LUFS</span>
          <div className="tval" role="group" aria-label="Loudness target">
            <button className="nudge" onClick={() => nudgeTarget(-0.5)} aria-label="Lower target">−</button>
            <Scrub className="big" label="Loudness target" value={targetLufs} min={-24} max={-6} step={0.1} perPx={0.05} notch={0.5}
              format={(v) => v.toFixed(1)} title="Integrated loudness, LUFS · drag, wheel, or click and type"
              onChange={(v) => nudgeTarget(v - targetLufs)} />
            <button className="nudge" onClick={() => nudgeTarget(0.5)} aria-label="Raise target">+</button>
          </div>
        </div>
        <div className="tgroup">
          <span className="spec">CEILING · dBTP</span>
          <div className="tval" role="group" aria-label="True-peak ceiling">
            <button className="nudge" onClick={() => nudgeCeiling(-0.1)} aria-label="Lower ceiling">−</button>
            <Scrub className="big" label="True-peak ceiling" value={ceilingDb} min={-3} max={-0.1} step={0.1} perPx={0.02} notch={0.1}
              format={(v) => v.toFixed(1)} title="The highest true peak the export may reach, dBTP · drag, wheel, or click and type"
              onChange={(v) => nudgeCeiling(v - ceilingDb)} />
            <button className="nudge" onClick={() => nudgeCeiling(0.1)} aria-label="Raise ceiling">+</button>
          </div>
        </div>
      </div>
      <Runway />
      <div className="platgrid" role="group" aria-label="Streaming platform targets">
        {PLATFORMS.map((p) => (
          <button
            key={p.id}
            className={platformId === p.id ? 'on' : ''} aria-pressed={platformId === p.id}
            onClick={() => applyPlatform(p.id)}
            title={p.spec}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="cliprow">
        <span className="spec" title="Before the limiter">CLIP</span>
        <div className="seg grow" role="group" aria-label="Peak clipper">
          {CLIP.map((c) => (
            <button key={c.id} className={clipMode === c.id ? 'on' : ''} aria-pressed={clipMode === c.id}
              title={c.title} onClick={() => setClipMode(c.id)}>{c.label}</button>
          ))}
        </div>
      </div>
      <Estimate />
      <button className="btn btn-accent rail-export" onClick={() => openExport(true)} title="Render and save the master · E">
        EXPORT →
      </button>
    </section>
  );
}
