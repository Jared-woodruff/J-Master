// The song's video: the file it is written into, what moves in it, the part
// of the song it takes, and a run from the button to the disk with the
// browser's encoders stood in.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { AAC_FRAME, Mp4Writer, type Mp4Plan } from '../src/lib/mp4';
import { Bars, BARS_FFT } from '../src/lib/video-bars';
import { PLAIN, coloursOf, contrast } from '../src/lib/video-colours';
import { BAR_COUNT, PILLARS, VIDEO_LOOKS, VIDEO_SHAPES, drawPicture, sizeOf } from '../src/lib/video-picture';
import { cutFor, pictureCount, shapeOf } from '../src/audio/video';
import { encodeWavFloat, floatsOfWav } from '../src/audio/wav';
import { boot, type Booted } from './lib/store-harness';
import { sine } from './lib/signals';

// ── reading an MP4 back ───────────────────────────────────────────────
interface Atom { type: string; at: number; size: number; body: number }
const HOLDERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta', 'dinf']);
function atoms(b: Uint8Array, from = 0, to = b.length): Atom[] {
  const v = new DataView(b.buffer, b.byteOffset), out: Atom[] = [];
  for (let at = from; at < to;) {
    let size = v.getUint32(at), body = at + 8;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (size === 1) { size = v.getUint32(at + 8) * 2 ** 32 + v.getUint32(at + 12); body = at + 16; }
    assert.ok(size >= 8 && at + size <= to, `${type} at ${at} ends inside its box`);
    out.push({ type, at, size, body });
    if (HOLDERS.has(type)) out.push(...atoms(b, body, at + size));
    at += size;
  }
  return out;
}
const words = (b: Uint8Array, a: Atom, skip = 0): number[] => {
  const v = new DataView(b.buffer, b.byteOffset), out: number[] = [];
  for (let at = a.body + 4 + skip; at + 4 <= a.at + a.size; at += 4) out.push(v.getUint32(at));
  return out;
};
/** Every sample of a track, found the way a player finds it. */
function samplesOf(b: Uint8Array, track: number): Uint8Array[] {
  const all = atoms(b), of = (type: string) => all.filter((a) => a.type === type)[track];
  const [, count, ...sizes] = words(b, of('stsz')), [runs, ...offs] = words(b, of('co64')), [, ...per] = words(b, of('stsc'));
  const out: Uint8Array[] = [];
  for (let r = 0; r < runs; r++) {
    let n = 0;
    for (let i = 0; i < per.length; i += 3) if (per[i] <= r + 1) n = per[i + 1];
    let at = offs[r * 2] * 2 ** 32 + offs[r * 2 + 1];
    for (; n > 0; n--) { const size = sizes[out.length]; out.push(b.subarray(at, at + size)); at += size; }
  }
  assert.equal(out.length, count);
  return out;
}
const CODECS = { avcC: new Uint8Array([1, 100, 0, 40]), colour: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false }, aac: new Uint8Array([17, 144]) };
function written(plan: Mp4Plan, frames: { data: Uint8Array; key: boolean }[], sound: Uint8Array[]): Uint8Array {
  const w = new Mp4Writer(plan), parts = [w.begin()];
  let s = 0;
  for (let i = 0; i < frames.length; i += plan.fps) {
    const to = i + plan.fps >= frames.length ? sound.length : Math.round(((i + plan.fps) / plan.fps) * plan.sampleRate / AAC_FRAME);
    parts.push(w.stretch(frames.slice(i, i + plan.fps), sound.slice(s, to)));
    s = to;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  for (const p of w.finish(CODECS)) out.set(p.data, p.offset);
  return out;
}

test('a video’s index leads a player to every picture and every stretch of sound', () => {
  const samples = 48000 * 3 + 500, soundFrames = Math.ceil(samples / AAC_FRAME);
  const frames = Array.from({ length: 91 }, (_, i) => ({ data: Uint8Array.from({ length: 5 + (i % 7) }, () => i), key: i % 60 === 0 }));
  const sound = Array.from({ length: soundFrames }, (_, i) => new Uint8Array(3 + (i % 4)).fill(200 - i % 50));
  const b = written({ width: 1080, height: 1920, fps: 30, frames: 91, sampleRate: 48000, samples, soundFrames, priming: 0, title: 'Señal № 9', artist: 'The Night Shift' }, frames, sound);
  assert.deepEqual(samplesOf(b, 0), frames.map((f) => f.data));
  assert.deepEqual(samplesOf(b, 1), sound);
  const all = atoms(b), top = all.filter((a) => ['ftyp', 'moov', 'free', 'mdat'].includes(a.type));
  assert.deepEqual(top.map((a) => a.type), ['ftyp', 'moov', 'free', 'mdat'], 'the index is in front');
  assert.equal(top[3].at + top[3].size, b.length);
  assert.deepEqual(words(b, all.find((a) => a.type === 'stss')!), [2, 1, 61], 'where a player can start');
  assert.deepEqual(words(b, all.find((a) => a.type === 'elst')!), [1, samples, 0, 0x10000], 'the sound ends where the song ends');
  assert.ok(Buffer.from(b).includes(Buffer.from('Señal № 9', 'utf8')));
});

test('the room set aside for the index is enough for an hour, and for words of any kind', () => {
  const n = 3600, soundFrames = Math.ceil((n * 48000) / AAC_FRAME), one = new Uint8Array(1);
  const plan = { width: 1920, height: 1080, fps: 30, frames: n * 30, sampleRate: 48000, samples: n * 48000, soundFrames, priming: 1024, title: '夜'.repeat(300), artist: '🎛'.repeat(200) };
  const b = written(plan, new Array(n * 30).fill({ data: one, key: true }), new Array(soundFrames).fill(one));
  assert.equal(samplesOf(b, 0).length, n * 30);
});

// ── what goes in ──────────────────────────────────────────────────────
test('all of the song goes in as it is; a part ends in a fade, and starts without a click', () => {
  const l = new Float32Array(48000 * 20).fill(0.5), r = new Float32Array(48000 * 20).fill(-0.25);
  const all = cutFor(l, r, 48000, 0, 20);
  assert.deepEqual([all.l, all.r], [l, r]);
  const part = cutFor(l, r, 48000, 4, 12);
  assert.equal(part.l.length, 48000 * 8);
  assert.equal(part.l[0], 0);
  assert.equal(part.l[600], 0.5);
  assert.equal(part.l[48000 * 7 - 1], 0.5);
  assert.ok(Math.abs(part.l[48000 * 7.5] - 0.5 * Math.SQRT1_2) < 1e-3 && part.r.at(-1) === 0);
  assert.equal(cutFor(l, r, 48000, 12, 20).l.at(-1), 0.5, 'the song’s own ending is left alone');
  assert.equal(l[48000 * 4], 0.5, 'the master itself is not touched');
  const rounded = cutFor(l, r, 48000, 0.00002, 19.99997);
  assert.deepEqual([rounded.l.length, rounded.l[0], rounded.l.at(-1)], [l.length, 0.5, 0.5], 'all of it, give or take the rounding, is all of it');
  assert.equal(pictureCount(48000 * 2 + 1, 48000), 61, 'the sound never outlasts the picture');
});

test('the master comes out of its WAV as it went in', () => {
  const l = Float32Array.from([0, 1.25, -0.5]), r = Float32Array.from([0.1, -1, 0.3]);
  assert.deepEqual(floatsOfWav(encodeWavFloat(l, r, 44100, { title: 'x' } as any)), { l, r, sampleRate: 44100 });
});

test('the bars answer to what plays: bass on the left, highs on the right, and they sink when it stops', () => {
  const bars = new Bars(BAR_COUNT, 48000), silent = new Float32Array(BARS_FFT);
  const top = (hz: number) => {
    const x = sine(hz, 0.2, 48000, -12), b = new Bars(BAR_COUNT, 48000).read(x, x, 2000, -14, 1);
    return b.indexOf(Math.max(...b));
  };
  const at = [60, 250, 1000, 4000, 11000].map(top);
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.ok(at[0] < 5 && at[4] > BAR_COUNT - 5, at.join(' '));
  assert.ok(bars.read(silent, silent, 0, -14, 1).every((v) => v === 0));
  const x = sine(1000, 0.2, 48000, -12);
  const high = Math.max(...bars.read(x, x, 2000, -14, 1 / 30));
  const next = Math.max(...bars.read(silent, silent, 0, -14, 1 / 30));
  assert.ok(next < high && next > high - 0.1, 'it sinks, it does not drop');
  // Before the song and after it there is nothing to read, and nothing breaks.
  assert.ok(bars.read(x, x, -1000, -14, 1).every((v) => Number.isFinite(v)));
  assert.ok(bars.read(x, x, x.length - 10, -14, 1).every((v) => Number.isFinite(v)));
  assert.ok(bars.rest(new Float32Array(4096).fill(-40), -14).every((v) => v >= 0 && v <= 1));
});

const rgb = (css: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255) as [number, number, number];
test('the colours come from the cover, and can always be read', () => {
  const cover = (...c: [number, number, number][]) => c.flatMap((p) => Array.from({ length: 50 }, () => [...p, 255]).flat());
  assert.deepEqual(coloursOf(cover([20, 20, 20], [230, 230, 230])), { ...PLAIN, live: PLAIN.ink }, 'a cover without colour');
  const orange = rgb(coloursOf(cover([27, 42, 74], [255, 122, 60])).live);
  assert.ok(orange[0] > 0.9 && orange[2] < 0.4, 'the liveliest colour is the one that moves');
  for (const c of [[0, 0, 90], [120, 0, 0], [0, 80, 0], [90, 0, 120], [250, 250, 90], [255, 0, 255]] as [number, number, number][]) {
    const v = coloursOf(cover(c, [10, 10, 10]));
    for (const [what, least] of [['live', 4.5], ['ink', 12], ['quiet', 6]] as const) assert.ok(contrast(rgb(v[what]), rgb(v.ground)) >= least, `${what} on ${c}`);
  }
});

/** A canvas that only remembers: every letter is 0.6 of its size wide. */
function paper() {
  const drawn: { text: string; x: number; y: number; w: number; px: number }[] = [], rects: number[][] = [];
  const px = () => +/(\d+(?:\.\d+)?)px/.exec(ctx.font)![1];
  const ctx: any = {
    font: '10px x', measureText: (t: string) => ({ width: Array.from(t).length * px() * 0.6 }),
    fillText: (text: string, x: number, y: number) => drawn.push({ text, x, y, w: Array.from(text).length * px() * 0.6, px: px() }),
    fillRect: (...a: number[]) => rects.push(a),
  };
  for (const f of ['drawImage', 'save', 'restore', 'translate', 'rotate', 'beginPath', 'arc', 'clip', 'fill', 'stroke']) ctx[f] = () => undefined;
  return { ctx, drawn, rects };
}
test('whatever a song is called, its words stay in the picture', () => {
  const long = 'An Unreasonably Long Title That Somebody Has Really Given to a Song (Extended Midnight Version) [Remastered]';
  for (const { id: shape } of VIDEO_SHAPES) for (const { id: look } of VIDEO_LOOKS) for (const cover of [null, {} as any]) {
    for (const title of ['Night', 'Midnight Static', long, 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen', '']) {
      const { ctx, drawn, rects } = paper(), { width, height } = sizeOf(shape);
      drawPicture(ctx, shape, look, { title, artist: 'The Night Shift', cover, coverSize: { width: 1000, height: 700 }, colours: PLAIN, shape: new Float32Array(PILLARS).fill(1) },
        { done: 0.5, sec: 3, bars: new Float32Array(BAR_COUNT).fill(1) });
      const why = `${shape} ${look} ${title}`;
      assert.equal(drawn.at(-1)!.text, 'The Night Shift', why);
      for (const d of drawn) assert.ok(d.x >= 60 && d.x + d.w <= width - 60 && d.y - d.px * 0.8 >= 60 && d.y <= height - 60, `${why}: ${JSON.stringify(d)}`);
      if (shape === 'tall') for (const d of drawn) assert.ok(d.y < 1620, `${why}: clear of the app’s own buttons`);
      if (look !== 'record') for (const [x, y, w, h] of rects) assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height, `${why}: ${[x, y, w, h]}`);
      if (title === 'Night') assert.equal(drawn[0].text, 'Night');
    }
  }
});

test('the song’s shape reaches the top once, and follows how loud it is', () => {
  const x = sine(200, 4, 48000, -6);
  for (let i = 0; i < x.length / 2; i++) x[i] *= 0.25;
  const s = shapeOf(x, x);
  assert.equal(s.length, PILLARS);
  assert.ok(Math.abs(Math.max(...s) - 1) < 1e-6 && s[10] < 0.2 && s[100] > 0.9);
});

// ── from the button to the disk ───────────────────────────────────────
let b: Booted, video: any, heard: Float32Array[] = [];
const st = () => b.useStore.getState();
const PEAKS = [
  { startSec: 0, endSec: 20, label: 'INTRO' }, { startSec: 20, endSec: 38, label: 'PEAK' }, { startSec: 38, endSec: 60, label: 'LOW' },
  { startSec: 60, endSec: 100, label: 'PEAK' }, { startSec: 100, endSec: 175, label: 'MID' }, { startSec: 175, endSec: 200, label: 'PEAK' },
];

class FakeEncoder extends EventTarget {
  static made = 0;
  static failAt = Infinity;
  static isConfigSupported = async () => ({ supported: true });
  state = 'configured';
  encodeQueueSize = 0;
  constructor(private o: any) { super(); }
  configure() { /* any will do */ }
  async flush() { /* nothing waits */ }
  close() { this.state = 'closed'; }
  encode(x: any, how?: { keyFrame: boolean }) {
    const n = x.numberOfFrames ? x.numberOfFrames / 1024 : 1;
    for (let i = 0; i < n; i++) {
      FakeEncoder.made++;
      if (FakeEncoder.made >= FakeEncoder.failAt) { this.o.error(new Error('the encoder gave up')); return; }
      this.o.output({ byteLength: 4, timestamp: x.timestamp, type: how?.keyFrame ? 'key' : 'delta', copyTo: (d: Uint8Array) => d.fill(7) },
        { decoderConfig: { description: new Uint8Array([17, 144]), colorSpace: null } });
    }
  }
}

before(async () => {
  b = await boot();
  const g = globalThis as any;
  g.VideoEncoder = FakeEncoder;
  g.AudioEncoder = FakeEncoder;
  g.VideoFrame = class { timestamp: number; constructor(_c: unknown, o: any) { this.timestamp = o.timestamp; } close() { /* gone */ } };
  g.AudioData = class { timestamp: number; numberOfFrames: number; constructor(o: any) { this.timestamp = o.timestamp; this.numberOfFrames = o.numberOfFrames; heard.push(o.data); } close() { /* gone */ } };
  g.OffscreenCanvas = class { getContext() { return paper().ctx; } };
  g.document.fonts = { load: async () => [] };
  video = await import('../src/state/video');
  await st().loadFile(new ArrayBuffer(8), 'Night Bus.wav', 'C:\\m\\Night Bus.wav');
  b.useStore.setState((s: any) => ({ tempo: { bpm: 120, sections: PEAKS }, source: { ...s.source, durationSec: 200 } }));
  b.engine.inputFor = async (p: any) => ({ l: new Float32Array(8), r: new Float32Array(8), lufs: -12, params: p });
  // A master of the kept part, two samples a second long would do; a real rate keeps the sums honest.
  b.engine.renderBuffers = async (_l: any, _r: any, p: any) => {
    const n = Math.round(((p.trimEndSec || 200) - (p.trimStartSec || 0)) * 8000), x = Float32Array.from({ length: n }, (_, i) => i / n);
    return { data: encodeWavFloat(x, x, 8000), stats: { integratedLufs: -12 } };
  };
});

test('a short video starts where the loudest part starts, and never runs past the end', () => {
  const best = (sec: number) => video.bestPart(st(), sec);
  assert.deepEqual(best(15), [20, 35], 'the first loud part that lasts');
  assert.deepEqual(best(30), [60, 90], 'the one that lasts as long as the video');
  assert.deepEqual(best(60), [60, 120], 'the longest there is');
  assert.deepEqual(best(500), [0, 200]);
  b.useStore.setState({ tempo: { bpm: 120, sections: [PEAKS[5]] } });
  assert.deepEqual(best(30), [170, 200], 'too near the end: moved back until it fits');
  b.useStore.setState({ tempo: { bpm: 120, sections: [{ startSec: 40, endSec: 52, label: 'PEAK' }, PEAKS[5]] } });
  assert.deepEqual(best(30), [40, 70], 'a shorter one that fits goes before a longer one that does not');
  b.useStore.setState({ tempo: null });
  b.engine.loudestSec = () => 12;
  assert.deepEqual(best(15), [12, 27]);
  b.useStore.setState({ tempo: { bpm: 120, sections: PEAKS } });
});

test('what is looped is what goes in, as far as the master has it', () => {
  assert.deepEqual(video.videoRange(st()), [0, 200]);
  assert.ok(video.wholeSong(st()));
  video.pickPart(30);
  assert.deepEqual([st().loopStartSec, st().loopEndSec, st().playheadSec], [60, 90, 60]);
  assert.deepEqual(video.videoRange(st()), [60, 90]);
  b.useStore.setState({ trimStartSec: 70 });
  assert.deepEqual(video.videoRange(st()), [70, 90]);
  b.useStore.setState({ trimStartSec: 90 });
  assert.deepEqual(video.videoRange(st()), [90, 200], 'a loop over nothing but what is cut');
  b.useStore.setState({ trimStartSec: 0 });
  video.pickPart(null);
  assert.equal(st().loopStartSec, null);
});

/** A disk in memory that says what happened to it. */
function disk() {
  const did: string[] = [], bytes: number[] = [];
  Object.assign(b.bridge, {
    saveAs: async (name: string) => { did.push(`ask ${name}`); return `C:\\v\\${name}`; },
    writeFileNew: async (dir: string, name: string, d: ArrayBuffer) => { did.push(`new ${name}`); bytes.push(...new Uint8Array(d)); return `${dir}\\${name}`; },
    appendFile: async (_p: string, d: ArrayBuffer) => { bytes.push(...new Uint8Array(d)); },
    patchFile: async (_p: string, at: number, d: ArrayBuffer) => { new Uint8Array(d).forEach((v, i) => { bytes[at + i] = v; }); },
    commitFile: async (p: string) => { did.push('keep'); return p.replace(/\.partial$/, ''); },
    discardFile: async () => { did.push('discard'); },
  });
  return { did, file: () => Uint8Array.from(bytes) };
}

test('a video of a part is written as it is made, and named after the song and its shape', async () => {
  const d = disk();
  video.pickPart(15);
  st().setVideo({ videoShape: 'tall' });
  await video.saveVideo();
  assert.deepEqual(d.did, ['ask Night Bus - Short.mp4', 'new Night Bus - Short.mp4.partial', 'keep'], b.toasts().join(' | '));
  assert.equal(samplesOf(d.file(), 0).length, 15 * 30);
  assert.equal(samplesOf(d.file(), 1).length, Math.ceil((15 * 8000) / 1024));
  assert.match(video.useVideo.getState().saved.path, /Night Bus - Short\.mp4$/);
  assert.equal(st().exporting, null);
});

test('a part is cut from where it lies in the master, not in the song', async () => {
  disk();
  heard = [];
  b.useStore.setState({ trimStartSec: 10 });
  st().setLoopRange(60, 75);
  await video.saveVideo();
  // Half a second in: the master starts ten seconds into the song, and rises from 0 to 1 over its 190.
  assert.ok(Math.abs(heard[0][4000] - 50.5 / 190) < 1e-4, String(heard[0][4000]));
  b.useStore.setState({ trimStartSec: 0 });
});

test('the window gets its turn while a video is drawn', async () => {
  const d = disk(), made = FakeEncoder.made;
  video.pickPart(null);
  let seen = 0, over = false;
  const done = video.saveVideo().then(() => { over = true; });
  while (!over && seen < 0.3) {
    await new Promise((go) => setImmediate(go));
    seen = st().exporting?.pct ?? seen;
  }
  video.cancelVideo();
  await done;
  assert.ok(seen >= 0.3 && seen < 1, `it was heard at ${seen}`);
  assert.ok(FakeEncoder.made - made < 200 * 30, 'and drew no further');
  assert.equal(d.did.at(-1), 'discard');
});

test('called off, or broken off, a video leaves nothing on the disk', async () => {
  let d = disk();
  b.bridge.saveAs = async () => null;
  await video.saveVideo();
  assert.deepEqual(d.did, []);
  assert.equal(st().exporting, null);

  d = disk();
  video.pickPart(15);
  const said = b.toasts().length, append = b.bridge.appendFile, states: any[] = [];
  b.bridge.appendFile = async (p: string, x: ArrayBuffer) => {
    states.push(st().exporting.video);
    video.cancelVideo();
    await append(p, x);
  };
  await video.saveVideo();
  assert.equal(d.did.at(-1), 'discard');
  assert.deepEqual(states, [true]);
  assert.equal(b.toasts().length, said, 'whoever calls it off knows');
  assert.equal(st().exporting, null);
  assert.equal(video.useVideo.getState().saved, null);

  // At the very last moment, with every picture drawn: still nothing, also not over an old file.
  d = disk();
  b.bridge.patchFile = async () => { video.cancelVideo(); };
  await video.saveVideo();
  assert.equal(d.did.at(-1), 'discard');
  assert.ok(!d.did.includes('keep'));
  assert.equal(b.toasts().length, said);

  // While the master is rendered, which can't be stopped: it says that it was heard.
  d = disk();
  const render = b.engine.renderBuffers;
  b.engine.renderBuffers = async (...a: any[]) => {
    states.push(st().exporting.phase);
    video.cancelVideo();
    a[6]({ phase: 'Rendering', pct: 0.5 });
    states.push(st().exporting.phase);
    return render(...a);
  };
  await video.saveVideo();
  b.engine.renderBuffers = render;
  assert.deepEqual(states.slice(1), ['Rendering the master', 'Stopping']);
  assert.ok(!d.did.some((x) => x.startsWith('new')));
  assert.equal(st().exporting, null);

  d = disk();
  FakeEncoder.failAt = FakeEncoder.made + 200;
  await video.saveVideo();
  FakeEncoder.failAt = Infinity;
  assert.equal(d.did.at(-1), 'discard');
  assert.ok(b.toasts().some((t) => /The video failed\. The encoder gave up\./.test(t)), b.toasts().join(' | '));
  assert.equal(st().exporting, null);

  d = disk();
  b.bridge.appendFile = async () => { throw new Error('ENOSPC: no space left on device'); };
  await video.saveVideo();
  assert.equal(d.did.at(-1), 'discard');
  assert.ok(b.toasts().some((t) => /The video failed\. There is no space left on the drive\./.test(t)));
});

test('a video says what is missing from the master, as an export does', async () => {
  disk();
  b.useStore.setState({ deskTakes: [{ id: 't', name: 'My vocal', status: 'missing' }] });
  await video.saveVideo();
  assert.ok(b.toasts().some((t) => /My vocal/.test(t)), b.toasts().join(' | '));
  b.useStore.setState({ deskTakes: [] });
});

test('a video waits for what an export waits for', async () => {
  const d = disk();
  b.useStore.setState({ loading: true });
  await video.saveVideo();
  b.useStore.setState({ loading: false, exporting: { phase: 'x', pct: 0 } });
  await video.saveVideo();
  b.useStore.setState({ exporting: null });
  assert.deepEqual(d.did, []);
});
