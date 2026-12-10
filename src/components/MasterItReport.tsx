// The AUTO-MASTER decision sheet: what was measured, what was chosen, why.
import { Fragment } from 'react';
import { useStore } from '../state/store';
import { useSheetFocus } from '../lib/use-sheet-focus';

export function MasterItReport() {
  const report = useStore((s) => s.masterItReport);
  const close = useStore((s) => s.closeMasterItReport);
  const undoAll = useStore((s) => s.undoMasterIt);

  const sheetRef = useSheetFocus<HTMLDivElement>(!!report);

  if (!report) return null;

  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="dialog frame" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef} aria-label="Auto-master report" style={{ width: 480 }}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div>
          <div className="display dtitle">Mastered<span style={{ color: 'var(--signal-500)' }}>.</span></div>
          <div className="spec dsub" title={`${report.presetName} · EVERY DECISION SHOWN · ADJUST ANYTHING`}>
            {report.presetName} · EVERY DECISION SHOWN · ADJUST ANYTHING
          </div>
        </div>

        <div className="statgrid">
          {report.reasons.map((r, i) => (
            <div className="row" key={i} style={{ alignItems: 'flex-start', gap: 8 }}>
              <span className="lamp run" aria-hidden="true" style={{ marginTop: 4 }} />
              {/* A long reason wraps between its phrases, never through one. */}
              <span className="spec" style={{ color: 'var(--text-body)', letterSpacing: '0.08em', whiteSpace: 'normal', minWidth: 0 }}>
                {r.split(' · ').map((part, j, all) => (
                  <Fragment key={j}><span className="nw">{part}{j < all.length - 1 ? ' ·' : ''}</span>{' '}</Fragment>
                ))}
              </span>
            </div>
          ))}
        </div>

        <div className="drow" style={{ justifyContent: 'space-between' }}>
          <button className="btn btn-secondary" onClick={undoAll}>
            UNDO ALL OF IT
          </button>
          <button className="btn btn-accent" onClick={close}>SOUNDS GOOD →</button>
        </div>
      </div>
    </div>
  );
}
