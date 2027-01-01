// Makes the video file of a song: the master's own samples as AAC, a picture
// for every thirtieth of a second drawn from them, and both written out as
// they come, so a long mix needs no more memory than a short one.
import { AAC_FRAME, Mp4Writer, type Colour, type Patch } from '../lib/mp4';
import { BAR_COUNT, PILLARS, VIDEO_FONTS, drawPicture, sizeOf, type Picture, type VideoLook, type VideoShape } from '../lib/video-picture';
import { Bars, BARS_FFT } from '../lib/video-bars';

export const VIDEO_FPS = 30;
/** YouTube asks for 8 Mbit/s at this size. */
const BITRATE = 8_000_000;
/** The most the AAC encoder in Windows gives. */
const SOUND_BITRATE = 192_000;
/** What the encoder leaves the sound late by. */
const PRIMING = 0;
/** H.264, High profile, level 4.0: what every phone and every service takes at this size. */
const CODEC = 'avc1.640028';

/** Where the file goes, piece by piece. */
export interface Sink {
  write(data: Uint8Array): Promise<void>;
  patch(p: Patch): Promise<void>;
}

export interface VideoJob {
  l: Float32Array;
  r: Float32Array;
  sampleRate: number;
  /** How loud the whole master is: what the moving parts are measured against. */
  lufs: number;
  shape: VideoShape;
  look: VideoLook;
  picture: Omit<Picture, 'shape'>;
  album?: string;
  year?: string;
}

/** The part of a master a video is made of: cut out, and faded where the song goes on without it. */
export function cutFor(l: Float32Array, r: Float32Array, sampleRate: number, startSec: number, endSec: number): { l: Float32Array; r: Float32Array } {
  // (Within a hundredth of a second of an end, it is that end: the moments come rounded.)
  const near = 0.011 * sampleRate, at = (sec: number) => Math.max(0, Math.min(l.length, Math.round(sec * sampleRate)));
  const from = at(startSec) < near ? 0 : at(startSec);
  const to = l.length - at(endSec) < near ? l.length : Math.max(from, at(endSec));
  const out = { l: l.slice(from, to), r: r.slice(from, to) }, n = to - from;
  // In: too short to hear, long enough not to click. Out: a second, so it ends instead of stopping.
  const fadeIn = from > 0 ? Math.min(n, Math.round(0.01 * sampleRate)) : 0;
  const fadeOut = to < l.length ? Math.min(n, Math.round(Math.min(1, n / sampleRate / 4) * sampleRate)) : 0;
  for (const x of [out.l, out.r]) {
    for (let i = 0; i < fadeIn; i++) x[i] *= i / fadeIn;
    for (let i = 0; i < fadeOut; i++) x[n - 1 - i] *= Math.sin((Math.PI / 2) * (i / fadeOut));
  }
  return out;
}

/** The shape of a stretch of music, in as many heights as the picture draws: the highest reaches 1. */
export function shapeOf(l: Float32Array, r: Float32Array, count = PILLARS): Float32Array {
  const out = new Float32Array(count), step = l.length / count;
  for (let i = 0; i < count; i++) {
    let sum = 0, n = 0;
    for (let k = Math.floor(i * step); k < (i + 1) * step && k < l.length; k++) { sum += l[k] * l[k] + r[k] * r[k]; n += 2; }
    out[i] = Math.sqrt(sum / Math.max(1, n));
  }
  return levelled(out);
}

/** Loud masters are loud all through: what is quieter is drawn a little quieter still, or it would be a block. */
export function levelled(rms: Float32Array): Float32Array {
  const top = rms.reduce((a, b) => Math.max(a, b), 1e-6);
  return rms.map((v) => (v / top) ** 1.5);
}

const stopped = () => Object.assign(new Error('called off'), { name: 'AbortError' });

/** Gives the window its turn. (Not by a timer: those run once a second while the window is minimised.) */
const turn = (): Promise<void> => new Promise((go) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); go(); };
  port2.postMessage(null);
});

async function encodeSound(job: VideoJob, signal: AbortSignal): Promise<{ frames: Uint8Array[]; config: Uint8Array }> {
  const frames: Uint8Array[] = [];
  let config: Uint8Array | null = null, failed: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      frames.push(b);
      const d = meta?.decoderConfig?.description;
      if (d && !config) config = bytesOf(d).slice();
    },
    error: (e) => { failed = e; },
  });
  try {
    encoder.configure({ codec: 'mp4a.40.2', sampleRate: job.sampleRate, numberOfChannels: 2, bitrate: SOUND_BITRATE });
    const n = job.l.length;
    // Whole frames only: the last one is filled up with silence.
    for (let i = 0; i < n && !failed; i += 48 * AAC_FRAME) {
      if (signal.aborted) throw stopped();
      const count = Math.min(48 * AAC_FRAME, Math.ceil((n - i) / AAC_FRAME) * AAC_FRAME), data = new Float32Array(count * 2);
      data.set(job.l.subarray(i, i + count));
      data.set(job.r.subarray(i, i + count), count);
      const piece = new AudioData({ format: 'f32-planar', sampleRate: job.sampleRate, numberOfFrames: count, numberOfChannels: 2, timestamp: Math.round((i * 1e6) / job.sampleRate), data });
      encoder.encode(piece);
      piece.close();
      while (encoder.encodeQueueSize > 8 && !failed) await once(encoder);
    }
    if (!failed) await encoder.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failed) throw failed;
  if (!config) throw new Error('Windows has no AAC encoder. The Media Feature Pack brings one');
  return { frames, config };
}

const bytesOf = (d: AllowSharedBufferSource): Uint8Array =>
  (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d));

/** Until an encoder has worked something off, or has stopped for good. */
const once = (e: VideoEncoder | AudioEncoder): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(done, 200);
  function done() { clearTimeout(timer); e.removeEventListener('dequeue', done); resolve(); }
  e.addEventListener('dequeue', done);
});

/** Pictures there are for so many samples. */
export const pictureCount = (samples: number, sampleRate: number): number => Math.max(1, Math.ceil((samples / sampleRate) * VIDEO_FPS));

export async function makeVideo(job: VideoJob, sink: Sink, onProgress: (done: number) => void, signal: AbortSignal): Promise<{ bytes: number; width: number; height: number; sec: number }> {
  const { width, height } = sizeOf(job.shape), { l, r, sampleRate } = job;
  await Promise.all(VIDEO_FONTS.map((f) => document.fonts.load(f, job.picture.title || 'A')));
  const sound = await encodeSound(job, signal);
  onProgress(0.04);

  const frames = pictureCount(l.length, sampleRate);
  const writer = new Mp4Writer({
    width, height, fps: VIDEO_FPS, frames, sampleRate, samples: l.length, soundFrames: sound.frames.length, priming: PRIMING,
    title: job.picture.title, artist: job.picture.artist, album: job.album, year: job.year,
  });
  let bytes = 0;
  const put = async (data: Uint8Array) => { bytes += data.length; await sink.write(data); };
  await put(writer.begin());

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('there isn’t enough memory for the pictures');
  const picture: Picture = { ...job.picture, shape: shapeOf(l, r) };
  const bars = new Bars(BAR_COUNT, sampleRate);

  let failed: unknown = null, avcC: Uint8Array | null = null, colour: Colour | null = null;
  let ready: { data: Uint8Array; key: boolean }[] = [], out = 0, soundOut = 0, last = -1;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (chunk.timestamp <= last) failed = new Error('the video encoder put the pictures out of order');
      last = chunk.timestamp;
      ready.push({ data, key: chunk.type === 'key' });
      const d = meta?.decoderConfig;
      if (d?.description && !avcC) { avcC = bytesOf(d.description).slice(); colour = d.colorSpace ?? null; }
    },
    error: (e) => { failed = e; },
  });
  /** Writes whole seconds, each with its sound. */
  const drain = async (all: boolean) => {
    while (ready.length >= VIDEO_FPS || (all && ready.length > 0)) {
      const some = ready.slice(0, VIDEO_FPS);
      ready = ready.slice(VIDEO_FPS);
      out += some.length;
      const to = out >= frames ? sound.frames.length : Math.min(sound.frames.length, Math.round(((out / VIDEO_FPS) * sampleRate) / AAC_FRAME));
      await put(writer.stretch(some, sound.frames.slice(soundOut, to)));
      soundOut = to;
    }
  };
  try {
    encoder.configure(await configFor(width, height));
    let since = performance.now();
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw stopped();
      if (failed) throw failed;
      const sec = i / VIDEO_FPS;
      bars.read(l, r, Math.round(sec * sampleRate) - BARS_FFT / 2, job.lufs, 1 / VIDEO_FPS);
      drawPicture(ctx, job.shape, job.look, picture, { done: frames > 1 ? i / (frames - 1) : 1, sec, bars: bars.at });
      const frame = new VideoFrame(canvas, { timestamp: Math.round(sec * 1e6), duration: Math.round(1e6 / VIDEO_FPS) });
      encoder.encode(frame, { keyFrame: i % (VIDEO_FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 4 && !failed) await once(encoder);
      if (ready.length >= VIDEO_FPS) await drain(false);
      // However fast the encoder is, the window gets its turn: to show how far it is, and to be called off.
      if (performance.now() - since > 25) {
        onProgress(0.04 + 0.95 * (i / frames));
        await turn();
        since = performance.now();
      }
    }
    await encoder.flush();
    if (signal.aborted) throw stopped();
  } catch (e) {
    throw failed ?? e;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  await drain(true);
  if (failed) throw failed;
  if (!avcC || out !== frames) throw new Error('the video encoder stopped early');
  for (const p of writer.finish({ avcC, colour, aac: sound.config })) await sink.patch(p);
  onProgress(1);
  return { bytes, width, height, sec: l.length / sampleRate };
}

/** The encoder in software first: it makes the same video on every computer. */
async function configFor(width: number, height: number): Promise<VideoEncoderConfig> {
  const config: VideoEncoderConfig = { codec: CODEC, width, height, framerate: VIDEO_FPS, bitrate: BITRATE, latencyMode: 'quality', avc: { format: 'avc' } };
  for (const hardwareAcceleration of ['prefer-software', 'no-preference'] as const) {
    const c = { ...config, hardwareAcceleration };
    if ((await VideoEncoder.isConfigSupported(c)).supported) return c;
  }
  throw new Error('this computer has no H.264 encoder');
}
