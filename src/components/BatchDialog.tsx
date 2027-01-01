// Several songs: put them in a list, and each is mastered in the style that
// suits it, or all of them with the settings as they stand, one after
// another, into one folder.
import { useRef, useState } from 'react';
import { useStore, asItStands, findPreset, getsSuited, houseNote, itemFixes, itemStyle, type BatchItem } from '../state/store';
import { PRESETS } from '../audio/dsp/params';
import { houseInText } from '../lib/house-sound';
import { lufsText } from '../lib/level-text';
import { styleOf } from '../lib/step-status';
import { LevelsPicker } from './AlbumDialog';
import { FormatPicker } from './FormatPicker';
import { Grip } from './Grip';
import { Icon } from './Icon';
import { CoverPicker, MetaFields } from './MetaFields';
import { Seg } from './Choice';
import { Sheet } from './Sheet';

const st = () => useStore.getState();
type State = ReturnType<typeof useStore.getState>;

/** The settings as they stand, by their style's name. */
const nowText = (s: State): string => {
  const { name, changed } = styleOf(s);
  return !name ? 'your settings' : changed ? `${name}, changed` : name;
};

export function BatchDialog() {
  const open = useStore((s) => s.batchOpen);
  return open ? <Batch /> : null;
}

function Batch() {
  const items = useStore((s) => s.batchItems);
  const running = useStore((s) => s.batchRunning);
  const dir = useStore((s) => s.batchDir);
  const dragging = useStore((s) => s.fileDrag !== null && s.fileDrag.images < s.fileDrag.count) && !running;
  const [held, setHeld] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const bridge = (window as any).jmaster;
  const hasBridge = Boolean(bridge?.chooseDirectory);
  const todo = items.filter((i) => i.status !== 'done').length;
  const lastSaved = items.reduce<string | undefined>((path, i) => i.outPath ?? path, undefined);
  const nth = items.findIndex((i) => i.status === 'working') + 1;
  // The whole run as one figure: finished songs plus the one in hand.
  const overall = items.reduce((a, i) => a + (i.status === 'done' || i.status === 'failed' ? 1 : i.status === 'working' ? i.pct : 0), 0) / Math.max(1, items.length);

  const start = async () => {
    if (hasBridge && !st().batchDir) await st().chooseBatchDir();
    if (!hasBridge || st().batchDir) void st().startBatch();
  };

  if (items.length === 0) {
    return (
      <Sheet title="Several songs" className="batch" onClose={() => st().openBatch(false)}>
        <div className={`sheetdrop ${dragging ? 'over' : ''}`}>
          <h2>{dragging ? 'Drop them here' : 'Master them all in one go'}</h2>
          <p>J-Master fixes what is wrong with each song and gives it a style that suits it, or gives them all the settings you have now. They are saved in one folder, and you can put an album together from them.</p>
          <button type="button" className="btn btn-accent btn-lg" onClick={() => void st().addBatchFiles()}>Add songs</button>
          <span className="note">or drop them in this window</span>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Several songs" className="batch" busy={running} onClose={() => st().openBatch(false)}
      foot={(
        <>
          <button type="button" className="btn btn-secondary" disabled={running}
            title="One long file for a CD, with the songs in order and the silence between them"
            onClick={() => st().openAlbum(true)}>Put an album together</button>
          <span className="grow" />
          {running ? (
            <>
              <span className="num" role="status">{nth > 0 ? `Song ${nth} of ${items.length}, ` : ''}{Math.round(overall * 100)}%</span>
              <button type="button" className="btn btn-secondary" onClick={() => st().cancelBatch()}>Stop after this song</button>
            </>
          ) : todo === 0 ? (
            <>
              <button type="button" className={`btn ${lastSaved ? 'btn-secondary' : 'btn-accent'}`} onClick={() => void start()}
                title="With the settings as they are now">Master {items.length === 1 ? 'it' : 'them'} again</button>
              {lastSaved && <button type="button" className="btn btn-accent" onClick={() => bridge.showInFolder(lastSaved)}>Show in folder</button>}
            </>
          ) : (
            <button type="button" className="btn btn-accent" onClick={() => void start()}>
              Master {items.length === 1 ? 'it' : todo === items.length ? `all ${todo}` : `the other ${todo === 1 ? 'one' : todo}`}{hasBridge && !dir ? '…' : ''}
            </button>
          )}
        </>
      )}>
      <div className="batchcols">
        <section className="batchsongs">
          <ul ref={list} className={`batchlist ${held !== null ? 'dragging' : ''} ${dragging ? 'over' : ''}`} aria-label="The songs">
            {items.map((it, i) => <SongRow key={it.id} it={it} no={i + 1} of={items.length} list={list} held={held === it.id} onHeld={setHeld} running={running} />)}
          </ul>
          <div className="drow">
            <button type="button" className="btn btn-secondary" disabled={running} onClick={() => void st().addBatchFiles()}>Add songs</button>
            <button type="button" className="btn btn-ghost" disabled={running} onClick={() => st().clearBatch()}>Remove all</button>
          </div>
        </section>
        <div className="batchset">
          <section><h2>Sound</h2><StylePicker disabled={running} /></section>
          <section><h2>Loudness</h2><LevelsPicker disabled={running} /></section>
          <section><h2>Save them as</h2><FormatPicker disabled={running} compact /></section>
          {hasBridge && (
            <section>
              <h2>Folder</h2>
              <div className="folder">
                <span className="path-tail" title={dir ?? undefined}><bdi>{dir ?? 'You choose it when you start'}</bdi></span>
                <button type="button" className="btn btn-sm btn-secondary" disabled={running} onClick={() => void st().chooseBatchDir()}>{dir ? 'Change' : 'Choose'}</button>
              </div>
            </section>
          )}
          <details className="more">
            <summary>Cover and details for all of them</summary>
            <div className="details"><CoverPicker disabled={running} all /><div className="fields"><MetaFields disabled={running} all /></div></div>
          </details>
        </div>
      </div>
    </Sheet>
  );
}

/** Which of them are matched to your own releases too, as a sentence; nothing while none is. */
const matchedText = (s: State): string => {
  const without = s.batchItems.filter((it) => !houseNote(s, it)).length;
  if (without === s.batchItems.length) return '';
  return ` ${without === 0 ? 'Each one is' : `All but ${without === 1 ? 'one' : without} are`} matched to ${houseInText(s.houseSound.name)} as well.`;
};

/** The one choice about the sound: each song its own, or one for them all. */
function StylePicker({ disabled }: { disabled: boolean }) {
  const own = useStore((s) => s.batchSuits);
  const now = useStore(nowText);
  const matched = useStore(matchedText);
  return (
    <div className="levels">
      <Seg label="Which style the songs get" value={own ? 'own' : 'same'} disabled={disabled} onPick={(m) => st().setBatchSuits(m === 'own')}
        options={[{ id: 'own', label: 'What suits each song' }, { id: 'same', label: 'The same for all' }]} />
      <p className="note">{own ? 'J-Master listens to every song and picks a style for it.' : `All of them get what is set now: ${now}.`} You can pick another one in the list.{matched}</p>
    </div>
  );
}

function SongRow({ it, no, of, list, held, onHeld, running }: {
  it: BatchItem; no: number; of: number; list: React.RefObject<HTMLUListElement | null>; held: boolean; onHeld: (id: number | null) => void; running: boolean;
}) {
  const userPresets = useStore((s) => s.userPresets);
  const assembling = useStore((s) => s.albumAssembling !== null);
  // What it gets while no style is picked for it: the one that suits it, or the settings as they stand.
  const suited = useStore((s) => itemStyle(s, { ...it, presetId: null })?.preset.name ?? null);
  const awaits = useStore((s) => !it.scanned && getsSuited(s, { ...it, presetId: null }));
  const now = useStore(nowText);
  return (
    <li data-row={it.id} className={`batchrow ${held ? 'held' : ''}`}>
      <Grip id={it.id} no={no} of={of} name={it.name} list={list} locked={running} onHeld={onHeld} />
      <span className="bname cut" title={it.name}>{it.name}</span>
      <select
        // A style that no longer exists reads as what the song now gets: the settings as they stand.
        value={findPreset({ userPresets }, it.presetId) ? it.presetId ?? '' : ''}
        disabled={running} aria-label={`Style for ${it.name}`} title={suited && !it.presetId ? it.suits?.why : 'The style this song gets'}
        onChange={(e) => st().setBatchItemPreset(it.id, e.target.value || null)}>
        <option value="">{suited ? `${suited}, suits it` : awaits ? 'What suits it' : `As now: ${now}`}</option>
        {userPresets.length > 0 && (
          <optgroup label="Your own">{userPresets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
        )}
        <optgroup label="Styles">{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
      </select>
      <SongState it={it} running={running} />
      <button type="button" className="tool square" disabled={running || assembling} aria-label={`Remove ${it.name}`} title="Remove it from the list"
        onClick={() => st().removeBatchItem(it.id)}><Icon name="close" size={16} /></button>
    </li>
  );
}

/**
 * Where a song stands, in one fixed column: the fixes on offer while it
 * waits, how far it is while it is mastered, then what came out (or why
 * nothing did).
 */
function SongState({ it, running }: { it: BatchItem; running: boolean }) {
  const stands = useStore((s) => asItStands(s, it));
  const styled = useStore((s) => itemStyle(s, it)?.picked ?? false);
  if (it.error) return <div className="bstate"><span className="fault" title={it.error}>{it.error}</span></div>;
  if (it.status === 'done') {
    return (
      <div className="bstate" title={it.short ? 'Its peaks reached the limit before it was as loud as asked' : it.outPath}>
        <span className="lamp run" /><span className="sr">Mastered, </span><span className={it.short ? 'num warn' : 'num'}>{it.outLufs === undefined ? '' : lufsText(it.outLufs)}</span>
      </div>
    );
  }
  if (it.status === 'working') {
    return (
      <div className="bstate working">
        <span>{it.phase}</span>
        <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round(it.pct * 100)}%` }} /></div>
      </div>
    );
  }
  const fixes = itemFixes(it), on = it.fixesEnabled ?? true;
  return (
    <div className="bstate">
      {stands ? (
        <span className="note" title={`You have this song open and have worked on it, so ${styled ? 'all but the style' : 'it'} goes out the way it is set there`}>As you have it</span>
      ) : fixes.length > 0 ? (
        <button type="button" role="switch" aria-checked={on} className="tick" disabled={running}
          title={`${on ? 'These are put right' : 'These stay as they are'}: ${fixes.map((f) => f.label.toLowerCase()).join(', ')}`}
          onClick={() => st().toggleItemFixes(it.id)}>
          <span className="tickbox square">{on && <Icon name="check" size={16} />}</span>{fixes.length} {fixes.length === 1 ? 'fix' : 'fixes'}
        </button>
      ) : <span className="note">{it.phase || (!it.scanned ? 'Waiting' : it.fixes?.length ? 'Nothing to fix' : 'No problems')}</span>}
    </div>
  );
}
