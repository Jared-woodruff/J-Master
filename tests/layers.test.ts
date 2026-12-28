// What is laid over the song: the stems' faders, a take on top, the flicker
// taken away. The live mix, the solve's and the export's have to be one mix.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { defaultParams, type ChainParams } from '../src/audio/dsp/params';
import { heardByShimmer, mixdown, mixFor, packLayer, SHIMMER, TAKE, type Layer } from '../src/audio/layers';
import { FS, flicker, pinkNoise, rng, sine, whiteNoise } from './lib/signals';

const same = (a: ArrayLike<number>, b: ArrayLike<number>, what: string, from = 0, to = a.length) => {
  assert.equal(a.length, b.length, `${what}: the same length`);
  for (let i = from; i < to; i++) if (a[i] !== b[i]) assert.fail(`${what}: sample ${i} is ${a[i]}, wanted ${b[i]}`);
};
const of = (...layers: Layer[]) => new Map(layers.map((x) => [x.id, x]));
const sum = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
/** The largest difference, in dB under full scale. */
const apartDb = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return 20 * Math.log10(Math.max(d, 1e-12));
};

// ── the arithmetic ────────────────────────────────────────────────────
test('nothing to mix is no mix: the source goes in as it is', () => {
  assert.equal(mixFor(defaultParams()), null);
  assert.equal(mixFor({ deshimmer: 0, mix: { base: 1, gains: { bass: 0 } } }), null, 'every fader at 0 dB');
  assert.deepEqual(mixFor({ deshimmer: 0.5, mix: null }), { base: 1, gains: { [SHIMMER]: -0.5 } });
  assert.deepEqual(mixFor({ deshimmer: 0, mix: { base: 0.5, gains: { bass: 0.5, drums: 0 } } }), { base: 0.5, gains: { bass: 0.5 } });
});

test('Remove shimmer listens to the song with its stems as they are set, never to what was recorded on top', () => {
  assert.equal(heardByShimmer(defaultParams()), null);
  assert.equal(heardByShimmer({ mix: { base: 1, gains: { [`${TAKE}1`]: 0.8 } } }), null);
  assert.deepEqual(heardByShimmer({ mix: { base: 1, gains: { bass: -1, [`${TAKE}1`]: 0.8 } } }), { base: 1, gains: { bass: -1 } });
});

test('a stem taken out leaves the rest of the song, to within its 16 bits', () => {
  const bass = sine(80, 1, FS, -9), drums = pinkNoise(1, FS, -24, 3), rest = pinkNoise(1, FS, -30, 4);
  const song = sum(bass, drums, rest);
  const lay = of(packLayer('bass', bass, bass), packLayer('drums', drums, drums));
  // The bass off, the drums 6 dB up, the rest as it was: w = gain - gain of the rest.
  const m = mixdown(song, song, lay, { base: 1, gains: { bass: -1, drums: 1 } });
  assert.ok(apartDb(m.l, sum(drums, drums, rest)) < -90);
  // Everything down by the same is the song down by that much, whatever the stems hold.
  const half = mixdown(song, song, lay, { base: 0.5, gains: {} });
  same(half.l, song.map((v) => 0.5 * v), 'half');
});

test('one sound on both sides is kept once, and a silent layer costs nothing', () => {
  const x = sine(500, 0.1), y = sine(700, 0.1);
  const one = packLayer('a', x, x.slice()), two = packLayer('b', x, y), none = packLayer('c', new Float32Array(9), new Float32Array(9));
  assert.equal(one.l, one.r);
  assert.notEqual(two.l, two.r);
  assert.equal(none.scale, 0);
  const m = mixdown(new Float32Array(9), new Float32Array(9), of(none), { base: 1, gains: { c: 1 } });
  assert.ok(m.l.every((v) => v === 0));
});

test('a take starts and ends where it was sung, before the song and past its end too', () => {
  const song = new Float32Array(1000), take = new Float32Array(300).fill(0.5);
  const at = (from: number) => mixdown(song, song, of(packLayer('take', take, take, from)), { base: 1, gains: { take: 1 } }).l;
  const heard = (x: Float32Array) => { const on = [...x].map((v, i) => (Math.abs(v) > 0.4 ? i : -1)).filter((i) => i >= 0); return [on[0], on.at(-1), on.length]; };
  assert.deepEqual(heard(at(400)), [400, 699, 300]);
  assert.deepEqual(heard(at(-100)), [0, 199, 200]);
  assert.deepEqual(heard(at(850)), [850, 999, 150]);
});

test('a part of the mix is that part of the whole one', () => {
  const song = pinkNoise(1, FS, -20, 1), bass = pinkNoise(1, FS, -26, 2), take = sine(300, 0.4, FS, -12);
  const lay = of(packLayer('bass', bass, bass), packLayer('take', take, take, 7001));
  const mix = { base: 0.7, gains: { bass: -0.3, take: 0.9 } };
  const whole = mixdown(song, song, lay, mix), part = mixdown(song, song, lay, mix, 6900, 5000);
  same(part.l, whole.l.subarray(6900, 11900), 'the part');
});

// ── the live mix ──────────────────────────────────────────────────────
interface Proc {
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
let Processor: new () => Proc;
/** What the worker posted, in order. */
const answers: any[] = [];
let worker: { onmessage: (e: { data: any }) => void };

before(async () => {
  const g = globalThis as any;
  g.sampleRate = FS;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class { port = { onmessage: null, postMessage: () => undefined }; };
  g.registerProcessor = (_name: string, ctor: new () => Proc) => { Processor = ctor; };
  await import('../src/audio/worklet/processor');
  worker = { onmessage: () => undefined, postMessage: (m: any) => answers.push(m) } as any;
  g.self = worker;
  await import('../src/audio/render/render-worker');
});

class Rig {
  proc = new Processor();
  l: number[] = [];
  r: number[] = [];
  pre: number[] = [];
  send(msg: Record<string, unknown>) { this.proc.port.onmessage!({ data: msg }); }
  params(p: Partial<ChainParams> = {}) {
    this.send({ type: 'params', params: { ...defaultParams(), outputGainDb: 0, refOutputGainDb: 0, ...p } });
  }
  run(samples: number) {
    for (let n = 0; n < samples; n += 128) {
      const l = new Float32Array(128), r = new Float32Array(128), pl = new Float32Array(128), pr = new Float32Array(128);
      this.proc.process([], [[l, r], [pl, pr]]);
      this.l.push(...l); this.r.push(...r); this.pre.push(...pl);
    }
  }
}
const playing = (l: Float32Array, r: Float32Array, layers: Layer[], p: Partial<ChainParams>) => {
  const rig = new Rig();
  rig.send({ type: 'load', l: l.buffer.slice(0), r: r.buffer.slice(0) });
  for (const layer of layers) rig.send({ type: 'layer', layer });
  rig.params(p);
  rig.send({ type: 'play' });
  return rig;
};
const SOUND: Partial<ChainParams> = { tone: 0.4, density: 0.5, character: 0.3, width: 1.2, outputGainDb: 6 };

test('what plays is what the export mixes, sample for sample', () => {
  const song = [pinkNoise(1, FS, -20, 1), pinkNoise(1, FS, -20, 2)] as const;
  const layers = [
    packLayer('bass', sine(90, 1, FS, -10), sine(90, 1, FS, -10)),
    packLayer('drums', whiteNoise(1, FS, -16, 7), whiteNoise(1, FS, -16, 8)),
    packLayer(`${TAKE}1`, sine(440, 0.3, FS, -14), sine(440, 0.3, FS, -14), 9001),
    packLayer(SHIMMER, whiteNoise(1, FS, -30, 9), whiteNoise(1, FS, -30, 10)),
  ];
  const p = { ...SOUND, deshimmer: 0.6, mix: { base: 0.8, gains: { bass: 0.45, drums: -0.8, [`${TAKE}1`]: 0.9 } } };
  const live = playing(...song, layers, p);
  live.run(FS);
  const m = mixdown(...song, of(...layers), mixFor({ ...defaultParams(), ...p })!);
  const mixed = playing(m.l, m.r, [], SOUND);
  mixed.run(FS);
  same(live.l, mixed.l, 'left');
  same(live.r, mixed.r, 'right');
  assert.ok(live.l.some((v) => Math.abs(v) > 0.05), 'and there was something to hear');
});

test('a layer that arrives and leaves again, while it all plays, leaves no trace', () => {
  const song = pinkNoise(1, FS, -20, 1);
  const plain = playing(song, song, [], SOUND), rig = playing(song, song, [], SOUND);
  plain.run(FS);
  rig.run(12800);
  rig.send({ type: 'layer', layer: packLayer('bass', whiteNoise(1), whiteNoise(1)) });
  rig.run(12800);
  same(rig.l, plain.l.slice(0, 25600), 'a stem at 0 dB');
  rig.send({ type: 'drop-layer', id: 'bass' });
  rig.run(FS - 25600);
  same(rig.l, plain.l, 'and gone');
});

test('a fader glides, and ends exactly where it was put', () => {
  const song = sine(200, 1, FS, -12), stem = sine(200, 1, FS, -12);
  const lay = packLayer('all', stem, stem);
  const rig = playing(song, song, [lay], { mix: { base: 1, gains: {} } });
  rig.run(12800);
  rig.params({ mix: { base: 1, gains: { all: -1 } } });
  rig.run(12800);
  // The steepest a 200 Hz tone of that level gets by itself is 0.0066 a sample.
  let step = 0;
  for (let i = 1; i < rig.l.length; i++) step = Math.max(step, Math.abs(rig.l[i] - rig.l[i - 1]));
  assert.ok(step < 0.008, `no click: ${step.toFixed(4)}`);
  const cut = playing(song, song, [lay], { mix: { base: 1, gains: { all: -1 } } });
  cut.run(25600);
  // (The chain ahead of it settles; after that the two are one.)
  assert.ok(apartDb(rig.l.slice(-2560), cut.l.slice(-2560)) < -100);
});

test('Before is the file as it came, and so is the analyser’s source', () => {
  const song = pinkNoise(1, FS, -20, 1), stem = whiteNoise(1, FS, -12, 5);
  const plain = playing(song, song, [], { bypass: true }), rig = playing(song, song, [packLayer('x', stem, stem)], { bypass: true, mix: { base: 0.2, gains: { x: 1 } }, deshimmer: 1 });
  plain.run(25600); rig.run(25600);
  same(rig.l, plain.l, 'Before');
  const mixed = playing(song, song, [packLayer('x', stem, stem)], { mix: { base: 0.2, gains: { x: 1 } } });
  mixed.run(25600);
  same(mixed.pre, plain.pre, 'the source under the spectrum');
});

test('hearing only what Remove shimmer takes away: that and nothing else, and the song is back when it is off', () => {
  const song = pinkNoise(1, FS, -20, 1), taken = sine(6000, 1, FS, -40);
  const rig = playing(song, song, [packLayer(SHIMMER, taken, taken)], { deshimmer: 1, shimmerSolo: true });
  rig.run(25600);
  const tail = rig.l.slice(-4800), rms = Math.sqrt(tail.reduce((s, v) => s + v * v, 0) / tail.length);
  // 18 dB up on a -40 dB peak sine, and nothing of the pink noise (which is louder than that).
  assert.ok(Math.abs(20 * Math.log10(rms) - (-40 + 18.06 - 3.01)) < 0.2, `${(20 * Math.log10(rms)).toFixed(2)} dB`);
  rig.params({ deshimmer: 1 });
  rig.run(FS - 25600);
  const plain = playing(song, song, [packLayer(SHIMMER, taken, taken)], { deshimmer: 1 });
  plain.run(FS);
  assert.ok(apartDb(rig.l.slice(-4800), plain.l.slice(-4800)) < -100);
});

test('a new song leaves the old one’s layers behind; a loop takes them round', () => {
  const song = pinkNoise(1, FS, -20, 1), stem = whiteNoise(1, FS, -20, 5), layers = [packLayer('x', stem, stem)];
  const mix = { base: 1, gains: { x: 1 } };
  const rig = playing(song, song, layers, { mix });
  rig.run(1280);
  // (What still sounds goes down first; the new song starts from its top after that.)
  rig.send({ type: 'pause' });
  rig.run(1280);
  rig.send({ type: 'load', l: song.buffer.slice(0), r: song.buffer.slice(0) });
  rig.run(1280);
  rig.send({ type: 'play' });
  rig.l = [];
  rig.run(12800);
  const plain = playing(song, song, [], {});
  plain.run(12800);
  same(rig.l, plain.l, 'none of them in the new song');
  const loop = (l: Float32Array, lay: Layer[], p: Partial<ChainParams>) => {
    const x = playing(l, l, lay, p);
    x.send({ type: 'loop', start: 3000, end: 9000 });
    x.run(25600);
    return x.l;
  };
  const m = mixdown(song, song, of(...layers), mix);
  same(loop(song, layers, { mix }), loop(m.l, [], {}), 'three times round');
});

// ── the worker's mix ──────────────────────────────────────────────────
const ask = (msg: Record<string, unknown>) => {
  answers.length = 0;
  worker.onmessage({ data: { reqId: 1, ...msg } });
  return answers.filter((a) => a.type !== 'progress').at(-1);
};
const prime = (l: Float32Array, r: Float32Array, sourceLufs = -20) =>
  worker.onmessage({ data: { type: 'prime', l: l.buffer.slice(0), r: r.buffer.slice(0), fs: FS, sourceLufs } });

test('the worker mixes the same samples, says how loud they are, and masters just those', () => {
  const l = pinkNoise(4, FS, -20, 1), r = pinkNoise(4, FS, -20, 2);
  const drums = packLayer('drums', whiteNoise(4, FS, -10, 3), whiteNoise(4, FS, -10, 4));
  prime(l, r);
  worker.onmessage({ data: { type: 'layer', layer: drums } });
  const params = { ...defaultParams(), songLengthSec: 4, mix: { base: 0.5, gains: { drums: 0.7 } } };
  const m = mixdown(l, r, of(drums), params.mix), d = ask({ type: 'mixdown', params });
  same(new Float32Array(d.l), m.l, 'the whole mix');
  assert.ok(d.lufs > -20, `louder than the song alone: ${d.lufs.toFixed(1)}`);
  const part = ask({ type: 'mixdown', params, from: 5000, length: 700 });
  same(new Float32Array(part.l), m.l.subarray(5000, 5700), 'a part of it');
  assert.equal(part.lufs, d.lufs, 'told how loud the whole is');
  // Solved with the layer, or as a song that came mixed: the same master.
  const solved = ask({ type: 'preview', params });
  assert.equal(solved.inputLufs, d.lufs);
  prime(m.l, m.r, d.lufs);
  const plain = ask({ type: 'preview', params: { ...params, mix: null } });
  assert.equal(solved.appliedGainDb, plain.appliedGainDb);
  same(new Float32Array(solved.maxs), new Float32Array(plain.maxs), 'the master');
});

test('the shimmer is found once for the song as its stems are set, and a song in the list brings its own', () => {
  const l = flicker(pinkNoise(4, FS, -20, 1), 10), r = flicker(pinkNoise(4, FS, -20, 2), 10);
  prime(l, r);
  const params = { ...defaultParams(), songLengthSec: 4, deshimmer: 0.8 };
  const found = ask({ type: 'shimmer', params }).layer as Layer;
  assert.equal(found.id, SHIMMER);
  assert.equal(ask({ type: 'shimmer', params: { ...params, tone: 1, deshimmer: 0.2 } }).layer.l, found.l, 'no knob makes it look again');
  const take = packLayer(`${TAKE}1`, sine(440, 1), sine(440, 1));
  worker.onmessage({ data: { type: 'layer', layer: take } });
  assert.equal(ask({ type: 'shimmer', params: { ...params, mix: { base: 1, gains: { [take.id]: 1 } } } }).layer.l, found.l, 'nor does a take');
  const without = ask({ type: 'shimmer', params: { ...params, mix: { base: 0.5, gains: {} } } }).layer as Layer;
  assert.notEqual(without.l, found.l, 'a stem fader does');
  const d = ask({ type: 'mixdown', params });
  same(new Float32Array(d.l), mixdown(l, r, of(found), { base: 1, gains: { [SHIMMER]: -0.8 } }).l, 'what goes in');
  worker.onmessage({ data: { type: 'unprime' } });
  assert.match(ask({ type: 'mixdown', params }).message, /no song/, 'one answer, even with nothing to answer from');
});

test('the worker’s find is not told by what a stem holds when that stem is out', () => {
  const l = pinkNoise(3, FS, -20, 1), bass = sine(80, 3, FS, -12);
  prime(l, l);
  worker.onmessage({ data: { type: 'layer', layer: packLayer('bass', bass, bass) } });
  const params = { ...defaultParams(), songLengthSec: 3, deshimmer: 1, mix: { base: 1, gains: { bass: -1 } } };
  const first = ask({ type: 'shimmer', params }).layer as Layer;
  // The stem is loaded again, another one: what is found has to be found again.
  worker.onmessage({ data: { type: 'layer', layer: packLayer('bass', flicker(whiteNoise(3, FS, -10, 5), 12), bass) } });
  assert.notEqual((ask({ type: 'shimmer', params }).layer as Layer).l, first.l);
});

test('a dozen stems at any setting add up the same whatever the block', () => {
  const r = rng(5), song = pinkNoise(1, FS, -20, 1);
  const layers = Array.from({ length: 12 }, (_, i) => packLayer(`s${i}`, whiteNoise(1, FS, -20, i), whiteNoise(1, FS, -20, 50 + i)));
  const gains = Object.fromEntries(layers.map((x) => [x.id, r() * 2 - 1])), mix = { base: 0.31, gains };
  const live = playing(song, song, layers, { mix }), m = mixdown(song, song, of(...layers), mix), plain = playing(m.l, m.r, [], {});
  live.run(FS); plain.run(FS);
  same(live.l, plain.l, 'twelve');
});
