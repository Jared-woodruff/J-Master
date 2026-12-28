// Sound, Vocals, drums, bass: all there is to do with what a song is made
// of, in one place. Each of them a little up or down in the finished song;
// the song's stems laid over it, each with its own volume; and your own
// voice or instrument recorded on top. The file itself is never touched:
// with every volume at 0 dB the song is exactly as it came.
import { useStore } from '../state/store';
import { songReplaced } from '../lib/desk';
import { HOW, signedDb } from '../lib/settings';
import { DeskRecorder } from './DeskRecorder';
import { DeskStrip, Versions } from './DeskStrip';
import { Icon } from './Icon';
import { Slider } from './Slider';

const PARTS = [
  { lane: 'vocal', name: 'Vocals', hint: 'What stands in the centre between 250 Hz and 3.5 kHz' },
  { lane: 'drums', name: 'Drums', hint: 'The hits, high and low' },
  { lane: 'bass', name: 'Bass', hint: 'Everything under 120 Hz' },
  { lane: 'air', name: 'Highs', hint: 'Everything over 8 kHz' },
] as const;

export function Parts() {
  const empty = useStore((s) => s.deskStems.length === 0 && s.deskTakes.length === 0 && s.deskRolling?.kind !== 'take');
  // With the stems in, each has a volume of its own; what was set before they came stays in sight.
  const byEar = useStore((s) => s.deskStems.length === 0 || PARTS.some((p) => s.stems[p.lane] !== 0));
  if (empty) {
    return (
      <div className="cols three">
        <section className="col">
          <h3>Turn them up or down</h3>
          <p className="note">J-Master finds each of them in the finished song, so there is room for 3 dB either way.</p>
          <PartSliders />
        </section>
        <section className="col">
          <h3>Do you have the stems?</h3>
          <p className="note">Stems are a song’s vocals, drums and bass as separate files. Most song generators let you download them. Lay them over the song and each one gets its own volume.</p>
          <AddStems lead />
        </section>
        <section className="col">
          <h3>Sing or play over it</h3>
          <p className="note">J-Master records you, cleans the recording up and sets it into the song.</p>
          <DeskRecorder />
        </section>
      </div>
    );
  }
  return (
    <div className="lanestab">
      <DeskStrip />
      <div className="lanesfoot">
        <AddStems />
        <Versions />
        <Said />
      </div>
      {byEar && <PartSliders across />}
      <DeskRecorder />
    </div>
  );
}

function PartSliders({ across = false }: { across?: boolean }) {
  const stems = useStore((s) => s.stems);
  return (
    <div className={`sliders ${across ? 'across' : ''}`} role="group" aria-label="Vocals, drums, bass and highs of the finished song">
      {PARTS.map(({ lane, name, hint }) => (
        <Slider key={lane} label={name} value={stems[lane]} min={-3} max={3} rest={0} step={0.1} ends={['Quieter', 'Louder']}
          format={signedDb} title={`${hint} · ${HOW}`} onChange={(v) => useStore.getState().setStem(lane, +v.toFixed(1))} />
      ))}
    </div>
  );
}

function AddStems({ lead = false }: { lead?: boolean }) {
  const add = useStore((s) => s.addToDesk);
  const removeStems = useStore((s) => s.removeStems);
  const reading = useStore((s) => s.deskReading);
  const some = useStore((s) => s.deskStems.length > 0);
  return (
    <div className="addstems">
      <button type="button" className={`btn ${lead ? 'btn-lg btn-primary' : 'btn-secondary'}`} disabled={!!reading} onClick={() => void add()}
        title="Stems of this song, the ZIP they came in, or any one sound to lay on top. You can also drop them here">
        {lead ? 'Choose files…' : <><Icon name="plus" size={18} />Add files…</>}
      </button>
      {some && <button type="button" className="btn btn-ghost" disabled={!!reading} onClick={() => removeStems()} title="The song plays again as it came">Remove all stems</button>}
      {reading && (
        <span className="note" role="status"><span className="lamp signal busy" aria-hidden="true" />{reading.name}{reading.done < reading.total ? `, ${reading.done + 1} of ${reading.total}` : ''}</span>
      )}
    </div>
  );
}

/** What is worth knowing about the lanes as they stand. */
function Said() {
  const solo = useStore((s) => s.deskSolo.length > 0);
  const replaced = useStore((s) => songReplaced(s.deskStems));
  if (solo) return <p className="note">You hear only part of it now. The master has everything that isn’t muted.</p>;
  if (replaced) return <p className="note">These stems are from another version of the song, so they play in its place.</p>;
  return null;
}
