// Clean up, Problems: the two repairs for the highs of generated songs and
// MP3s, by hand. A problem's own button sets them where they should be;
// this is for more or less of it.
import { useStore } from '../state/store';
import { HOW, pct } from '../lib/settings';
import { Tick } from './Choice';
import { Slider } from './Slider';

const FULL_TOP_HZ = 19500;
const khz = (hz: number): string => `${(hz / 1000).toFixed(1)} kHz`;

export function Highs({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <details className="more" id="highs" open={open} onToggle={(e) => onOpen(e.currentTarget.open)}>
      <summary>Repair the highs by hand</summary>
      <div className="twosliders">
        <TopEnd />
        <Shimmer />
      </div>
    </details>
  );
}

function TopEnd() {
  const amount = useStore((s) => s.airRestore);
  const cut = useStore((s) => s.source?.checks.cutoffHz ?? null);
  const from = useStore((s) => s.airRestoreHz);
  const short = cut !== null && cut < FULL_TOP_HZ;
  return (
    <div className="repair">
      <Slider label="Rebuild the top end" value={amount} min={0} max={1} rest={0} step={0.01} entryScale={100} ends={['Off', 'Strong']}
        format={pct} title={`Grows new highs out of the ones that are there, where the song stops short · ${HOW}`}
        onChange={(v) => useStore.getState().setAirRestore(v)} />
      <p className="note">
        {short ? `This song stops at ${khz(cut)}.`
          : amount > 0 ? `Adds highs above ${khz(from)}.`
          : 'This song has all its highs, so there is nothing to rebuild.'}
      </p>
    </div>
  );
}

function Shimmer() {
  const amount = useStore((s) => s.deshimmer);
  const solo = useStore((s) => s.shimmerSolo);
  const state = useStore((s) => s.shimmerState);
  const read = useStore((s) => Math.round(s.shimmerPct * 100));
  const flicker = useStore((s) => s.source?.checks.flicker ?? null);
  const st = () => useStore.getState();
  return (
    <div className="repair">
      <Slider label="Remove shimmer" value={amount} min={0} max={1} rest={0} step={0.01} entryScale={100} ends={['Off', 'All of it']}
        format={pct}
        title={`Evens out the metallic flicker of generated voices and cymbals. What moves together, like a hi-hat or a breath, is left alone · ${HOW}`}
        onChange={(v) => st().setDeshimmer(v)} />
      <p className="note" role="status">
        {amount > 0 && state === 'finding' ? `Finding the shimmer, ${read}%`
          : amount > 0 && state === 'failed' ? 'The song could not be read for shimmer.'
          : flicker === null ? 'This song has no top end to judge.'
          : flicker >= 0.6 ? `${Math.round(flicker * 100)}% of its highs flicker: you can hear it.`
          : `${Math.round(flicker * 100)}% of its highs flicker, too little to hear.`}
      </p>
      {amount > 0 && (
        <Tick label="Hear only what it takes away" on={solo} disabled={state !== 'ready'} onChange={(on) => st().setShimmerSolo(on)}
          title="Much louder than it is, to make it plain. Never part of the master" />
      )}
    </div>
  );
}
