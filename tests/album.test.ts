// The album: where each song lands, what lies between two of them, the
// samples where they overlap, and the image, CUE and manifest that come of
// it. The store runs for real; only the audio engine and the disk are
// stand-ins.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, CLEAN_CHECKS, CLEAN_DIAG, type Booted } from './lib/store-harness';
import { pinkNoise } from './lib/signals';
import {
  planLevels, planAlbum, cleanTrim, cleanJoin, fadeRoomSec, fadeIndexFrame, readFloatWav, stripBars, SongChain, pcmPieces,
  RECORD_RANGE_DB, FADE_MAX_SEC, type AlbumSettings, type AlbumTrack,
} from '../src/lib/album-join';
import { encodeWavFloat, encodeWavFromInt } from '../src/audio/wav';
import { quantizeStereo } from '../src/audio/flac';
import { measureTruePeakDb, measureIntegratedLufs } from '../src/audio/dsp/loudness';
import { dbToLin, PRESETS } from '../src/audio/dsp/params';

const RATE = 44100;
const FRAME = 588;

// ── levels ────────────────────────────────────────────────────────────
test('each to the target: the target, or the one its preset has, and the hand’s own half dBs', () => {
  assert.deepEqual(planLevels('target', -14, [{ lufs: -9 }, {}, { lufs: -20, trimDb: -1.5 }, { ownTarget: -9 }, { ownTarget: -9, trimDb: 1 }]),
    [-14, -14, -15.5, -9, -8]);
});

test('the record’s levels: the loudest on the target, the others as far under it as they were, six at most', () => {
  assert.deepEqual(planLevels('record', -14, [{ lufs: -12.4 }, { lufs: -9.2 }, { lufs: -9.6 }, { lufs: -22 }]),
    [-17.2, -14, -14.4, -14 - RECORD_RANGE_DB]);
  // A preset brings its sound; the level is the record's.
  assert.deepEqual(planLevels('record', -14, [{ lufs: -9, ownTarget: -9 }, { lufs: -11, ownTarget: -8 }]), [-14, -16]);
  // A trim is on top of that, the loudest song's included.
  assert.deepEqual(planLevels('record', -14, [{ lufs: -9, trimDb: -1 }, { lufs: -11, trimDb: 0.5 }]), [-15, -15.5]);
});

test('a song nobody has measured holds the record’s levels open; one nobody can read does not', () => {
  assert.deepEqual(planLevels('record', -14, [{ lufs: -9 }, {}, { lufs: -12 }]), [null, null, null]);
  assert.deepEqual(planLevels('record', -14, [{ lufs: -9 }, { unreadable: true }, { lufs: -12 }]), [-14, null, -17]);
  // Silence is no quiet song, and never the loudest.
  assert.deepEqual(planLevels('record', -14, [{ lufs: -Infinity }, { lufs: -70 }, { lufs: -12 }]), [-14, -14, -14]);
  assert.deepEqual(planLevels('record', -14, [{ lufs: -Infinity }]), [-14]);
});

test('no song is asked to land where the console could not send it', () => {
  assert.deepEqual(planLevels('target', -7, [{ trimDb: 3 }]), [-6]);
  assert.deepEqual(planLevels('record', -20, [{ lufs: -9 }, { lufs: -19, trimDb: -6 }]), [-20, -24]);
});

test('trims and joins from a file: on their grid and in range, or not there', () => {
  assert.deepEqual([0.3, 0.2, -0.2, -99, 99, 1.75, NaN, '1', null, undefined].map(cleanTrim), [0.5, 0, 0, -6, 3, 2, 0, 0, 0, 0]);
  assert.ok(Object.is(cleanTrim(-0.2), 0), 'no minus zero');
  assert.deepEqual(cleanJoin({ kind: 'gap', sec: 99 }), { kind: 'gap', sec: 5 });
  assert.deepEqual(cleanJoin({ kind: 'gap', sec: -1 }), { kind: 'gap', sec: 0 });
  assert.deepEqual(cleanJoin({ kind: 'fade', sec: 0 }), { kind: 'fade', sec: 0.5 });
  assert.deepEqual(cleanJoin({ kind: 'fade', sec: 3.14159, more: 1 }), { kind: 'fade', sec: 3.1 });
  for (const bad of [null, undefined, 5, 'fade', {}, { kind: 'fade' }, { kind: 'cut', sec: 1 }, { kind: 'gap', sec: NaN }, { kind: 'gap', sec: '2' }]) {
    assert.equal(cleanJoin(bad), undefined);
  }
});

// ── the plan ──────────────────────────────────────────────────────────
const SET: AlbumSettings = { levels: 'target', target: -14, join: 'gap', gapSec: 2, fadeSec: 4 };
const tracks = (...sec: (number | undefined)[]): AlbumTrack[] => sec.map((keptSec) => ({ keptSec, lufs: keptSec === undefined ? undefined : -10 }));

test('gaps add to the running time, crossfades take from it', () => {
  const gaps = planAlbum(tracks(100, 120, 90), SET);
  assert.equal(gaps.runtimeSec, 314);
  assert.deepEqual(gaps.starts, [0, 102, 224]);
  const fades = planAlbum(tracks(100, 120, 90), { ...SET, join: 'fade' });
  assert.equal(fades.runtimeSec, 302);
  assert.deepEqual(fades.starts, [0, 96, 212]);
  assert.deepEqual(fades.joins.map((j) => [j.kind, j.sec, j.own, j.short]), [['fade', 4, false, null], ['fade', 4, false, null]]);
  // One join of its own among the album's.
  const list = tracks(100, 120, 90);
  list[1].join = { kind: 'fade', sec: 6 };
  const mixed = planAlbum(list, SET);
  assert.equal(mixed.runtimeSec, 100 + 2 + 120 - 6 + 90);
  assert.deepEqual(mixed.joins.map((j) => j.own), [false, true]);
  // The last song's own join waits for a song to come after it.
  list[2].join = { kind: 'fade', sec: 6 };
  assert.equal(planAlbum(list, SET).joins.length, 2);
  assert.deepEqual(planAlbum([], SET), { lands: [], joins: [], starts: [], runtimeSec: 0, waiting: 0 });
});

test('a crossfade takes no more than its songs can give, and says so', () => {
  assert.equal(fadeRoomSec(300), FADE_MAX_SEC);
  const plan = planAlbum(tracks(100, 10, 100, 5, 100, 4.2), { ...SET, join: 'fade', fadeSec: 8 });
  assert.deepEqual(plan.joins.map((j) => [j.kind, j.sec, j.short, j.askedSec]), [
    ['fade', 4, 'cut', 8], ['fade', 4, 'cut', 8], ['fade', 0.9, 'cut', 8], ['fade', 0.9, 'cut', 8],
    // Four seconds and a bit can't share any: they meet with nothing between them.
    ['gap', 0, 'none', 8],
  ]);
});

test('no track comes out under four seconds, however short the songs', () => {
  for (let sec = 4; sec < 40; sec += 0.13) {
    const plan = planAlbum(tracks(60, sec, sec, 60), { ...SET, join: 'fade', fadeSec: 12 });
    // Where the indexes land once the samples are counted.
    let at = 0;
    const index = [0];
    [60, sec, sec, 60].forEach((s, i) => {
      if (i === 3) return;
      const j = plan.joins[i];
      at += Math.round(s * RATE);
      if (j.kind === 'gap') { at = Math.ceil(at / FRAME) * FRAME + Math.round(j.sec * 75) * FRAME; index.push(at / FRAME); return; }
      const shared = Math.round(j.sec * RATE);
      at -= shared;
      index.push(fadeIndexFrame(at, shared));
    });
    for (let i = 0; i < 3; i++) assert.ok(index[i + 1] - index[i] >= 300, `${sec.toFixed(2)} s: track ${i + 1} is ${index[i + 1] - index[i]} frames`);
    // And a song in the middle is never in two crossfades at once.
    for (const i of [1, 2]) {
      const both = [plan.joins[i - 1], plan.joins[i]].reduce((a, j) => a + (j.kind === 'fade' ? j.sec : 0), 0);
      assert.ok(both <= Math.max(0, sec - 2) + 1e-9, `${sec.toFixed(2)} s shares ${both}`);
    }
  }
});

test('songs still to be measured are counted, and take no time yet', () => {
  const plan = planAlbum(tracks(100, undefined, 90), { ...SET, levels: 'record', join: 'fade' });
  assert.equal(plan.waiting, 1);
  assert.equal(plan.runtimeSec, 190);
  assert.deepEqual(plan.lands, [null, null, null]);
  assert.equal(planAlbum([...tracks(100), { unreadable: true }], SET).waiting, 0);
});

test('the strip is to scale and fills its width; every join can be seen', () => {
  for (const width of [560, 660]) {
    for (const n of [1, 2, 9, 30, 99]) {
      const secs = Array.from({ length: n }, (_, i) => 120 + (i % 5) * 40);
      const joins = secs.slice(1).map((_, i) => (i % 3 === 0 ? { kind: 'fade' as const, sec: 4 } : { kind: 'gap' as const, sec: i % 3 }));
      const bars = stripBars(secs, joins, width);
      assert.equal(bars.length, n);
      assert.equal(bars[0].x0, 0);
      assert.ok(Math.abs(bars[n - 1].x1 - width) < 0.5, `${n} songs end at ${bars[n - 1].x1} of ${width}`);
      const perSec = (bars[0].x1 - bars[0].x0) / secs[0];
      bars.forEach((b, i) => {
        assert.ok(Math.abs((b.x1 - b.x0) / secs[i] - perSec) < 1e-9);
        if (i === 0) return;
        const between = b.x0 - bars[i - 1].x1;
        if (joins[i - 1].kind === 'gap') assert.ok(between >= 1, `${between}`);
        else assert.ok(between < 0 && Math.abs(between + b.inPx) < 1e-9 && b.inPx === bars[i - 1].outPx);
      });
    }
  }
  assert.deepEqual(stripBars([], [], 600), []);
  // Nothing measured yet: every song the same.
  const blank = stripBars([undefined, undefined], [{ kind: 'gap', sec: 0 }], 600);
  assert.ok(Math.abs((blank[0].x1 - blank[0].x0) - (blank[1].x1 - blank[1].x0)) < 1e-9);
});

// ── the samples ───────────────────────────────────────────────────────
type Part = { L: Float32Array; R: Float32Array };
/** What the disc gets of each part, back as floats. */
function floats(...parts: Part[]): Part {
  const all = parts.flatMap((p) => [...pcmPieces(p.L, p.R, 'tpdf')]).map((p) => new Int16Array(p));
  const n = all.reduce((a, p) => a + p.length / 2, 0);
  const L = new Float32Array(n), R = new Float32Array(n);
  let i = 0;
  for (const p of all) for (let k = 0; k < p.length; k += 2, i++) { L[i] = p[k] / 32767; R[i] = p[k + 1] / 32767; }
  return { L, R };
}
const rms = (x: Float32Array, a: number, z: number) => {
  let e = 0;
  for (let i = a; i < z; i++) e += x[i] * x[i];
  return 10 * Math.log10(e / (z - a) + 1e-20);
};
const noise = (sec: number, rmsDb: number, seed: number) => ({ L: pinkNoise(sec, RATE, rmsDb, seed), R: pinkNoise(sec, RATE, rmsDb, seed + 100) });

test('a float master is read back sample for sample, and nothing else passes for one', () => {
  const { L, R } = noise(0.1, -20, 1);
  const back = readFloatWav(encodeWavFloat(L, R, RATE));
  assert.deepEqual(back.L, L);
  assert.deepEqual(back.R, R);
  assert.throws(() => readFloatWav(new ArrayBuffer(44 + FRAME * 4)));
  assert.throws(() => readFloatWav(new ArrayBuffer(10)));
});

test('a song that shares nothing comes out as the exporter would write it', () => {
  for (const dither of ['tpdf', 'shaped'] as const) {
    const { L, R } = noise(1, -18, 3);
    const want = quantizeStereo(L, R, 16, dither);
    const out = new SongChain().add(L.slice(), R.slice(), 0, -1);
    const [pcm, ...rest] = pcmPieces(out.L, out.R, dither);
    assert.equal(rest.length, 0);
    const got = new Int16Array(pcm);
    for (let i = 0; i < L.length; i++) assert.ok(got[2 * i] === want.qL[i] && got[2 * i + 1] === want.qR[i], `sample ${i}`);
    assert.equal(out.pulledDb, 0);
  }
});

test('a long song is written four megabytes at a time, with nothing lost between them', () => {
  const n = (1 << 20) * 2 + 5000;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = 0.5 * Math.sin(i / 30); R[i] = -L[i]; }
  const sizes = [...pcmPieces(L, R, 'shaped')].map((p) => p.byteLength);
  assert.deepEqual(sizes, [4 << 20, 4 << 20, 5000 * 4]);
  const back = floats({ L, R });
  assert.equal(back.L.length, n);
  for (const i of [0, (1 << 20) - 1, 1 << 20, (1 << 20) + 1, n - 1]) assert.ok(Math.abs(back.L[i] - L[i]) < 5e-5 && Math.abs(back.R[i] - R[i]) < 5e-5);
});

test('two songs cross at an even level, and play as mastered on both sides of it', () => {
  const a = noise(6, -24, 5), b = noise(6, -24, 9);
  const shared = 2 * RATE;
  const chain = new SongChain();
  const one = chain.add(a.L.slice(), a.R.slice(), shared, -1);
  assert.equal(one.L.length, 4 * RATE);
  assert.equal(chain.held, shared);
  const two = chain.add(b.L.slice(), b.R.slice(), 0, -1);
  assert.equal(two.L.length, 6 * RATE);
  assert.equal(two.pulledDb, 0, 'nothing near the ceiling, nothing pulled down');
  const out = floats(one, two);
  assert.equal(out.L.length, 10 * RATE);
  // Before and after: the songs themselves, give or take the dither.
  for (const [k, from] of [[0, a.L], [3.9 * RATE, a.L]] as const) assert.ok(Math.abs(out.L[k] - from[k]) < 5e-5);
  for (let i = 4 * RATE; i < 6 * RATE; i += 997) assert.ok(Math.abs(out.L[i + shared * 2] - b.L[i]) < 5e-5);
  // Through the middle the level holds (equal power).
  const level = rms(a.L, 0, a.L.length);
  for (let t = 0; t < 8; t++) {
    const at = 4 * RATE + (t * shared) / 8;
    const d = rms(out.L, at, at + shared / 8) - level;
    assert.ok(Math.abs(d) < 1.6, `${(t / 4).toFixed(2)} s in: ${d.toFixed(2)} dB`);
  }
});

/** Noise driven into a hard ceiling: peaks all along it, as a loud master has. */
function hot(sec: number, ceilingDb: number, seed: number) {
  const { L, R } = noise(sec, -9, seed);
  // Smooth enough not to overshoot between samples.
  const soft = (x: Float32Array) => {
    const y = new Float32Array(x.length);
    let s = 0;
    for (let i = 0; i < x.length; i++) { s += 0.25 * (x[i] - s); y[i] = Math.tanh(3 * s); }
    return y;
  };
  const l = soft(L), r = soft(R);
  const g = dbToLin(ceilingDb - Math.max(measureTruePeakDb(l, r)));
  for (let i = 0; i < l.length; i++) { l[i] *= g; r[i] *= g; }
  return { L: l, R: r };
}

test('where two loud songs meet, the ceiling holds; nothing outside the overlap moves', () => {
  for (const [secs, seed] of [[0.5, 1], [3, 2], [12, 3]] as const) {
    const a = hot(secs + 0.5, -1, seed), b = hot(secs + 0.5, -1, seed + 50);
    const shared = Math.round(secs * RATE);
    // The same end twice is the worst there is: every peak meets its double.
    const again = { L: new Float32Array(b.L.length), R: new Float32Array(b.L.length) };
    again.L.set(a.L.subarray(a.L.length - shared));
    again.R.set(a.R.subarray(a.R.length - shared));
    for (const [x, y] of [[a, b], [a, again]]) {
      const yL = y.L, yR = y.R;
      const chain = new SongChain();
      const one = chain.add(x.L.slice(), x.R.slice(), shared, -1);
      const two = chain.add(yL.slice(), yR.slice(), 0, -1);
      const out = floats(one, two);
      const peak = measureTruePeakDb(out.L, out.R);
      assert.ok(peak <= -1 + 0.02, `${secs} s: ${peak.toFixed(3)} dBTP`);
      assert.ok(two.pulledDb > 0.3 && two.pulledDb <= 3.02, `pulled down ${two.pulledDb.toFixed(2)} dB`);
      const start = x.L.length - shared;
      for (let i = start - 2000; i < start; i++) assert.ok(Math.abs(out.L[i] - x.L[i]) < 5e-5, `before, ${start - i} samples out`);
      for (let i = shared; i < shared + 2000; i++) assert.ok(Math.abs(out.L[start + i] - yL[i]) < 5e-5, `after, ${i - shared} samples in`);
    }
  }
});

test('the overlap gives way slowly: no pumping, no step', () => {
  // Two steady tones at the ceiling: the gain can be read off their sum.
  const secs = 4, shared = secs * RATE, n = 8 * RATE;
  const g = dbToLin(-1);
  const x = new Float32Array(n).fill(g), y = new Float32Array(n).fill(g);
  const chain = new SongChain();
  const one = chain.add(x.slice(), x.slice(), shared, -1);
  const two = chain.add(y.slice(), y.slice(), 0, -1);
  const out = floats(one, two).L;
  assert.ok(Math.abs(two.pulledDb - 3.01) < 0.02, `${two.pulledDb}`);
  let step = 0;
  for (let i = 1; i < out.length; i++) step = Math.max(step, Math.abs(out[i] - out[i - 1]));
  assert.ok(step < 2e-4, `a step of ${step}`);
  for (let i = 0; i < out.length; i += 441) assert.ok(out[i] <= g + 6e-5);
});

test('three songs in a row: each overlap once, and only the last end is held back', () => {
  const s = [noise(5, -24, 1), noise(6, -24, 2), noise(5, -24, 3)];
  const chain = new SongChain();
  const a = chain.add(s[0].L.slice(), s[0].R.slice(), RATE, -1);
  const b = chain.add(s[1].L.slice(), s[1].R.slice(), 2 * RATE, -1);
  assert.equal(chain.held, 2 * RATE);
  const c = chain.add(s[2].L.slice(), s[2].R.slice(), 0, -1);
  assert.equal(chain.held, 0);
  assert.equal(a.L.length + b.L.length + c.L.length, (5 + 6 + 5 - 1 - 2) * RATE);
  // The middle song alone, between its two crossfades.
  const out = floats(a, b, c).L;
  for (let i = 1.2 * RATE; i < 3.8 * RATE; i += 613) {
    const k = Math.floor(i);
    assert.ok(Math.abs(out[4 * RATE + k] - s[1].L[k]) < 5e-5);
  }
  assert.throws(() => { new SongChain().add(new Float32Array(100), new Float32Array(100), 101, -1); });
});

test('a crossfade doesn’t change how loud the record is', () => {
  const a = noise(10, -20, 21), b = noise(10, -20, 22);
  const chain = new SongChain();
  const out = floats(chain.add(a.L.slice(), a.R.slice(), 4 * RATE, -1), chain.add(b.L.slice(), b.R.slice(), 0, -1));
  const alone = measureIntegratedLufs(a.L, a.R, RATE);
  assert.ok(Math.abs(measureIntegratedLufs(out.L, out.R, RATE) - alone) < 0.5);
});

// ── the store ─────────────────────────────────────────────────────────
interface Song { lufs: number; sec: number; bpm?: number; seed?: number; short?: boolean }
let songs: Song[] = [];
let b: Booted;
const st = () => b.useStore.getState();

before(async () => {
  // Settings a later version, or a hand, could have left behind.
  b = await boot({ blob: JSON.stringify({ version: 2, state: { albumLevels: 'record', albumJoin: 'fade', albumFadeSec: 6.04, albumGapSec: 1.5 } }) });
  // A file's first byte says which of `songs` it is; the audio is as short as it can be.
  b.engine.decodeOnly = async (bytes: ArrayBuffer) => {
    await sleep(1);
    const k = new Uint8Array(bytes)[0];
    return { l: Float32Array.of(k), r: Float32Array.of(k), durationSec: songs[k].sec, clippedRuns: 0 };
  };
  b.engine.analyzeBuffers = async (l: Float32Array) => {
    await sleep(1);
    return { lufs: songs[l[0]].lufs, truePeakDb: -1, balanceOffsetDb: 0, diagnostics: { ...CLEAN_DIAG }, checks: { ...CLEAN_CHECKS } };
  };
  b.engine.songOf = async (l: Float32Array) => {
    const flat = (v: number) => new Array<number>(80).fill(v);
    return { bpm: songs[l[0]].bpm ?? 0, sections: [], measures: { stepSec: 0.5, mid: flat(1), side: flat(0), bands: [flat(0.5), flat(0.3), flat(0.2), flat(0.02), flat(0.005)] } };
  };
  // A master of its own for every song: the real files, from the real writers.
  b.engine.renderBuffers = async (l: Float32Array, _r: Float32Array, params: any, lufs: number, durationSec: number, encode: any) => {
    await sleep(1);
    b.renders.push({ params, encode, lufs });
    const song = songs[l[0]];
    const { L, R } = masterOf(l[0], params, durationSec);
    const { qL, qR } = quantizeStereo(L, R, 16, encode.dither);
    return {
      data: encode.bitDepth === 32 ? encodeWavFloat(L, R, RATE) : encodeWavFromInt(qL, qR, RATE, 16),
      ext: 'wav', mime: 'audio/wav',
      stats: {
        integratedLufs: params.targetLufs - (song.short ? 1.4 : 0), targetReached: !song.short,
        truePeakDb: params.ceilingDb, samplePeakDb: params.ceilingDb, appliedGainDb: 0, limiterMaxGrDb: 0,
        durationSec, sampleRate: encode.sampleRate, bitDepth: encode.bitDepth, format: 'wav', bytes: 0,
      },
    };
  };
});

const masters = new Map<string, Part>();
function masterOf(k: number, p: { trimStartSec: number; trimEndSec: number }, durationSec: number): Part {
  const sec = (p.trimEndSec || durationSec) - p.trimStartSec;
  const key = `${k}:${sec}`;
  if (!masters.has(key)) masters.set(key, noise(sec, -20, 40 + k));
  return masters.get(key)!;
}

async function settled(pred: () => boolean, ms = 4000): Promise<void> {
  const until = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > until) throw new Error('timed out waiting');
    await sleep(3);
  }
}

/** These songs in the queue, `01.wav` first, on a console with nothing on it. */
async function album(list: Song[], { scan = true, ...state }: { scan?: boolean; [k: string]: unknown } = {}): Promise<void> {
  b.useStore.setState({ batchRunning: false, albumAssembling: null, trackPath: null, source: null, toasts: [] });
  st().clearBatch();
  st().applyPreset('flat');
  songs = list;
  masters.clear();
  b.renders.length = 0;
  b.files.clear();
  const names = list.map((_, i) => `${String(i + 1).padStart(2, '0')}.wav`);
  names.forEach((n, i) => b.files.set(`C:\\q\\${n}`, Uint8Array.of(i).buffer));
  b.bridge.pickFiles = async () => names.map((name) => ({ name, path: `C:\\q\\${name}` }));
  b.useStore.setState({
    targetLufs: -14, ceilingDb: -1, albumLevels: 'target', albumJoin: 'gap', albumGapSec: 2, albumFadeSec: 4,
    batchDir: 'C:\\out', exportDither: 'tpdf', albumUpc: '', ...state,
  });
  await st().addBatchFiles();
  if (scan) await settled(() => st().batchItems.every((it: any) => it.scanned));
}

/** A disk in memory for the image and its two text files. */
function disc() {
  const parts: ArrayBuffer[] = [];
  const text: Record<string, string> = {};
  const seen = { discarded: 0, committed: 0 };
  let header = new Uint8Array(44);
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string, data: ArrayBuffer) => {
      if (name.endsWith('.partial')) header = new Uint8Array(data.slice(0));
      else text[name] = name.endsWith('.cue') ? Buffer.from(data).toString('latin1') : Buffer.from(data).toString('utf8');
      return `${dir}\\${name}`;
    },
    appendFile: async (_p: string, data: ArrayBuffer) => { parts.push(data.slice(0)); },
    patchFile: async (_p: string, off: number, data: ArrayBuffer) => { header.set(new Uint8Array(data), off); },
    commitFile: async (p: string) => { seen.committed++; return p.replace(/\.partial$/, ''); },
    discardFile: async () => { seen.discarded++; },
  });
  return {
    parts, text, seen,
    size: () => parts.reduce((a, p) => a + p.byteLength, 0) / 4,
    head: () => new DataView(header.buffer),
    audio: () => {
      const all = new Int16Array(parts.reduce((a, p) => a + p.byteLength, 0) / 2);
      let at = 0;
      for (const p of parts) { all.set(new Int16Array(p), at); at += p.byteLength / 2; }
      const L = new Float32Array(all.length / 2), R = new Float32Array(all.length / 2);
      for (let i = 0; i < L.length; i++) { L[i] = all[2 * i] / 32767; R[i] = all[2 * i + 1] / 32767; }
      return { L, R };
    },
    /** The frames the CUE sheet starts its tracks on. */
    index: () => [...Object.entries(text).find(([n]) => n.endsWith('.cue'))![1].matchAll(/INDEX 01 (\d+):(\d+):(\d+)/g)]
      .map((m) => (Number(m[1]) * 60 + Number(m[2])) * 75 + Number(m[3])),
    manifest: () => Object.entries(text).find(([n]) => n.endsWith('manifest.txt'))![1],
  };
}
const targets = () => b.renders.map((r) => r.params.targetLufs);
const ids = () => st().batchItems.map((it: any) => it.id);
const names = () => st().batchItems.map((it: any) => it.name.slice(0, 2)).join(' ');

test('the album’s settings are kept between sessions, and cleaned on the way in', () => {
  assert.equal(st().albumLevels, 'record');
  assert.equal(st().albumJoin, 'fade');
  assert.equal(st().albumFadeSec, 6);
  assert.equal(st().albumGapSec, 1.5);
  st().setAlbumFade(3.26);
  st().setAlbumLevels('target');
  b.flush();
  const kept = JSON.parse(b.mem.get('jmaster-settings')!).state;
  assert.deepEqual([kept.albumLevels, kept.albumJoin, kept.albumFadeSec], ['target', 'fade', 3.3]);
  // The queue, an order on offer and the last image are of the moment.
  for (const k of ['albumOrder', 'albumOrderWas', 'albumResult', 'batchItems']) assert.ok(!(k in kept), k);
});

test('each to the target: nothing about the render changes until a hand moves a song', async () => {
  await album([{ lufs: -9, sec: 8 }, { lufs: -13, sec: 8 }, { lufs: -20, sec: 8 }]);
  await st().startBatch();
  assert.deepEqual(targets(), [-14, -14, -14]);
  b.renders.length = 0;
  st().setItemTrim(ids()[1], -1.4);
  assert.equal(st().batchItems[1].trimDb, -1.5, 'half a dB at a time');
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.lands), [-14, -15.5, -14]);
  await st().startBatch();
  assert.deepEqual(targets(), [-14, -15.5, -14]);
  // Back at zero there is no trim at all.
  st().setItemTrim(ids()[1], 0);
  assert.equal(st().batchItems[1].trimDb, undefined);
});

test('a preset’s own target counts when each goes to its target, not when the record keeps its levels', async () => {
  await album([{ lufs: -9, sec: 8 }, { lufs: -12, sec: 8 }]);
  st().setBatchItemPreset(ids()[1], 'house');
  const house = PRESETS.find((p) => p.id === 'house')!;
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.lands), [-14, house.targetLufs]);
  st().setAlbumLevels('record');
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.lands), [-14, -17]);
  await st().startBatch();
  assert.deepEqual(targets(), [-14, -17]);
  assert.equal(b.renders[1].params.ceilingDb, house.ceilingDb, 'the rest of the preset is still its own');
});

test('the batch keeps the record’s levels, measuring first whatever the scan hasn’t', async () => {
  await album([{ lufs: -12, sec: 8 }, { lufs: -15.5, sec: 8 }, { lufs: -9.5, sec: 8 }, { lufs: -30, sec: 8 }], { scan: false, albumLevels: 'record' });
  assert.ok(b.mod.albumView(st()).waiting > 0);
  assert.equal(b.mod.albumView(st()).rows[0].lands, null, 'the loudest may still be to come');
  await st().startBatch();
  assert.deepEqual(targets(), [-16.5, -20, -14, -20]);
  assert.ok(st().batchItems.every((it: any) => it.status === 'done' && it.scanned));
});

test('a song that joins the queue while the batch runs moves nobody’s level', async () => {
  await album([{ lufs: -12, sec: 8 }, { lufs: -14, sec: 8 }, { lufs: -5, sec: 8 }].slice(0, 2), { albumLevels: 'record' });
  songs = [{ lufs: -12, sec: 8 }, { lufs: -14, sec: 8 }, { lufs: -5, sec: 8 }];
  const run = st().startBatch();
  b.files.set('C:\\q\\late.wav', Uint8Array.of(2).buffer);
  b.bridge.pickFiles = async () => [{ name: 'late.wav', path: 'C:\\q\\late.wav' }];
  await st().addBatchFiles();
  await run;
  assert.deepEqual(targets(), [-14, -16]);
  // Once it has been measured, the album is planned around it.
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.lands), [-20, -20, -14]);
});

test('a file nobody can read costs the batch that song, not the levels', async () => {
  await album([{ lufs: -12, sec: 8 }, { lufs: -9, sec: 8 }, { lufs: -10, sec: 8 }], { scan: false, albumLevels: 'record' });
  b.files.delete('C:\\q\\02.wav');
  await st().startBatch();
  assert.deepEqual(st().batchItems.map((it: any) => it.status), ['done', 'failed', 'done']);
  assert.deepEqual(targets(), [-16, -14]);
});

test('the loaded track goes by what is on the console once somebody has worked on it', async () => {
  await album([{ lufs: -9, sec: 8 }, { lufs: -12, sec: 8 }], { albumLevels: 'record' });
  // Its repair, or its file as loaded, reads louder than the scan did.
  b.next.source = { lufs: -8, durationSec: 8 };
  await st().loadFile(new ArrayBuffer(8), '02.wav', 'C:\\q\\02.wav');
  await sleep(0);
  const rows = () => b.mod.albumView(st()).rows.map((r: any) => [r.lufs, r.lands]);
  assert.deepEqual(rows(), [[-9, -14], [-12, -17]], 'until then by its scan, like the others');
  st().setBalance(0.5);
  assert.deepEqual(rows(), [[-9, -15], [-8, -14]]);
});

test('gaps alone: the image is written as it always was, 16-bit straight from the render', async () => {
  await album([{ lufs: -9, sec: 5 }, { lufs: -9, sec: 6 }]);
  const d = disc();
  await st().assembleAlbum();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.deepEqual(b.renders.map((r) => r.encode.bitDepth), [16, 16]);
  // Sample for sample what the exporter wrote, then the gap.
  const got = new Int16Array(d.parts[0]);
  const { L, R } = masterOf(0, { trimStartSec: 0, trimEndSec: 0 }, 5);
  const want = quantizeStereo(L, R, 16, 'tpdf');
  for (let i = 0; i < L.length; i++) assert.ok(got[2 * i] === want.qL[i] && got[2 * i + 1] === want.qR[i], `sample ${i}`);
  assert.equal(d.parts[1].byteLength, 150 * FRAME * 4);
  assert.deepEqual(d.index(), [0, 5 * 75 + 150]);
  assert.match(d.manifest(), /01 {2}00:00:00 {2}01\r\n {14}gap 2\.0 s\r\n02 {2}00:07:00 {2}02\r\n$/);
  assert.ok(!/Levels:/.test(d.manifest()));
});

test('crossfades on the disc: the overlap, the indexes, the length and the manifest', async () => {
  await album([{ lufs: -9, sec: 9.01 }, { lufs: -9, sec: 10.02 }, { lufs: -9, sec: 9 }, { lufs: -9, sec: 5 }], { albumJoin: 'fade', albumFadeSec: 3 });
  st().setItemJoin(ids()[1], { kind: 'fade', sec: 2 });
  st().setItemJoin(ids()[2], { kind: 'gap', sec: 1 });
  const d = disc();
  await st().assembleAlbum();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.deepEqual(b.renders.map((r) => r.encode.bitDepth), [32, 32, 32, 16], 'only songs that overlap are mixed');
  assert.ok(b.renders.every((r) => r.encode.sampleRate === RATE && r.encode.format === 'wav'));
  const len = [9.01, 10.02, 9, 5].map((s) => Math.round(s * RATE));
  // Three songs run together, then a second of nothing on a whole frame.
  const run = len[0] + len[1] + len[2] - 5 * RATE;
  const runPadded = Math.ceil(run / FRAME) * FRAME;
  assert.equal(d.size(), runPadded + RATE + Math.ceil(len[3] / FRAME) * FRAME);
  assert.equal(d.head().getUint32(40, true), d.size() * 4);
  assert.equal(d.head().getUint32(4, true), 36 + d.size() * 4);
  const start2 = len[0] - 3 * RATE, start3 = start2 + len[1] - 2 * RATE;
  assert.deepEqual(d.index(), [0, Math.round((start2 + 1.5 * RATE) / FRAME), Math.round((start3 + RATE) / FRAME), (runPadded + RATE) / FRAME]);
  // The songs themselves either side of an overlap, both of them in it.
  const out = d.audio();
  const m = [0, 1, 2, 3].map((k) => masterOf(k, { trimStartSec: 0, trimEndSec: 0 }, [9.01, 10.02, 9, 5][k]));
  for (let i = 0; i < start2; i += 577) assert.ok(Math.abs(out.L[i] - m[0].L[i]) < 5e-5);
  for (let i = 3 * RATE; i < len[1] - 2 * RATE; i += 577) assert.ok(Math.abs(out.R[start2 + i] - m[1].R[i]) < 5e-5);
  const mid = Math.round(1.5 * RATE), a = ((mid + 0.5) / (3 * RATE)) * (Math.PI / 2);
  assert.ok(Math.abs(out.L[start2 + mid] - (m[0].L[start2 + mid] * Math.cos(a) + m[1].L[mid] * Math.sin(a))) < 5e-5);
  for (let i = 0; i < len[3]; i += 577) assert.ok(Math.abs(out.L[runPadded + RATE + i] - m[3].L[i]) < 5e-5);
  assert.ok(Math.abs(b.mod.albumRuntimeSec(st()) - d.size() / RATE) < 0.03, 'the sheet’s running time is the disc’s');
  assert.match(d.manifest(), /crossfade 3\.0 s, the next track starts halfway through it\r\n02 .*\r\n +crossfade 2\.0 s.*\r\n03 .*\r\n +gap 1\.0 s\r\n04 /);
  assert.equal(d.seen.committed, 1);
});

test('one 4 MB piece at a time, however long the song', async () => {
  await album([{ lufs: -9, sec: 40 }, { lufs: -9, sec: 30 }], { albumJoin: 'fade' });
  const d = disc();
  await st().assembleAlbum();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.ok(Math.max(...d.parts.map((p) => p.byteLength)) <= 4 << 20);
  assert.equal(d.size(), Math.ceil((66 * RATE) / FRAME) * FRAME);
});

test('songs too short for the crossfade meet without a gap, and the disc is still a disc', async () => {
  await album([{ lufs: -9, sec: 9 }, { lufs: -9, sec: 4.1 }, { lufs: -9, sec: 9 }], { albumJoin: 'fade', albumFadeSec: 6 });
  assert.deepEqual(b.mod.albumView(st()).joins.map((j: any) => [j.kind, j.sec, j.short]), [['gap', 0, 'none'], ['gap', 0, 'none']]);
  const d = disc();
  await st().assembleAlbum();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.deepEqual(b.renders.map((r) => r.encode.bitDepth), [16, 16, 16]);
  assert.deepEqual(d.index(), [0, 675, 675 + Math.ceil(4.1 * 75)]);
  assert.match(d.manifest(), /no gap/);
});

test('a CD image asked for before the scan: every song is measured, then the first one renders', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }], { scan: false, albumLevels: 'record', albumJoin: 'fade' });
  const d = disc();
  const phases = new Set<string>();
  const off = b.useStore.subscribe((s: any) => { if (s.albumAssembling) phases.add(s.albumAssembling.phase); });
  await st().assembleAlbum();
  off();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.deepEqual(targets(), [-17, -14]);
  for (const want of [/^Measuring song 1 of 2$/, /^Track 1 of 2: mastering$/, /^Track 2 of 2: joining$/]) assert.ok([...phases].some((p) => want.test(p)), [...phases].join(', '));
  assert.match(d.manifest(), /Levels: the album’s own, the loudest song at −14\.0 LUFS, the others up to 6 dB under it/);
  assert.ok(st().batchItems.every((it: any) => it.phase === ''), 'nothing left saying it is being listened to');
});

test('a song that can’t be read stops the album before anything is written', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }], { albumJoin: 'fade' });
  // It was there for the scan; the measure it needs now finds it gone.
  b.useStore.setState((s: any) => ({ batchItems: s.batchItems.map((it: any, i: number) => (i === 1 ? { ...it, lufs: undefined, durationSec: undefined, scanned: true, error: 'Can’t read this file' } : it)) }));
  b.files.delete('C:\\q\\02.wav');
  const d = disc();
  let wrote = 0;
  const write = b.bridge.writeFileNew;
  b.bridge.writeFileNew = async (...a: unknown[]) => { wrote++; return write(...a); };
  await st().assembleAlbum();
  assert.equal(wrote + d.parts.length + b.renders.length, 0);
  assert.equal(st().albumAssembling, null);
  assert.ok(b.toasts().some((t) => /The CD image failed\. Track 2: the file or folder was not found\./.test(t)), b.toasts().join(' | '));
});

test('an image that is saved counts, also when a sheet beside it can’t be written', async () => {
  for (const [refused, cue, said] of [
    ['.cue', null, /made, but its list of tracks \(the CUE sheet\) couldn’t be written\. There is no space/],
    ['manifest.txt', /\.cue$/, /made, but its manifest couldn’t be written\. There is no space/],
  ] as const) {
    await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }], { albumJoin: 'fade' });
    const d = disc();
    const write = b.bridge.writeFileNew;
    b.bridge.writeFileNew = async (dir: string, name: string, data: ArrayBuffer) => {
      if (name.endsWith(refused)) throw new Error('ENOSPC: no space left on device');
      return write(dir, name, data);
    };
    await st().assembleAlbum();
    const made = st().albumResult;
    assert.ok(made, b.toasts().join(' | '));
    if (cue) assert.match(made.cuePath, cue); else assert.equal(made.cuePath, null);
    assert.equal(d.seen.discarded, 0);
    assert.ok(b.toasts().some((t) => said.test(t)), b.toasts().join(' | '));
    assert.ok(!b.toasts().some((t) => /The CD image failed/.test(t)));
  }
});

test('a run that fails halfway leaves no image behind', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }], { albumJoin: 'fade' });
  const d = disc();
  const append = b.bridge.appendFile;
  let n = 0;
  b.bridge.appendFile = async (...a: unknown[]) => { if (++n === 2) throw new Error('ENOSPC: no space left on device'); return append(...a); };
  await st().assembleAlbum();
  assert.equal(d.seen.discarded, 1);
  assert.equal(d.seen.committed, 0);
  assert.equal(st().albumResult, null);
  assert.ok(b.toasts().some((t) => /The CD image failed\. There is no space left on the drive\./.test(t)), b.toasts().join(' | '));
  // And the next one is not held to the last one's levels.
  st().setItemTrim(ids()[0], -3);
  assert.equal(b.mod.albumView(st()).rows[0].lands, -17);
});

test('the result says what each song really landed on', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9, short: true }], { albumJoin: 'fade' });
  disc();
  await st().assembleAlbum();
  const { landed } = st().albumResult;
  const [one, two] = ids();
  assert.deepEqual([landed[one].lufs, landed[one].reached], [-14, true]);
  assert.deepEqual([landed[two].lufs, landed[two].reached], [-15.4, false]);
  assert.equal(landed[two].pulledDb, 0);
});

test('after a change to the levels, the joins, a trim or the order the image can be made again', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }]);
  const done = { imagePath: 'C:\\out\\a.wav', cuePath: 'C:\\out\\a.cue', totalMin: 3 };
  const [one] = ids();
  const changes: [string, () => void][] = [
    ['levels', () => st().setAlbumLevels('record')], ['joins', () => st().setAlbumJoin('fade')], ['fade', () => st().setAlbumFade(5)],
    ['trim', () => st().setItemTrim(one, 1)], ['join', () => st().setItemJoin(one, { kind: 'gap', sec: 1 })],
    ['all alike', () => st().clearItemJoins()], ['order', () => st().moveBatchItem(one, 1)],
  ];
  for (const [what, change] of changes) {
    b.useStore.setState({ albumResult: done });
    change();
    assert.equal(st().albumResult, null, what);
  }
});

test('nothing on the sheet moves while the image is being made', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }, { lufs: -10, sec: 9 }]);
  st().suggestAlbumOrder();
  st().applyAlbumOrder();
  const was = JSON.stringify([st().batchItems, st().albumLevels, st().albumJoin, st().albumFadeSec, st().albumOrderWas]);
  b.useStore.setState({ albumAssembling: { phase: 'Starting', pct: 0 } });
  const [one] = ids();
  st().setAlbumLevels('record');
  st().setAlbumJoin('fade');
  st().setAlbumFade(9);
  st().setItemTrim(one, -3);
  st().setItemJoin(one, { kind: 'fade', sec: 5 });
  st().moveBatchItem(one, 1);
  st().suggestAlbumOrder();
  st().undoAlbumOrder();
  assert.equal(JSON.stringify([st().batchItems, st().albumLevels, st().albumJoin, st().albumFadeSec, st().albumOrderWas]), was);
  assert.equal(st().albumOrder, null);
  b.useStore.setState({ albumAssembling: null });
});

test('a song moves as far as it is dragged, and no further than the ends', async () => {
  await album([1, 2, 3, 4].map(() => ({ lufs: -10, sec: 9 })));
  st().moveBatchItem(ids()[0], 2);
  assert.equal(names(), '02 03 01 04');
  st().moveBatchItem(ids()[3], -99);
  assert.equal(names(), '04 02 03 01');
  st().moveBatchItem(ids()[0], -1);
  assert.equal(names(), '04 02 03 01');
  // The join goes with the song it leaves from.
  st().setItemJoin(ids()[0], { kind: 'fade', sec: 5 });
  st().moveBatchItem(ids()[0], 1);
  assert.deepEqual(b.mod.albumView(st()).joins.map((j: any) => j.own), [false, true, false]);
});

// ── the running order, in the store ───────────────────────────────────
const SET_LIST: Song[] = [
  { lufs: -15, sec: 9, bpm: 72 }, { lufs: -9, sec: 9, bpm: 140 }, { lufs: -10, sec: 9, bpm: 124 }, { lufs: -12, sec: 9, bpm: 90 }, { lufs: -10.5, sec: 9, bpm: 116 },
];

test('an order is on offer until it is taken: nothing moves by itself, and one press takes it back', async () => {
  await album(SET_LIST);
  st().suggestAlbumOrder();
  const offer = st().albumOrder;
  assert.equal(names(), '01 02 03 04 05', 'nothing has moved');
  assert.equal(offer.length, 5);
  assert.deepEqual([...offer.map((o: any) => o.was)].sort(), [0, 1, 2, 3, 4]);
  for (const o of offer) assert.equal(ids()[o.was], o.id);
  assert.equal(offer[4].was, 0, 'the slow, quiet one closes');
  st().applyAlbumOrder();
  assert.deepEqual(ids(), offer.map((o: any) => o.id));
  assert.equal(st().albumOrder, null);
  st().undoAlbumOrder();
  assert.equal(names(), '01 02 03 04 05');
  assert.equal(st().albumOrderWas, null);
  // KEEP MINE.
  st().suggestAlbumOrder();
  st().dismissAlbumOrder();
  assert.equal(st().albumOrder, null);
  assert.equal(names(), '01 02 03 04 05');
});

test('an order is not on offer for a queue that has changed', async () => {
  await album(SET_LIST);
  st().suggestAlbumOrder();
  st().moveBatchItem(ids()[0], 1);
  assert.equal(st().albumOrder, null, 'moved by hand');
  st().suggestAlbumOrder();
  st().applyAlbumOrder();
  st().removeBatchItem(ids()[2]);
  assert.equal(st().albumOrderWas, null, 'a song has gone');
  assert.equal(st().batchItems.length, 4);
  // One that slipped through is dropped, not half applied.
  st().suggestAlbumOrder();
  b.useStore.setState({ batchItems: st().batchItems.slice(1) });
  const left = ids();
  st().applyAlbumOrder();
  assert.deepEqual(ids(), left);
  assert.equal(st().albumOrder, null);
  // Closing the sheet leaves things as they are.
  st().suggestAlbumOrder();
  st().openAlbum(false);
  assert.equal(st().albumOrder, null);
});

test('no order is suggested before every song has been measured', async () => {
  await album(SET_LIST, { scan: false });
  st().suggestAlbumOrder();
  assert.equal(st().albumOrder, null);
  assert.ok(b.toasts().some((t) => /Still measuring \d songs\. Ask again in a moment\./.test(t)), b.toasts().join(' | '));
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  st().suggestAlbumOrder();
  assert.equal(st().albumOrder.length, 5);
  st().dismissAlbumOrder();
});

// ── projects ──────────────────────────────────────────────────────────
async function openText(json: string): Promise<void> {
  await st().loadFile(new TextEncoder().encode(json).buffer, 'album.jmaster', null);
  await sleep(5);
}

test('a project brings the album back: levels, joins, trims and order', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }, { lufs: -11, sec: 9 }], { albumLevels: 'record', albumJoin: 'fade', albumFadeSec: 5.5 });
  st().setItemTrim(ids()[0], -1);
  st().setItemJoin(ids()[1], { kind: 'gap', sec: 0.5 });
  let saved = '';
  b.bridge.saveProjectFile = async (_name: string, json: string) => { saved = json; return 'C:\\q\\album.jmaster'; };
  await st().saveProject();
  await album([{ lufs: -12, sec: 9 }]);
  songs = [{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }, { lufs: -11, sec: 9 }];
  for (const [i, n] of ['01', '02', '03'].entries()) b.files.set(`C:\\q\\${n}.wav`, Uint8Array.of(i).buffer);
  await openText(saved);
  assert.deepEqual([st().albumLevels, st().albumJoin, st().albumFadeSec, st().albumGapSec], ['record', 'fade', 5.5, 2]);
  assert.equal(names(), '01 02 03');
  assert.deepEqual(st().batchItems.map((it: any) => it.trimDb), [-1, undefined, undefined]);
  assert.deepEqual(st().batchItems.map((it: any) => it.join), [undefined, { kind: 'gap', sec: 0.5 }, undefined]);
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.lands), [-18, -14, -16]);
  delete b.bridge.saveProjectFile;

  // From before any of this: each to the target, with gaps, whatever is set now.
  const old = JSON.parse(saved);
  old.album = { upc: '', gapSec: 1 };
  await openText(JSON.stringify(old));
  assert.deepEqual([st().albumLevels, st().albumJoin, st().albumGapSec], ['target', 'gap', 1]);

  // And one a hand has been in.
  old.album = { upc: 5, gapSec: 'x', levels: 'loud', join: { kind: 'fade' }, fadeSec: 1e9 };
  old.batch.items[0].trimDb = 40;
  old.batch.items[1].trimDb = 'much';
  old.batch.items[1].join = { kind: 'fade', sec: -3 };
  old.batch.items[2].join = ['fade', 3];
  await openText(JSON.stringify(old));
  assert.deepEqual([st().albumLevels, st().albumJoin, st().albumFadeSec], ['target', 'gap', 12]);
  assert.deepEqual(st().batchItems.map((it: any) => it.trimDb), [3, undefined, undefined]);
  assert.deepEqual(st().batchItems.map((it: any) => it.join), [undefined, { kind: 'fade', sec: 0.5 }, undefined]);
  await settled(() => st().batchItems.every((it: any) => it.scanned));
});

test('the sheet’s view is the same object until something it shows changes', async () => {
  await album([{ lufs: -12, sec: 9 }, { lufs: -9, sec: 9 }]);
  const view = b.mod.albumView(st());
  b.useStore.setState({ playheadSec: 5, meters: {} });
  assert.equal(b.mod.albumView(st()), view, 'a meter frame costs nothing');
  st().setItemTrim(ids()[0], 1);
  assert.notEqual(b.mod.albumView(st()), view);
  st().clearBatch();
  assert.deepEqual(b.mod.albumView(st()), { rows: [], joins: [], runtimeSec: 0, waiting: 0 });
});

// ── the sheet itself ──────────────────────────────────────────────────
/** What a reader sees of some markup: the text between its tags, without a style sheet's own. */
function wordsIn(html: string): string {
  let text = '';
  for (let at = 0; at < html.length;) {
    const tag = html.indexOf('<', at);
    if (tag < 0) return text + html.slice(at);
    text += html.slice(at, tag) + ' ';
    const close = html.startsWith('<style', tag) ? '</style>' : '>';
    const end = html.indexOf(close, tag);
    at = end < 0 ? html.length : end + close.length;
  }
  return text;
}

/** The sheet as the browser first draws it, with the store as it stands. */
async function drawn(which: 'AlbumDialog' | 'BatchDialog'): Promise<string> {
  const [{ renderToStaticMarkup }, { createElement }, { AlbumDialog }, { BatchDialog }] = await Promise.all([
    import('react-dom/server.edge'), import('react'), import('../src/components/AlbumDialog'), import('../src/components/BatchDialog'),
  ]);
  // Drawn without a browser, a component reads the store's first state: hand it this one.
  Object.assign(b.useStore.getInitialState(), st());
  const html = renderToStaticMarkup(createElement(which === 'AlbumDialog' ? AlbumDialog : BatchDialog));
  return wordsIn(html).replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
}

test('the sheet draws in every state it can be in', async () => {
  await album([]);
  st().openAlbum(true);
  assert.match(await drawn('AlbumDialog'), /There are no songs yet\. Drop some in this window/);

  await album([{ lufs: -9, sec: 200 }, { lufs: -13.2, sec: 4.3 }, { lufs: -11, sec: 240 }], { albumLevels: 'record', albumJoin: 'fade', albumFadeSec: 4 });
  st().setItemTrim(ids()[1], 1.5);
  st().setItemJoin(ids()[0], { kind: 'gap', sec: 0.5 });
  st().openAlbum(true);
  let page = await drawn('AlbumDialog');
  assert.match(page, /How loud −14\.0 LUFS .*The loudest song ends up this loud/);
  assert.match(page, / 01 −9\.0 −14\.0 0 dB/, 'the loudest on the target');
  assert.match(page, / 02 −13\.2 −16\.7 \+1\.5 dB/, 'the others under it, with the hand’s say');
  assert.match(page, /0\.5 s of silence/, 'a join of its own');
  assert.match(page, /Song 2 is too short to overlap/);
  assert.match(page, /1 set by hand/);
  assert.match(page, /Make the CD image/);

  // A run's outcome, one song short, one overlap that gave way.
  b.useStore.setState({ albumResult: { imagePath: 'C:\\out\\A - CD Image.wav', cuePath: 'C:\\out\\A.cue', totalMin: 7.4, landed: {
    [ids()[0]]: { lufs: -15.4, reached: false, pulledDb: 0 }, [ids()[1]]: { lufs: -16.7, reached: true, pulledDb: 0 }, [ids()[2]]: { lufs: -16, reached: true, pulledDb: 1.3 },
  } } });
  page = await drawn('AlbumDialog');
  assert.match(page, /Is now/);
  assert.match(page, / 01 −9\.0 −15\.4 /);
  assert.match(page, /1 song is quieter than asked/);
  assert.match(page, /Where songs overlap, they were turned down by up to 1\.3 dB/);
  assert.match(page, /A - CD Image\.wav, 7:24/);
  assert.match(page, / Done /);

  // While it is being made.
  b.useStore.setState({ albumResult: null, albumAssembling: { phase: 'Track 2 of 3: joining', pct: 0.5 } });
  page = await drawn('AlbumDialog');
  assert.match(page, /Track 2 of 3: joining 50%/);
  assert.match(page, /Making the CD image/);
  b.useStore.setState({ albumAssembling: null });

  // A song that can't be read, and a disc that is too long.
  b.useStore.setState((s: any) => ({ batchItems: s.batchItems.map((it: any, i: number) => (i === 1 ? { ...it, lufs: undefined, error: 'Can’t read this file' } : { ...it, durationSec: 3000 })) }));
  page = await drawn('AlbumDialog');
  assert.match(page, /Can’t read this file/);
  assert.match(page, /a CD holds 79:57\. Take a song out to make it fit/);
});

test('the sheet shows an order on offer in the list’s place, with a reason for every song', async () => {
  await album(SET_LIST);
  st().openAlbum(true);
  st().suggestAlbumOrder();
  let page = await drawn('AlbumDialog');
  assert.match(page, /A suggested order/);
  assert.match(page, / was \d /);
  assert.match(page, /Opens the album/);
  assert.match(page, /Closes the album/);
  assert.match(page, /Keep my order Use this order/);
  assert.ok(!/Make the CD image/.test(page), 'nothing is made while an order waits for an answer');
  st().applyAlbumOrder();
  page = await drawn('AlbumDialog');
  assert.match(page, /Put my order back/);
  // Suggested again, the order it made is the order it finds.
  st().openAlbum(true);
  b.useStore.setState({ albumOrderWas: null });
  st().suggestAlbumOrder();
  page = await drawn('AlbumDialog');
  assert.match(page, /Your order is the one J-Master would choose/);
  assert.match(page, /Back to the songs/);
  st().openAlbum(false);
});

test('the list of songs says how the levels are set', async () => {
  await album([{ lufs: -9, sec: 8 }, { lufs: -12, sec: 8 }]);
  b.useStore.setState({ batchOpen: true });
  let page = await drawn('BatchDialog');
  assert.match(page, /All equally loud Keep the differences/);
  assert.match(page, /How loud −14\.0 LUFS .*Every song ends up this loud\. /);
  // A style picked for one of them brings its own loudness: that is said.
  st().setBatchItemPreset(ids()[0], 'dnb');
  assert.match(await drawn('BatchDialog'), /except the one you picked a style for\. It is as loud as that style\./);
  st().setBatchItemPreset(ids()[1], 'classical');
  assert.match(await drawn('BatchDialog'), /except the 2 you picked a style for\./);
  for (const id of ids()) st().setBatchItemPreset(id, null);
  st().setAlbumLevels('record');
  page = await drawn('BatchDialog');
  assert.match(page, /How loud −14\.0 LUFS .*The loudest song ends up this loud/);
  b.useStore.setState({ batchOpen: false });
});
