// The engine's own bookkeeping, with the browser and the workers stood in:
// what a mono file's conversion counts, and which background solve wins.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { defaultParams } from '../src/audio/dsp/params';
import { resample } from '../src/audio/dsp/resample';
import { countClippedRuns } from '../src/audio/analysis/source-checks';
import { sine } from './lib/signals';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Answers a conversion as the real worker does; holds every solve until it is let go. */
class FakeWorker {
  static solves: { reqId: number; worker: FakeWorker }[] = [];
  onmessage: ((e: { data: any }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate() { /* nothing to stop */ }
  postMessage(m: any) {
    if (m.type === 'resample') {
      const x = new Float32Array(m.x);
      const clippedRuns = m.pair ? countClippedRuns(x, new Float32Array(m.pair)) : undefined;
      const y = resample(x, m.inRate, m.outRate);
      setTimeout(() => this.onmessage!({ data: { type: 'resampled', reqId: m.reqId, x: y.buffer, clippedRuns } }));
    } else if (m.type === 'preview') {
      FakeWorker.solves.push({ reqId: m.reqId, worker: this });
    }
  }
  static answer(over: Record<string, unknown> = {}) {
    const { reqId, worker } = FakeWorker.solves.shift()!;
    const none = new Float32Array(1).buffer;
    worker.onmessage!({
      data: {
        type: 'previewed', reqId, spb: 1, mins: none, maxs: none, rms: none, stSeries: none,
        integrated: -9, measured: true, reached: true, ...over,
      },
    });
  }
}

let engine: any;
before(async () => {
  const g = globalThis as any;
  g.window = g;
  g.Worker = FakeWorker;
  engine = (await import('../src/audio/engine')).engine;
  engine.ensureContext = async () => ({});
});

/** A one-channel 16-bit AIFF, which the engine reads by itself. */
function monoAiff(x: Float32Array, fs: number): ArrayBuffer {
  const comm = Buffer.alloc(26);
  comm.write('COMM', 0, 'latin1');
  comm.writeUInt32BE(18, 4);
  comm.writeInt16BE(1, 8);
  comm.writeUInt32BE(x.length, 10);
  comm.writeInt16BE(16, 14);
  const exp = Math.floor(Math.log2(fs));
  comm.writeUInt16BE(16383 + exp, 16);
  comm.writeBigUInt64BE(BigInt(Math.round(fs * 2 ** (63 - exp))), 18);
  const ssnd = Buffer.alloc(16 + x.length * 2);
  ssnd.write('SSND', 0, 'latin1');
  ssnd.writeUInt32BE(8 + x.length * 2, 4);
  x.forEach((v, i) => ssnd.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(v * 32768))), 16 + i * 2));
  const head = Buffer.alloc(12);
  head.write('FORM', 0, 'latin1');
  head.writeUInt32BE(4 + comm.length + ssnd.length, 4);
  head.write('AIFF', 8, 'latin1');
  const all = Buffer.concat([head, comm, ssnd]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}

test('clipping is counted on a mono file’s own samples too', async () => {
  const hot = sine(100, 1, 44100, 6).map((v) => Math.max(-1, Math.min(1, v)));
  const d = await engine.decodeOnly(monoAiff(hot, 44100));
  assert.ok(d.clippedRuns > 380, `${d.clippedRuns} flat tops counted`);
  const clean = await engine.decodeOnly(monoAiff(sine(100, 1, 44100, -3), 44100));
  assert.equal(clean.clippedRuns, 0);
});

/** Stands a track in as the loaded one. */
function loaded(name: string): void {
  engine.clearProcessedPreview();
  engine.solved = null;
  engine.srcL = new Float32Array(480);
  engine.srcR = new Float32Array(480);
  engine.source = { name, durationSec: 100, lufs: -14 };
}

test('a new track’s solve waits its turn and is never thrown away', async () => {
  const p = defaultParams();
  loaded('a.wav');
  engine.scheduleSolve({ ...p, targetLufs: -9 }, 0);
  await sleep(5);
  assert.equal(FakeWorker.solves.length, 1, 'A is being solved');
  loaded('b.wav');
  engine.scheduleSolve({ ...p, targetLufs: -8 }, 0);
  await sleep(5);
  assert.equal(FakeWorker.solves.length, 1, 'B waits for the worker');
  assert.equal(engine.previewPending, true);
  FakeWorker.answer({ integrated: -9 });
  await sleep(5);
  assert.equal(engine.masterEstimate, null, 'A’s answer is not shown for B');
  assert.equal(FakeWorker.solves.length, 1, 'B’s solve has started');
  FakeWorker.answer({ integrated: -8 });
  await sleep(5);
  assert.equal(engine.masterEstimate.lufs, -8);
  assert.equal(engine.previewPending, false);
});

test('a solve that fails says so, until the next one is asked for', async () => {
  const p = defaultParams();
  loaded('c.wav');
  engine.scheduleSolve({ ...p, targetLufs: -9 }, 0);
  await sleep(5);
  FakeWorker.answer({ type: 'render-error', message: 'out of memory' });
  await sleep(5);
  assert.equal(engine.previewPending, false);
  assert.equal(engine.masterEstimate, null);
  assert.equal(engine.previewFailed, true);
  engine.scheduleSolve({ ...p, targetLufs: -10 }, 0);
  assert.equal(engine.previewFailed, false);
  await sleep(5);
  FakeWorker.answer({ integrated: -10 });
  await sleep(5);
  assert.equal(engine.masterEstimate.lufs, -10);
  assert.equal(engine.previewFailed, false);
});

test('meter frames from before the last transport move are marked', () => {
  const posted: any[] = [];
  let hear: (e: { data: any }) => void = () => undefined;
  engine.ctx = { state: 'running' };
  engine.node = { port: { postMessage: (m: any) => posted.push(m) } };
  const seen: any[] = [];
  engine.onMeters((m: any) => seen.push(m));
  hear = (e) => engine.heard(e.data);
  const sent = engine.transportSent;
  void engine.play();
  engine.seekSec(NaN);
  hear({ data: { type: 'meters', acks: sent, playing: false, playhead: 0 } });
  hear({ data: { type: 'meters', acks: sent + 1, playing: true, playhead: 0 } });
  assert.deepEqual(posted.map((m) => m.type), ['play'], 'a seek to nowhere is not sent');
  assert.deepEqual(seen.map((m) => m.stale), [true, false]);
});

test('while a ride is recorded the level stays put, whatever the knobs say', () => {
  loaded('ride');
  const sent: any[] = [];
  engine.node = { port: { postMessage: (m: any) => { if (m.type === 'params') sent.push(m.params); } } };
  engine.excerptL = null;
  const base = { ...defaultParams(), targetLufs: -10 };
  engine.updateParams(base);
  // What a solve found: 1.7 dB beyond the quick estimate.
  engine.solved = { key: '', estimate: { measured: true, appliedGainDb: engine.quickGainDb(base) + 1.7 }, quickGainDb: engine.quickGainDb(base) };
  engine.updateParams(base);
  const level = sent.at(-1).outputGainDb;
  engine.updateParams({ ...base, air: 0.8, levelDb: -5 }, true);
  assert.equal(sent.at(-1).outputGainDb, level);
  // A solve that was still out for the console before the pass changes nothing under the hand.
  engine.solved = { key: '', estimate: { measured: true, appliedGainDb: 30 }, quickGainDb: 0 };
  engine.updateParams({ ...base, air: 0.9 }, true);
  assert.equal(sent.at(-1).outputGainDb, level);
  // A new target still counts.
  engine.updateParams({ ...base, air: 0.9, targetLufs: -12 }, true);
  assert.ok(Math.abs(sent.at(-1).outputGainDb - (level - 2)) < 1e-9);
  assert.equal(engine.previewTimer, null, 'and nothing is due to be worked out');
  engine.updateParams({ ...base, air: 0.9 });
  assert.notEqual(engine.previewTimer, null, 'until the pass has landed');
  engine.clearProcessedPreview();
  engine.node = null;
});

test('what is heard: behind the playhead by the chain and the speakers, round a loop too', () => {
  loaded('heard');
  engine.node = { port: { postMessage: () => undefined } };
  engine.ctx = { currentTime: 100, outputLatency: 0.05 };
  const at = (sec: number, clock: number, playing = true) =>
    engine.heard({ type: 'meters', acks: engine.transportSent, playhead: sec * 48000, playing, clock, latencySec: 0.01 });
  const near = (v: number | null, want: number, what: string) =>
    assert.ok(v !== null && Math.abs(v - want) < 1e-6, `${what}: ${v}, wanted ${want}`);
  at(20, 100);
  near(engine.heardSec(), 19.94, 'the chain and the output are behind the playhead');
  engine.ctx.currentTime = 100.015;
  near(engine.heardSec(), 19.955, 'and it moves on between frames');
  engine.ctx.currentTime = 107;
  near(engine.heardSec(), 20.19, 'but never far past the last one');
  // A loop: just after it comes round, the end of the last lap is still sounding.
  engine.ctx.currentTime = 200;
  engine.setLoop(30, 40);
  at(39.99, 200);
  near(engine.heardSec(), 39.93, 'before the lap');
  at(30.02, 200);
  near(engine.heardSec(), 39.96, 'the last lap still sounding');
  at(30.5, 200);
  near(engine.heardSec(), 30.44, 'the new one');
  // A seek: nothing is known until the audio says so.
  engine.seekSec(5);
  assert.equal(engine.heardSec(), null);
  at(5, 200);
  near(engine.heardSec(), 4.94, 'after it');
  at(6, 200, false);
  near(engine.heardSec(), 6, 'stopped, it is where it is');
  engine.setLoop(null, null);
  engine.node = null;
  engine.ctx = null;
});

test('a microphone let go of before the audio is up is never opened', async () => {
  const real = engine.ensureContext;
  let up!: () => void;
  engine.ensureContext = () => new Promise((r) => { up = () => r({}); });
  const asked = engine.openInput(null, () => undefined);
  engine.closeInput();
  up();
  assert.equal(await asked, null);
  assert.equal(engine.input, null);
  engine.ensureContext = real;
});

test('a song there is no memory to copy costs one answer, and nothing after it', async () => {
  const p = defaultParams();
  loaded('long.wav');
  engine.primedSource = null;
  const song = [engine.srcL, engine.srcR];
  // What a copy of it asks for is more than there is.
  const tooLong = { length: 2 ** 40 };
  engine.srcL = tooLong; engine.srcR = tooLong;

  const said: string[] = [];
  const save = () => engine.startExport(p, { format: 'wav', bitDepth: 24, mp3Kbps: 320 }, () => undefined, () => said.push('done'), (m: string) => said.push(m));
  save();
  save();
  assert.equal(said.length, 2);
  for (const m of said) assert.match(m, /enough memory/);
  assert.equal(engine.rendering, false);

  assert.equal(await engine.requestSpectrogram(), null);
  assert.equal(await engine.requestTempo(), null);

  const before = FakeWorker.solves.length;
  engine.scheduleSolve({ ...p, targetLufs: -9 }, 0);
  await sleep(5);
  assert.equal(engine.previewPending, false);
  assert.equal(engine.previewFailed, true);
  assert.equal(FakeWorker.solves.length, before);
  await engine.findShimmer(p, engine.shimmerFor = 'x');
  assert.equal(engine.shimmer, 'failed');

  // With room again, everything works as before.
  [engine.srcL, engine.srcR] = song;
  engine.scheduleSolve({ ...p, targetLufs: -10 }, 0);
  await sleep(5);
  FakeWorker.answer({ integrated: -10 });
  await sleep(5);
  assert.equal(engine.masterEstimate.lufs, -10);
});
