// The start screen: what mastering is and what the app does about it, one
// button, and either the songs you had open last or, the first time, the
// three things there are to do.
import { useStore } from '../state/store';
import { pickAndLoadFile } from '../lib/filepick';
import { folderOf } from '../state/files';
import { Icon } from './Icon';
import { Turntable } from './Turntable';

const HOW: readonly { name: string; text: string }[] = [
  { name: 'Open a song', text: 'From any generator or any studio program' },
  { name: 'Press “Master it for me”', text: 'Or do it yourself, step by step' },
  { name: 'Save the finished song', text: 'As WAV, FLAC, MP3 or Opus' },
];

// Drops are routed by FileDrop; this screen only reflects the drag state.
export function EmptyState() {
  const loading = useStore((s) => s.loading);
  const drag = useStore((s) => s.fileDrag);
  const over = drag !== null && !loading;
  const songs = drag ? drag.count - drag.images : 0, sounds = songs - (drag?.zips ?? 0);
  const comes = [drag?.images ? 'the picture on its cover' : '', drag?.zips ? 'its stems over it' : ''].filter(Boolean).join(' and ');
  const imagesOnly = over && drag.images > 0 && songs === 0;

  return (
    <div className={`empty ${over ? (imagesOnly ? 'reject' : 'over') : ''}`}>
      <div className="plate"><Turntable state={loading ? 'play' : over && !imagesOnly ? 'cue' : 'idle'} /></div>
      <div className="startcopy">
        {loading ? <Opening />
          : imagesOnly ? <Say head="That is a picture" text="Open a song first. Then the picture can be its cover." />
          : over ? <Say head={sounds > 1 ? `Drop ${sounds} files` : 'Drop it here'} text={sounds > 1 ? 'Several songs go into a list. A song and its stems open as one.' : `It opens right away${comes ? `, with ${comes}` : ''}.`} />
          : <Welcome />}
      </div>
    </div>
  );
}

const Say = ({ head, text }: { head: string; text: string }) => (
  <><h1 className="display headline">{head}</h1><p className="startlead">{text}</p></>
);

function Opening() {
  const name = useStore((s) => s.loadingName);
  const phase = useStore((s) => s.loadPhase);
  return (
    <>
      <h1 className="display headline">Opening the song</h1>
      <p className="startlead cut" title={name ?? undefined}>{name}</p>
      <div className="loadbar" role="progressbar" aria-label="Opening the song"><span /></div>
      <p className="note" role="status">{phase}</p>
    </>
  );
}

function Welcome() {
  const recent = useStore((s) => s.recentFiles);
  const openTakes = useStore((s) => s.openTakes);
  const openBatch = useStore((s) => s.openBatch);
  const bridge = (window as any).jmaster;
  const canRecent = !!bridge?.readFileByPath && recent.length > 0;

  // A missing file is reported and pruned by the store's loader. Clicking
  // a recent file is the user choosing it again, network paths included.
  const openRecent = (r: { name: string; path: string }) => {
    bridge.allowPath?.(r.path);
    return useStore.getState().loadFile(bridge.readFileByPath(r.path), r.name, r.path);
  };

  return (
    <>
      <h1 className="display headline">Finish your song</h1>
      <p className="startlead">Mastering is the last step before a song goes out. J-Master fixes what is wrong with yours, shapes its sound and makes it loud enough for Spotify, Apple Music and YouTube. Everything stays on this computer.</p>
      <div className="startgo">
        <button type="button" className="btn btn-accent btn-xl" onClick={() => void pickAndLoadFile()} title="A song, or a project you saved · Ctrl+O">Open a song</button>
        <span className="note">or drop it in, with its cover and stems</span>
      </div>
      {canRecent ? (
        <section className="recentsongs">
          <h2>Open again</h2>
          {recent.map((r) => (
            <button key={r.path} type="button" title={r.path} onClick={() => void openRecent(r)}>
              <Icon name="song" size={18} /><span className="cut">{r.name}</span><span className="note path-tail"><bdi>{folderOf(r.path)}</bdi></span>
            </button>
          ))}
        </section>
      ) : (
        <ol className="how">
          {HOW.map((h, i) => <li key={h.name}><span className="display" aria-hidden="true">{i + 1}</span><b>{h.name}</b><span className="note">{h.text}</span></li>)}
        </ol>
      )}
      <div className="startmore">
        <span className="note">More than one file?</span>
        <button type="button" className="btn btn-secondary" onClick={() => openTakes(true)} title="Several versions of one song, equally loud, to find the best one · T">Compare versions</button>
        <button type="button" className="btn btn-secondary" onClick={() => openBatch(true)} title="Master several songs in one go, or put an album together · B">Several songs</button>
      </div>
    </>
  );
}
