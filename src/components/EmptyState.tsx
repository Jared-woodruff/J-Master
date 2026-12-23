import { useStore } from '../state/store';
import { pickAndLoadFile } from '../lib/filepick';
import { Turntable } from './Turntable';

// Drops are routed by FileDrop; this screen only reflects the drag state.
export function EmptyState() {
  const loading = useStore((s) => s.loading);
  const loadingName = useStore((s) => s.loadingName);
  const loadPhase = useStore((s) => s.loadPhase);
  const drag = useStore((s) => s.fileDrag);
  const recent = useStore((s) => s.recentFiles);

  const bridge = (window as any).jmaster;
  const canRecent = !!bridge?.readFileByPath && recent.length > 0;
  const over = drag !== null && !loading;
  const imagesOnly = !!drag && drag.images > 0 && drag.images === drag.count;
  const many = !!drag && drag.count - drag.images > 1;

  // A missing file is reported and pruned by the store's loader. Clicking
  // a recent file is the user choosing it again, network paths included.
  const openRecent = (r: { name: string; path: string }) => {
    bridge.allowPath?.(r.path);
    return useStore.getState().loadFile(bridge.readFileByPath(r.path), r.name, r.path);
  };

  const head = loading ? ['Reading', 'the', 'track']
    : !over ? ['Master', 'the', 'track']
    : imagesOnly ? ['That’s', 'an', 'image']
    : many ? ['Drop', String(drag!.count - drag!.images), 'tracks']
    : ['Drop', 'to', 'master'];

  return (
    <div className="empty">
      <div className={`dropzone ${over ? (imagesOnly ? 'dragover reject' : 'dragover') : ''} ${loading ? 'reading' : ''}`}>
        <div className="plate"><Turntable state={loading ? 'play' : over && !imagesOnly ? 'cue' : 'idle'} /></div>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>

        <div className="startcopy">
          <h1 className="display headline">
            {head[0]}<br />{head[1]}<br />{head[2]}<span className="accentdot">.</span>
          </h1>
          {loading ? (
            <div className="startload">
              <div className="spec-value startname" title={loadingName ?? undefined}>{loadingName ?? ''}</div>
              <div className="loadbar" role="progressbar" aria-label="Loading"><span /></div>
              <div className="spec" role="status">{loadPhase ?? 'LOADING'}</div>
            </div>
          ) : over ? (
            <div className="spec startnote">
              {imagesOnly
                ? 'LOAD A TRACK FIRST · COVER ART GOES ON THE COVER TILE IN EXPORT'
                : many
                  ? 'THE FIRST OPENS IN THE CONSOLE · ALL OF THEM QUEUE IN BATCH'
                  : 'WAV · FLAC · MP3 · OGG · OPUS · M4A · AIFF · .JMASTER PROJECTS'}
            </div>
          ) : (
            <>
              <div className="startgo">
                <button className="btn btn-accent btn-xl" onClick={() => void pickAndLoadFile()}
                  title="Open audio or a .jmaster project · Ctrl+O">
                  OPEN FILE →
                </button>
                <span className="spec">OR DROP A TRACK<br />ANYWHERE HERE</span>
              </div>
              {canRecent ? (
                <div className="recent" role="group" aria-label="Recent files">
                  <span className="spec rlabel">RECENT</span>
                  {recent.map((r) => (
                    <button key={r.path} className="recent-item" title={r.path} onClick={() => void openRecent(r)}>
                      <span className="rname">{r.name}</span>
                      <span className="rdir path-tail"><bdi>{r.path.replace(/[\\/][^\\/]*$/, '')}</bdi></span>
                      <span className="rgo" aria-hidden="true">→</span>
                    </button>
                  ))}
                </div>
              ) : (
                <dl className="startspec">
                  <div><dt>OPENS</dt><i className="leader" /><dd>ANY TRACK, ANY GENERATOR, ANY DAW</dd></div>
                  <div><dt>MAKES</dt><i className="leader" /><dd>WAV · FLAC · MP3 · OPUS</dd></div>
                  <div><dt>LOUDNESS</dt><i className="leader" /><dd>SOLVED TO YOUR TARGET</dd></div>
                  <div><dt>RUNS</dt><i className="leader" /><dd>ON THIS MACHINE, NOTHING UPLOADED</dd></div>
                </dl>
              )}
              <div className="spec keyhints">
                <span className="nw"><kbd>CTRL K</kbd> EVERY ACTION</span>
                <span className="nw"><kbd>?</kbd> KEYS</span>
                <span className="nw"><kbd>B</kbd> BATCH AN ALBUM</span>
                <span className="nw"><kbd>T</kbd> COMPARE TAKES</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
