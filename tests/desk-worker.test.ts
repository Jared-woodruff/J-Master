// The desk behind the scenes: what the render worker does with stems and
// recordings, and the microphone's own part (audio/recorder.ts).
import { before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANE_SPB, type LaneWave } from '../src/audio/analysis/stem-fit';
import { packLayer, type Layer } from '../src/audio/layers';
import { inputProblem, Recorder } from '../src/audio/recorder';
import { STEM } from '../src/lib/desk';
import { FS, peakDb, pinkNoise, sine } from './lib/signals';

// ── the worker ────────────────────────────────────────────────────────
const worker: { onmessage: (e: { data: any }) => void } = { onmessage: () => {} };
const answers: any[] = [];
before(async () => {
  Object.assign(globalThis, { self: Object.assign(worker, { postMessage: (m: any) => answers.push(m) }) });
  await import('../src/audio/render/render-worker');
});
const ask = (msg: Record<string, unknown>) => {
  answers.length = 0;
  worker.onmessage({ data: { reqId: 1, ...msg } });
  assert.equal(answers.length, 1, 'one answer to one question');
  return answers[0];
};
const prime = (l: Float32Array, r: Float32Array) =>
  worker.onmessage({ data: { type: 'prime', l: l.buffer.slice(0), r: r.buffer.slice(0), fs: FS, sourceLufs: -20 } });
const top = (w: LaneWave) => 20 * Math.log10(Math.max(1e-9, ...w.maxs, ...w.mins.map((v) => -v)));
const plus = (...x: Float32Array[]) => x[0].map((_, i) => x.reduce((s, y) => s + (y[i] ?? 0), 0));

const drums = pinkNoise(6, FS, -20, 3), voice = pinkNoise(6, FS, -22, 4), air = pinkNoise(6, FS, -44, 5);
const whole = plus(drums, voice, air);

test('the worker lays stems over the song it holds, and draws each one and what they leave out', () => {
  prime(whole, whole);
  // As a generator hands them over: one of them quieter, both a little late.
  const late = 700, moved = (x: Float32Array, gain: number) => { const o = new Float32Array(x.length + late); for (let i = late; i < o.length; i++) o[i] = gain * x[i - late]; return o; };
  const a = moved(drums, 0.5), b = moved(voice, 1);
  const got = ask({ type: 'fit-stems', stems: [packLayer(`${STEM}1`, a, a), packLayer(`${STEM}2`, b, b)] });
  assert.equal(got.type, 'stems-fitted');
  assert.deepEqual(got.fit.inSong, [true, true]);
  assert.ok(Math.abs(got.fit.laid[0].lag + late) < 0.5, `moved by ${got.fit.laid[0].lag.toFixed(1)} samples`);
  assert.ok(Math.abs(got.fit.laid[0].gain - 2) < 0.05, `turned up ${got.fit.laid[0].gain.toFixed(2)} times`);
  assert.equal(got.waves.length, 2);
  assert.equal(got.waves[0].spb, LANE_SPB);
  assert.ok(Math.abs(top(got.waves[0]) - peakDb(drums)) < 0.6, 'drawn as loud as it is in the song');

  // Laid, they leave the air.
  for (const layer of got.fit.layers as Layer[]) worker.onmessage({ data: { type: 'layer', layer } });
  const rest = ask({ type: 'rest-wave' });
  assert.equal(rest.type, 'rest-wave');
  assert.equal(rest.wave.mins.length, Math.ceil(whole.length / LANE_SPB));
  assert.ok(top(rest.wave) < peakDb(air) + 3, `the rest peaks at ${top(rest.wave).toFixed(1)} dB`);

  // A project says how they lay: nothing is measured again, and it is the same to the sample.
  const again = ask({ type: 'fit-stems', stems: [packLayer(`${STEM}1`, a, a), packLayer(`${STEM}2`, b, b)], as: got.fit.laid });
  for (const k of [0, 1]) {
    assert.equal(again.fit.layers[k].at, got.fit.layers[k].at);
    assert.deepEqual(again.fit.layers[k].l, got.fit.layers[k].l);
  }
});

test('a recording is worked in, drawn, and comes back where it was sung', () => {
  const sung = sine(220, 2, FS, -30);
  const got = ask({ type: 'sit', take: packLayer('take:1', sung, sung, 12345), fs: FS, options: { room: 0, songLufs: -14 } });
  assert.equal(got.type, 'sat');
  assert.equal(got.layer.id, 'take:1');
  assert.equal(got.layer.at, 12345);
  assert.ok(got.gainDb > 6, `turned up ${got.gainDb.toFixed(1)} dB to meet the song`);
  assert.ok(Math.abs(top(got.wave) - (peakDb(sung) + got.gainDb)) < 1.5);
  const raw = ask({ type: 'sit', take: packLayer('take:1', sung, sung, 5), fs: FS, options: { room: 0.5, songLufs: null, raw: true } });
  assert.equal(raw.gainDb, 0);
  assert.ok(Math.abs(top(raw.wave) - peakDb(sung)) < 0.05, 'as it was recorded');
});

test('with no song there is an answer all the same', () => {
  worker.onmessage({ data: { type: 'unprime' } });
  for (const msg of [{ type: 'fit-stems', stems: [] }, { type: 'rest-wave' }]) {
    const got = ask(msg);
    assert.equal(got.type, 'render-error');
    assert.match(got.message, /no song/);
    assert.equal(got.reqId, 1);
  }
});

// ── the microphone ────────────────────────────────────────────────────
interface FakeTrack { label: string; onended: (() => void) | null; stopped: boolean; stop(): void; getSettings(): object }
let asked: any[] = [];
let grant: (audio: any) => Promise<FakeTrack>;
let devices: { kind: string; deviceId: string; label: string }[] = [];
const track = (label: string, id: string, latency?: number): FakeTrack => ({
  label, onended: null, stopped: false, stop() { this.stopped = true; }, getSettings: () => ({ deviceId: id, ...(latency !== undefined ? { latency } : {}) }),
});

class FakeCtx {
  sampleRate = FS;
  state = 'running';
  baseLatency = 0.01;
  outputLatency = 0.02;
  links: any[] = [];
  resume = async () => { this.state = 'running'; };
  createMediaStreamSource = (stream: any) => {
    const node = { stream, to: [] as any[], connect(n: any) { this.to.push(n); }, disconnect() { this.to = []; } };
    this.links.push(node);
    return node;
  };
}
const rig = () => {
  const ctx = new FakeCtx(), said: any[] = [];
  const node = { port: { postMessage: (m: any) => said.push(m) } };
  return { ctx, said, node, rec: new Recorder(ctx as any, node as any) };
};
beforeEach(() => {
  asked = [];
  devices = [];
  grant = async () => track('Desk mic', 'mic-1', 0.005);
  Object.assign(globalThis, {
    AnalyserNode: class { constructor(public ctx: any, public o: any) {} getFloatTimeDomainData(x: Float32Array) { x.fill(0.5); } },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async (c: any) => { asked.push(c.audio); const t = await grant(c.audio); return { getAudioTracks: () => [t], getTracks: () => [t] }; },
        enumerateDevices: async () => devices,
      },
    },
  });
});

test('the microphone is opened as it is: nothing a call would do to a voice', async () => {
  const { rec, ctx, node } = rig();
  assert.equal(rec.peakDb(), -Infinity, 'shut');
  const got = await rec.open('mic-1');
  assert.deepEqual({ ...asked[0] }, {
    deviceId: { exact: 'mic-1' }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 },
  });
  assert.equal(got!.label, 'Desk mic');
  assert.ok(ctx.links[0].to.includes(node), 'it goes to the audio thread');
  assert.ok(Math.abs(rec.peakDb() + 6.02) < 0.01);
  rec.close();
  assert.equal(rec.input, null);
  assert.equal(rec.peakDb(), -Infinity);
  await rec.open(null);
  assert.equal('deviceId' in asked[1], false, 'none named: the system’s own choice');
});

test('a second microphone lets go of the first; one that opens too late is let go of too', async () => {
  const { rec } = rig();
  const first = track('One', 'a'), second = track('Two', 'b'), slow = track('Slow', 'c');
  grant = async () => first;
  await rec.open('a');
  grant = async () => second;
  await rec.open('b');
  assert.equal(first.stopped, true);
  assert.equal(rec.input!.label, 'Two');
  let give!: () => void;
  grant = () => new Promise((r) => { give = () => r(slow); });
  const opening = rec.open('c');
  await Promise.resolve();
  rec.close();
  give();
  assert.equal(await opening, null);
  assert.equal(slow.stopped, true, 'nothing listens once it is off');
  assert.equal(rec.input, null);
});

test('one that is pulled out says so, once', async () => {
  const { rec } = rig();
  const t = track('USB mic', 'u');
  grant = async () => t;
  let lost = 0;
  rec.onLost = () => { lost++; };
  await rec.open('u');
  t.onended!();
  assert.equal(lost, 1);
  assert.equal(rec.input, null);
  assert.equal(t.onended, null);
});

test('the list leaves out the two that only stand for another', async () => {
  devices = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Desk mic' }, { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Desk mic' },
    { kind: 'audioinput', deviceId: 'mic-1', label: 'Desk mic' }, { kind: 'audiooutput', deviceId: 'out', label: 'Speakers' }, { kind: 'audioinput', deviceId: 'mic-2', label: '' },
  ];
  assert.deepEqual(await Recorder.devices(), [{ id: 'mic-1', label: 'Desk mic' }, { id: 'mic-2', label: 'Microphone' }]);
});

test('why it would not open, in three kinds', () => {
  const e = (name: string) => Object.assign(new Error(), { name });
  assert.equal(inputProblem(e('NotAllowedError')), 'blocked');
  assert.equal(inputProblem(e('NotFoundError')), 'none');
  assert.equal(inputProblem(e('OverconstrainedError')), 'none');
  assert.equal(inputProblem(e('NotReadableError')), 'busy');
  assert.equal(inputProblem(null), 'busy');
});

test('what was recorded comes in pieces and is one recording, with its picture as it grows', async () => {
  const { rec, said } = rig();
  await rec.open(null);
  const late = rec.late(0.1, -0.005);
  // The chain, the way out, the way in (its own 5 ms and the stream's 10), and what the check found.
  assert.equal(late, Math.round((0.1 + 0.02 + 0.015 - 0.005) * FS));
  const done = rec.record({ roll: -4800, counts: [-2400, 0] }, () => late);
  assert.deepEqual(said[0], { type: 'record', roll: -4800, counts: [-2400, 0], quiet: false, tail: 36000 });
  const x = sine(300, 3072 / FS, FS, -6), y = sine(500, 1024 / FS, FS, -12);
  rec.take({ type: 'taped', l: x.slice(0, 1024), r: null, pos: 0 });
  rec.take({ type: 'taped', l: x.slice(1024, 2048), r: y, pos: 1024 });
  rec.take({ type: 'taped', l: x.slice(2048), r: null, pos: 2048 });
  assert.deepEqual(rec.live.at, [-late, 1024 - late, 2048 - late], 'each piece where the song was when it was sung');
  assert.ok(Math.abs(Math.max(...rec.live.hi) - 0.501) < 0.002);
  rec.take({ type: 'tape-end', total: 3072, runs: [0, 0, 2000, 500], stop: 2900 });
  const got = await done;
  assert.deepEqual(got.l, x);
  assert.deepEqual(got.r.slice(0, 1024), x.slice(0, 1024), 'one channel stands in where the other was not there');
  assert.deepEqual(got.r.slice(1024, 2048), y);
  assert.deepEqual(got.runs, [{ index: 0, pos: 0 }, { index: 2000, pos: 500 }]);
  assert.equal(got.stop, 2900);
  assert.equal(got.late, late);
  // Mono all the way is one array.
  const again = rec.record({ roll: 0, counts: [] }, () => 0);
  assert.equal(rec.live.at.length, 0);
  rec.take({ type: 'taped', l: x.slice(0, 1024), r: null, pos: 0 });
  rec.take({ type: 'tape-end', total: 1024, runs: [0, 0], stop: 1024 });
  const mono = await again;
  assert.equal(mono.l, mono.r);
  rec.take({ type: 'taped', l: x.slice(0, 1024), r: null, pos: 0 });
  assert.equal(rec.live.at.length, 1, 'what still trickles in after the end is nobody’s');
});
