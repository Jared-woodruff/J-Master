// The one owner of file drag-and-drop. A single set of window listeners
// routes every drop by context (batch queue, MATCH reference, cover art,
// takes, SIT IN, or the console), so no drop can ever be handled twice. Two
// handlers once fired for the same drop and started two audio engines.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import type { FileDragInfo } from '../state/store';
import { useTakes } from '../state/takes';
import { loadDroppedFile } from '../lib/filepick';
import { isImageFile, isLoadableFile } from '../lib/filepath';
import { lookLikeStems } from '../lib/desk';
import { closeReadOnlySheets } from '../lib/sheets';
import '../styles/desk.css';

type Route = 'console' | 'batch' | 'match' | 'cover' | 'takes' | 'blocked';
type State = ReturnType<typeof useStore.getState>;

/**
 * Where a drop would go, from the open dialogs alone. Read-only sheets
 * (diagnosis, repair, keys, about, the AUTO report) don't block: a drop closes them and
 * loads, since DIAG opens by itself after most loads.
 */
function routeFor(s: State): Route {
  if (s.batchOpen) return 'batch';
  if (s.matchOpen) return 'match';
  if (s.exportOpen) return 'cover';
  if (s.albumOpen) return 'blocked';
  if (s.takesOpen) return 'takes';
  return 'console';
}
const routeNow = () => routeFor(useStore.getState());

/** With SIT IN open a drop has two homes, side by side: over the song, or in its place. */
type Half = 'over' | 'new';
const halfAt = (x: number): Half => (x < window.innerWidth / 2 ? 'over' : 'new');

function infoOf(dt: DataTransfer): FileDragInfo {
  const files = Array.from(dt.items).filter((i) => i.kind === 'file');
  return {
    count: files.length,
    images: files.filter((i) => i.type.startsWith('image/')).length,
    zips: files.filter((i) => /zip/i.test(i.type)).length,
  };
}

function routeDrop(files: File[], half: Half): void {
  const s = useStore.getState();
  const audio = files.filter((f) => isLoadableFile(f) && !/\.jmaster$/i.test(f.name));
  const zips = files.filter((f) => /\.zip$/i.test(f.name));
  const project = files.find((f) => /\.jmaster$/i.test(f.name));
  const image = files.find(isImageFile);

  switch (routeNow()) {
    case 'batch':
      // The batch dialog carries the cover tile too.
      if (audio.length > 0) s.addBatchDroppedFiles(audio);
      else if (image && !s.batchRunning) void s.setCoverFromFile(image);
      else s.pushToast('BATCH TAKES AUDIO FILES · WAV / FLAC / MP3 / OGG / OPUS / M4A', 'info');
      return;
    case 'match':
      // One reference is one file: several are releases for the house sound.
      if (audio.length === 0) s.pushToast('MATCH TAKES AUDIO FILES · WAV / FLAC / MP3 / OGG / OPUS / M4A', 'info');
      else if (s.matchMode === 'house' || audio.length > 1) void s.addHouseSongs(audio);
      else void s.loadReference(audio[0]);
      return;
    case 'cover':
      if (image) void s.setCoverFromFile(image);
      else s.pushToast('CLOSE EXPORT TO LOAD A NEW TRACK', 'info');
      return;
    case 'takes':
      if (audio.length > 0) useTakes.getState().add(audio);
      else s.pushToast('TAKES ARE AUDIO FILES · WAV / FLAC / MP3 / OGG / OPUS / M4A', 'info');
      return;
    case 'blocked':
      s.pushToast('CLOSE THE DIALOG TO LOAD A TRACK', 'info');
      return;
    case 'console':
      break;
  }

  if (audio.length > 0 || project || (s.loaded && zips.length > 0)) closeReadOnlySheets();

  // Stems of the song that is open, and whatever is dropped on SIT IN's half.
  const stems = lookLikeStems(audio.map((f) => f.name), s.source?.name ?? null);
  if (!project && (audio.length > 0 || zips.length > 0)) {
    if (s.loaded && (zips.length > 0 || (s.deskOpen ? half === 'over' : stems))) {
      void s.addToDesk([...audio, ...zips]);
      return;
    }
    if (!s.loaded && (stems || audio.length === 0)) {
      s.pushToast('THOSE LOOK LIKE A SONG’S STEMS · OPEN THE SONG FIRST, THEN DROP THEM ON IT', 'info');
      return;
    }
  }

  if (project && audio.length === 0) { void loadDroppedFile(project); return; }
  if (audio.length === 0) {
    s.pushToast(image
      ? 'THAT’S AN IMAGE · COVER ART GOES ON THE COVER TILE IN EXPORT (E)'
      : `CAN’T OPEN ${files[0]?.name.toUpperCase() ?? 'THAT'} · NOT AN AUDIO FILE`, 'fault');
    return;
  }
  if (audio.length === 1) { void loadDroppedFile(audio[0]); return; }
  // Several tracks: an album. They queue in BATCH; the first one opens in
  // the console if it's empty, so the sound can be dialled in first.
  if (!s.loaded) void loadDroppedFile(audio[0]);
  s.openBatch(true);
  s.addBatchDroppedFiles(audio);
  s.pushToast(`${audio.length} TRACKS QUEUED IN BATCH`, 'run');
}

export function FileDrop() {
  const drag = useStore((s) => s.fileDrag);
  const loaded = useStore((s) => s.loaded);
  const trackName = useStore((s) => s.source?.name ?? null);
  const route = useStore(routeFor);
  const deskOpen = useStore((s) => s.deskOpen);
  const [half, setHalf] = useState<Half>('over');

  useEffect(() => {
    let depth = 0;
    let watchdog = 0;
    const st = () => useStore.getState();
    const hasFiles = (e: DragEvent) =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const clear = () => {
      depth = 0;
      window.clearTimeout(watchdog);
      st().setFileDrag(null);
    };
    // dragover repeats every ~50 ms while a drag hovers the window; if it
    // stops (drag cancelled outside, Esc), the overlay must not stick.
    const arm = () => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(clear, 600);
    };

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      st().setFileDrag(infoOf(e.dataTransfer!));
      setHalf(halfAt(e.clientX));
      arm();
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const info = infoOf(e.dataTransfer!);
      const route = routeNow();
      const accept =
        route === 'blocked' ? false
          : route === 'cover' ? info.images > 0
          : route === 'console' || route === 'takes' ? info.images < info.count || info.count === 0
          : true;
      e.dataTransfer!.dropEffect = accept ? 'copy' : 'none';
      st().setFileDrag(info);
      setHalf(halfAt(e.clientX));
      arm();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) clear();
    };
    // Capture phase: the overlay clears before anything else sees the drop.
    const onDropCapture = (e: DragEvent) => { if (hasFiles(e)) clear(); };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) routeDrop(files, halfAt(e.clientX));
    };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDropCapture, true);
    window.addEventListener('drop', onDrop);
    return () => {
      window.clearTimeout(watchdog);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDropCapture, true);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // The empty state and the dialogs light up their own drop zones; the
  // veil is for the loaded console (over any read-only sheet) only.
  if (!drag || !loaded || route !== 'console') return null;

  const imagesOnly = drag.images > 0 && drag.images === drag.count;
  const many = drag.count - drag.images > 1;
  const song = trackName ? trackName.toUpperCase() : 'THE TRACK';

  if (deskOpen && !imagesOnly && drag.zips < drag.count) {
    return (
      <div className="dropveil two" aria-hidden="true">
        <DropCard on={half === 'over'} title="Over the song" text={`STEMS OF ${song}, THE ZIP THEY CAME IN, OR ONE SOUND TO LAY ON TOP`} />
        <DropCard on={half === 'new'} title={many ? 'Into batch' : 'In its place'}
          text={many ? `${drag.count - drag.images} TRACKS QUEUED · MASTERED WITH THIS CONSOLE` : `REPLACES ${song} · YOUR CONSOLE SETTINGS CARRY OVER`} />
      </div>
    );
  }

  return (
    <div className="dropveil" aria-hidden="true">
      <div className={`dropcard frame ${imagesOnly ? 'reject' : ''}`}>
        <span className="xh tl">+</span><span className="xh tr">+</span>
        <span className="xh bl">+</span><span className="xh br">+</span>
        {imagesOnly ? (
          <>
            <div className="display headline">That’s an image<span className="accentdot">.</span></div>
            <div className="spec">COVER ART GOES ON THE COVER TILE IN EXPORT · PRESS E</div>
          </>
        ) : drag.zips > 0 ? (
          <>
            <div className="display headline">Drop its stems<span className="accentdot">.</span></div>
            <div className="spec">LAID OVER {song} · A FADER FOR EACH</div>
          </>
        ) : many ? (
          <>
            <div className="display headline">Drop {drag.count - drag.images} tracks<span className="accentdot">.</span></div>
            <div className="spec">QUEUED IN BATCH · STEMS OF THIS SONG GET A FADER EACH IN SIT IN INSTEAD</div>
          </>
        ) : (
          <>
            <div className="display headline">Drop to load<span className="accentdot">.</span></div>
            <div className="spec">REPLACES {song} · YOUR CONSOLE SETTINGS CARRY OVER</div>
          </>
        )}
        <div className="spec" style={{ opacity: 0.6 }}>WAV · FLAC · MP3 · OGG · OPUS · M4A · AIFF · .JMASTER PROJECTS</div>
      </div>
    </div>
  );
}

/** One of two homes for a drop; the one under the pointer is lit. */
function DropCard({ on, title, text }: { on: boolean; title: string; text: string }) {
  return (
    <div className={`dropcard frame ${on ? '' : 'other'}`}>
      <span className="xh tl">+</span><span className="xh tr">+</span>
      <span className="xh bl">+</span><span className="xh br">+</span>
      <div className="display headline">{title}<span className="accentdot">.</span></div>
      <div className="spec">{text}</div>
    </div>
  );
}
