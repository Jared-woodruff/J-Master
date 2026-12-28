// A style's fingerprint, beside its name: its eight settings as bars, up
// for more and down for less.
import { SETTINGS } from '../lib/settings';
import type { MacroValues } from '../audio/dsp/params';

const W = 5, GAP = 2, H = 24, MID = H / 2;

export function Print({ macros }: { macros: MacroValues }) {
  const width = SETTINGS.length * (W + GAP) - GAP;
  return (
    <svg className="print" viewBox={`0 0 ${width} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {SETTINGS.map((s, i) => {
        const v = Math.max(-1, Math.min(1, macros[s.key] - s.rest));
        const len = Math.abs(v) * MID;
        const x = i * (W + GAP);
        return len < 0.4
          ? <rect key={s.key} className="rest" x={x} y={MID - 0.5} width={W} height={1} />
          : <rect key={s.key} x={x} y={v > 0 ? MID - len : MID} width={W} height={len} />;
      })}
    </svg>
  );
}
