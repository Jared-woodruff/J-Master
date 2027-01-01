// The song's video: what goes into it, and making the file. It is cut from
// the master itself, rendered as the export renders it; the part it shows is
// the loop over the song, or all of it when there is none.
import { create } from 'zustand';
import { engine } from '../audio/engine';
import { keptRange } from '../audio/dsp/params';
import { cutFor, levelled, makeVideo, type Sink } from '../audio/video';
import { floatsOfWav } from '../audio/wav';
import { exportNames, useTyped } from '../lib/export-names';
import { PILLARS, type Picture } from '../lib/video-picture';
import { coloursOf, PLAIN, type VideoColours } from '../lib/video-colours';
import { asSentence, baseName, fileErrorText, folderOf } from './files';
import { chainParamsFrom, masterHeldBack, sayLost, saveExportFile, useStore, type JMasterState } from './store';

/** Lengths a short video usually has, in seconds. */
export const SHORT_SECS = [15, 30, 60] as const;

interface VideoState {
  /** The last one saved of this song; null once anything about it is changed. */
  saved: { path: string; text: string } | null;
}
export const useVideo = create<VideoState>(() => ({ saved: null }));

type Range = [startSec: number, endSec: number];

const keptOf = (s: JMasterState): Range => {
  const [a, b] = keptRange({ trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: s.source?.durationSec ?? 0 });
  return [a, b];
};

/** What of the song the video shows, in seconds of the song: the loop, as far as the master has it. */
export function videoRange(s: JMasterState): Range {
  const [a, b] = keptOf(s);
  if (s.loopStartSec === null || s.loopEndSec === null) return [a, b];
  const from = Math.max(a, s.loopStartSec), to = Math.min(b, s.loopEndSec);
  return to - from >= 1 ? [from, to] : [a, b];
}

/** Whether that is all of the song. */
export const wholeSong = (s: JMasterState): boolean => {
  const [a, b] = keptOf(s), [c, d] = videoRange(s);
  return c - a < 0.01 && b - d < 0.01;
};

/** The stretch of `sec` seconds somebody should hear first: from where the loudest part starts. */
export function bestPart(s: JMasterState, sec: number): Range {
  const [a, b] = keptOf(s);
  if (b - a <= sec) return [a, b];
  // The first loud part that lasts, or else the longest; one the song ends too soon after only when there is no other.
  const lasts = (x: { startSec: number; endSec: number }) => Math.round(Math.min(sec, x.endSec - x.startSec));
  const fits = (x: { startSec: number }) => (x.startSec <= b - sec ? 1 : 0);
  const [part] = (s.tempo?.sections ?? []).filter((x) => x.label === 'PEAK' && x.startSec >= a && x.startSec < b)
    .sort((x, y) => fits(y) - fits(x) || lasts(y) - lasts(x));
  const from = Math.max(a, Math.min(b - sec, part ? part.startSec : engine.loudestSec()));
  return [from, from + sec];
}

/** Puts the loop over the best `sec` seconds and goes there; null takes the whole song. */
export function pickPart(sec: number | null): void {
  const s = useStore.getState();
  if (sec === null) { s.clearLoop(); return; }
  const [a, b] = bestPart(s, sec);
  s.setLoopRange(a, b);
  useStore.getState().seekSec(a);
}

/** The colours and the picture of the cover, worked out once for each. */
let coverFor: JMasterState['coverArt'] = null;
let coverRead: Promise<{ bitmap: ImageBitmap | null; colours: VideoColours }> = Promise.resolve({ bitmap: null, colours: PLAIN });
export function readCover(art: JMasterState['coverArt']): Promise<{ bitmap: ImageBitmap | null; colours: VideoColours }> {
  if (art === coverFor) return coverRead;
  coverFor = art;
  coverRead = (async () => {
    if (!art) return { bitmap: null, colours: PLAIN };
    try {
      const bitmap = await createImageBitmap(new Blob([art.data as BlobPart], { type: art.mime }));
      const small = new OffscreenCanvas(48, 48).getContext('2d', { willReadFrequently: true })!;
      small.drawImage(bitmap, 0, 0, 48, 48);
      return { bitmap, colours: coloursOf(small.getImageData(0, 0, 48, 48).data) };
    } catch {
      return { bitmap: null, colours: PLAIN };
    }
  })();
  return coverRead;
}

/** What the picture says and shows, but for the song's shape. */
export function pictureOf(title: string, artist: string, cover: { bitmap: ImageBitmap | null; colours: VideoColours }): Omit<Picture, 'shape'> {
  return {
    title, artist, cover: cover.bitmap, colours: cover.colours,
    coverSize: cover.bitmap ? { width: cover.bitmap.width, height: cover.bitmap.height } : { width: 1, height: 1 },
  };
}

/** The song's shape over the video's part, from what the window knows of the master (the song, until there is one). */
export function shapeAhead([from, to]: Range): Float32Array {
  const known = engine.processedPreview ?? engine.waveform?.levels.at(-1);
  const rms = known?.rms, spb = known?.spb ?? 1;
  const out = new Float32Array(PILLARS);
  if (!rms) return out;
  const at = (sec: number) => (sec * engine.sampleRate) / spb;
  for (let i = 0; i < PILLARS; i++) {
    const a = at(from + ((to - from) * i) / PILLARS), b = at(from + ((to - from) * (i + 1)) / PILLARS);
    let sum = 0, n = 0;
    for (let k = Math.floor(a); k < Math.max(b, a + 1) && k < rms.length; k++) { sum += rms[k] * rms[k]; n++; }
    out[i] = Math.sqrt(sum / Math.max(1, n));
  }
  return levelled(out);
}

const KIND = { wide: 'Video', tall: 'Short', square: 'Square video' } as const;
export const videoFileName = (title: string, shape: JMasterState['videoShape']): string =>
  `${title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Song'} - ${KIND[shape]}.mp4`;

let running: AbortController | null = null;
export function cancelVideo(): void {
  if (!running || running.signal.aborted) return;
  running.abort();
  // The master is rendered to its end before it lets go: the button has been heard.
  useStore.setState((s) => ({ exporting: s.exporting && { ...s.exporting, phase: 'Stopping' } }));
}

/** The part of the master that goes in. Its own function, so that the rest of a long song is let go of before the drawing starts. */
async function cutOf(from: JMasterState, range: Range, say: (phase: string, pct: number) => void, signal: AbortSignal): Promise<{ l: Float32Array; r: Float32Array; sampleRate: number; lufs: number }> {
  const x = await engine.inputFor(chainParamsFrom(from), 0, undefined, (p) => say(p.phase, 0));
  if (!x) throw new Error('no song is open');
  const master = await engine.renderBuffers(x.l, x.r, x.params, x.lufs, from.source!.durationSec,
    { format: 'wav', bitDepth: 32, mp3Kbps: 320 }, (p) => say('Rendering the master', p.pct * 0.15));
  signal.throwIfAborted();
  const { l, r, sampleRate } = floatsOfWav(master.data), [start] = keptOf(from);
  return { ...cutFor(l, r, sampleRate, range[0] - start, range[1] - start), sampleRate, lufs: master.stats.integratedLufs };
}

export async function saveVideo(): Promise<void> {
  const st = () => useStore.getState();
  const s = st();
  if (!s.loaded || s.exporting || masterHeldBack()) return;
  const bridge = (window as any).jmaster;
  const { title } = exportNames(s, useTyped.getState());
  const name = videoFileName(title, s.videoShape);
  // Making it takes a minute, so where it goes is asked first.
  let target: string | null = null;
  if (bridge?.saveAs) {
    try {
      target = await bridge.saveAs(name) as string | null;
    } catch (err) {
      st().pushToast(`Couldn’t save the video: ${fileErrorText(err)}.`, 'fault');
      return;
    }
    if (!target || st().exporting || masterHeldBack()) return;
  }
  if (st().audition.active || st().audition.busy) st().stopAudition();
  sayLost(st);
  const from = st(), range = videoRange(from);
  const job = running = new AbortController();
  const say = (phase: string, pct: number) => { if (running === job && !job.signal.aborted) useStore.setState({ exporting: { phase, pct, video: true } }); };
  useVideo.setState({ saved: null });
  say('Rendering the master', 0);
  const held: { partial: string | null } = { partial: null };
  try {
    const cover = await readCover(from.coverArt);
    const cut = await cutOf(from, range, say, job.signal);
    const memory: Uint8Array[] = [];
    const { sink, done } = target ? fileSink(bridge, target, held) : memorySink(memory);
    const made = await makeVideo({
      ...cut, shape: from.videoShape, look: from.videoLook,
      picture: pictureOf(title, from.meta.artist, cover), album: from.meta.album, year: from.meta.year,
    }, sink, (p) => say('Drawing the pictures', 0.15 + p * 0.85), job.signal);
    job.signal.throwIfAborted();
    const path = (await done()) ?? await saveExportFile(await new Blob(memory as BlobPart[]).arrayBuffer(), name, 'video/mp4');
    if (path) useVideo.setState({ saved: { path, text: videoFacts(made) } });
  } catch (err) {
    if (held.partial) await bridge.discardFile?.(held.partial).catch(() => undefined);
    if (!job.signal.aborted) st().pushToast(`The video failed. ${asSentence(fileErrorText(err))}.`, 'fault');
  } finally {
    if (running === job) running = null;
    useStore.setState({ exporting: null });
  }
}

/** "1920 × 1080, 34.2 MB" */
const videoFacts = (v: { width: number; height: number; bytes: number }): string => `${v.width} × ${v.height}, ${(v.bytes / 2 ** 20).toFixed(1)} MB`;

/** Onto the disk as it comes, under a name of its own until it is whole. */
function fileSink(bridge: any, target: string, held: { partial: string | null }): { sink: Sink; done: () => Promise<string | null> } {
  const buf = (d: Uint8Array) => (d.byteLength === d.buffer.byteLength ? d.buffer : d.slice().buffer);
  return {
    sink: {
      async write(data) {
        if (held.partial) await bridge.appendFile(held.partial, buf(data));
        else held.partial = await bridge.writeFileNew(folderOf(target), `${baseName(target)}.partial`, buf(data)) as string;
      },
      patch: ({ offset, data }) => bridge.patchFile(held.partial, offset, buf(data)),
    },
    async done() {
      const path = await bridge.commitFile(held.partial) as string;
      held.partial = null;
      return path;
    },
  };
}

function memorySink(parts: Uint8Array[]): { sink: Sink; done: () => Promise<null> } {
  return {
    sink: {
      async write(data) { parts.push(data); },
      // (The index and the media's size both lie in the first piece.)
      async patch({ offset, data }) { parts[0].set(data, offset); },
    },
    done: async () => null,
  };
}
