// The one owner of file drag-and-drop. A single set of window listeners
// routes every drop by context (the batch, versions to compare, a song to
// match, stems, a cover, or a song to open), so no drop can ever be handled
// twice. Two handlers once fired for the same drop and started two audio
// engines.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import type { FileDragInfo } from '../state/store';
import { useTakes } from '../state/takes';
import { loadDroppedFile } from '../lib/filepick';
import { isImageFile, isLoadableFile } from '../lib/filepath';
import { lookLikeStems } from '../lib/desk';
import { closeReadOnlySheets } from '../lib/sheets';

type Route = 'song' | 'batch' | 'takes' | 'blocked';
type State = ReturnType<typeof useStore.getState>;

/**
 * Where a drop would go, from the open sheets alone. The ones that only
 * show something (the tempo, the keys, about) don't block: a drop closes
 * them and loads.
 */
function routeFor(s: State): Route {
  if (s.albumAssembling || s.exporting) return 'blocked';
  // An album is made from the same list, so a song dropped on it goes on the end.
  if (s.albumOpen || s.batchOpen) return 'batch';
  if (s.takesOpen) return 'takes';
  return 'song';
}
const routeNow = () => routeFor(useStore.getState());

/** On two tabs a drop has two homes, side by side: what the tab is for, or in the song's place. */
type Half = 'here' | 'new';
const halfAt = (x: number): Half => (x < window.innerWidth / 2 ? 'here' : 'new');
const SOUNDS = 'WAV, FLAC, MP3, OGG, Opus, M4A or AIFF';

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
      // Its songs all get the same cover.
      if (audio.length > 0) s.addBatchDroppedFiles(audio);
      else if (image && !s.batchRunning) void s.setCoverFromFile(image);
      else s.pushToast(`Only songs can go in here: ${SOUNDS}.`, 'info');
      return;
    case 'takes':
      if (audio.length > 0) useTakes.getState().add(audio);
      else s.pushToast(`Only songs can be compared: ${SOUNDS}.`, 'info');
      return;
    case 'blocked':
      s.pushToast(s.exporting ? 'The master is still being saved.' : 'The CD image is still being made.', 'info');
      return;
    case 'song':
      break;
  }

  if (audio.length > 0 || project || (s.loaded && zips.length > 0)) closeReadOnlySheets();

  // A song to match, or releases of your own: one is a song you like, several are yours.
  if (s.place === 'match' && half === 'here' && audio.length > 0 && !project) {
    if (s.matchMode === 'house' || audio.length > 1) void s.addHouseSongs(audio);
    else void s.loadReference(audio[0]);
    return;
  }

  // Stems of the song that is open, and whatever is dropped on that tab's half.
  const stems = lookLikeStems(audio.map((f) => f.name), s.source?.name ?? null);
  if (!project && (audio.length > 0 || zips.length > 0)) {
    if (s.loaded && (zips.length > 0 || (s.place === 'parts' ? half === 'here' : stems))) {
      void s.addToDesk([...audio, ...zips]);
      return;
    }
    if (!s.loaded && (stems || audio.length === 0)) {
      s.pushToast('Those look like the stems of a song. Open the song first, then drop them on it.', 'info');
      return;
    }
  }

  if (project && audio.length === 0) { void loadDroppedFile(project); return; }
  if (audio.length === 0) {
    if (image && s.loaded) void s.setCoverFromFile(image);
    else if (image) s.pushToast('That is a picture. Open a song first, then it can be the cover.', 'info');
    else s.pushToast(`Can’t open ${files[0]?.name ?? 'that'}. Songs can be ${SOUNDS}.`, 'fault');
    return;
  }
  if (audio.length === 1) { void loadDroppedFile(audio[0]); return; }
  // Several songs: an album. The first one opens if nothing is open yet, so
  // the sound can be set first.
  if (!s.loaded) void loadDroppedFile(audio[0]);
  s.openBatch(true);
  s.addBatchDroppedFiles(audio);
}

export function FileDrop() {
  const drag = useStore((s) => s.fileDrag);
  const loaded = useStore((s) => s.loaded);
  const song = useStore((s) => s.source?.name ?? 'the song');
  const route = useStore(routeFor);
  const place = useStore((s) => s.place);
  const house = useStore((s) => s.matchMode === 'house');
  const [half, setHalf] = useState<Half>('here');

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
      // Whatever it is may be let go here: what can't be used gets an answer, not a dead cursor.
      e.dataTransfer!.dropEffect = 'copy';
      st().setFileDrag(infoOf(e.dataTransfer!));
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

  // The start screen and the sheets light up their own; this is for a drop over the open song.
  if (!drag || !loaded || route !== 'song') return null;

  const songs = drag.count - drag.images;
  const many = songs > 1;
  if (songs === 0 && drag.images > 0) {
    return <div className="dropveil" aria-hidden="true"><DropCard on title="Use as the cover" text="It goes into every file you save." /></div>;
  }
  const instead = many
    ? { title: `Master ${songs} songs`, text: 'They wait under Several songs and get these settings.' }
    : { title: 'Open it', text: `Instead of ${song}. Your settings stay.` };
  if (place === 'parts' && drag.zips < drag.count) {
    return (
      <div className="dropveil two" aria-hidden="true">
        <DropCard on={half === 'here'} title="Lay it over the song" text="Stems, the ZIP they came in, or any one sound to go on top." />
        <DropCard on={half === 'new'} {...instead} />
      </div>
    );
  }
  if (place === 'match' && drag.zips === 0) {
    return (
      <div className="dropveil two" aria-hidden="true">
        <DropCard on={half === 'here'} title={house || many ? 'Add to your releases' : 'Match this song'}
          text={house || many ? 'J-Master measures what they have in common.' : 'J-Master shows what would change, and you decide.'} />
        <DropCard on={half === 'new'} {...instead} />
      </div>
    );
  }
  return (
    <div className="dropveil" aria-hidden="true">
      {drag.zips > 0
        ? <DropCard on title="Lay the stems over the song" text="Each one gets its own volume." />
        : <DropCard on {...instead} />}
    </div>
  );
}

/** A home for a drop; of two, the one under the pointer is lit. */
function DropCard({ on, title, text }: { on: boolean; title: string; text: string }) {
  return (
    <div className={`dropcard ${on ? '' : 'other'}`}>
      <div className="display">{title}</div>
      <p>{text}</p>
    </div>
  );
}
