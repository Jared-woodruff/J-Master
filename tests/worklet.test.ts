// The real-time processor, driven block by block the way the audio thread
// drives it, with the worklet's globals stood in.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { defaultParams, ChainParams } from '../src/audio/dsp/params';
import { cutRecording } from '../src/lib/desk';
import { packLayer } from '../src/audio/layers';
import { FS, sine, toneDb } from './lib/signals';

interface Proc {
  port: { onmessage: ((e: { data: unknown }) => void) | null; sent: any[] };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
let Processor: new () => Proc;

before(async () => {
  const g = globalThis as any;
  g.sampleRate = FS;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class {
    port = { onmessage: null, sent: [] as any[], postMessage(m: any) { this.sent.push(m); } };
  };
  g.registerProcessor = (_name: string, ctor: new () => Proc) => { Processor = ctor; };
  await import('../src/audio/worklet/processor');
});

class Rig {
  proc = new Processor();
  out: number[] = [];
  outR: number[] = [];
  /** What the microphone hears at sample `i` since the start (nothing plugged in without it). */
  mic: ((i: number) => number | [number, number]) | null = null;
  send(msg: Record<string, unknown>) { this.proc.port.onmessage!({ data: msg }); }
  load(l: Float32Array, r: Float32Array = new Float32Array(l)) {
    this.send({ type: 'load', l: l.buffer.slice(0), r: r.buffer.slice(0) });
  }
  params(p: Partial<ChainParams> = {}) {
    this.send({ type: 'params', params: { ...defaultParams(), outputGainDb: 0, refOutputGainDb: 0, ...p } });
  }
  /** Runs `sec` seconds of audio callbacks. */
  run(sec: number) {
    const blocks = Math.ceil((sec * FS) / 128);
    for (let b = 0; b < blocks; b++) {
      const l = new Float32Array(128), r = new Float32Array(128);
      const { mic } = this, at = this.out.length;
      let input: Float32Array[] = [];
      if (mic) {
        const x = Array.from({ length: 128 }, (_, i) => mic(at + i));
        input = typeof x[0] === 'number' ? [Float32Array.from(x as number[])]
          : [0, 1].map((c) => Float32Array.from(x as [number, number][], (v) => v[c]));
      }
      this.proc.process([input], [[l, r], [new Float32Array(128), new Float32Array(128)]]);
      for (let i = 0; i < 128; i++) { this.out.push(l[i]); this.outR.push(r[i]); }
    }
  }
  /** The recording, once it has ended. */
  tape() {
    const sent = this.proc.port.sent, end = sent.find((m) => m.type === 'tape-end');
    const pieces = sent.filter((m) => m.type === 'taped');
    const runs = [];
    for (let k = 0; end && k < end.runs.length; k += 2) runs.push({ index: end.runs[k], pos: end.runs[k + 1] });
    const joined = (side: 'l' | 'r') => pieces.flatMap((p) => [...(p[side] ?? p.l)]);
    return { end, total: end?.total as number, runs, pieces, l: joined('l'), r: joined('r') };
  }
  ended() { return this.proc.port.sent.some((m) => m.type === 'ended'); }
  lastMeters() { return [...this.proc.port.sent].reverse().find((m) => m.type === 'meters'); }
}

/** Sample indices where sound starts after at least `gapMs` of silence. */
function onsets(x: number[], gapMs = 5): number[] {
  const gap = (gapMs * FS) / 1000;
  const found: number[] = [];
  let quiet = gap;
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== 0) { if (quiet >= gap) found.push(i); quiet = 0; } else quiet++;
  }
  return found;
}

/** The largest jump from one sample to the next: what a click is made of. */
function biggestStep(x: number[]): number {
  let step = 0;
  for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
  return step;
}
const peak = (x: number[]) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

test('metronome: every beat clicks, on the beat, through block edges', () => {
  for (const [bpm, firstBeat] of [[128, 0.1234], [127.98, 0], [93, 0.2071]] as const) {
    const rig = new Rig();
    rig.load(new Float32Array(FS * 62));
    rig.params({ metronome: true, gridBpm: bpm, gridFirstBeatSec: firstBeat });
    rig.send({ type: 'play' });
    rig.run(60);
    const clicks = onsets(rig.out);
    const period = (60 / bpm) * FS;
    const lat = clicks[0] - firstBeat * FS;      // the chain's delay: every click waits it out
    assert.ok(lat >= 0 && lat < 0.01 * FS, `first click ${lat.toFixed(1)} samples after its beat`);
    const expected = Math.floor((60 * FS - 128 - lat - firstBeat * FS) / period) + 1;
    assert.ok(Math.abs(clicks.length - expected) <= 1, `${bpm} BPM: ${clicks.length} clicks for ${expected} beats`);
    let worst = 0;
    clicks.forEach((c, k) => { worst = Math.max(worst, Math.abs(c - (firstBeat * FS + k * period + lat))); });
    assert.ok(worst <= 1, `${bpm} BPM: a click ${worst.toFixed(2)} samples off its beat`);
  }
});

test('metronome: a loop clicks its first beat on every lap', () => {
  const rig = new Rig();
  rig.load(new Float32Array(FS * 20));
  const bpm = 93, firstBeat = 0.2071, period = (60 / bpm) * FS;
  rig.params({ metronome: true, gridBpm: bpm, gridFirstBeatSec: firstBeat });
  // Four beats, starting on beat 4.
  const start = firstBeat * FS + 4 * period, end = start + 4 * period;
  rig.send({ type: 'loop', start, end });
  rig.send({ type: 'seek', sample: start });
  rig.send({ type: 'play' });
  rig.run(4 * (4 * period) / FS);
  const clicks = onsets(rig.out);
  assert.ok(clicks.length >= 15 && clicks.length <= 17, `${clicks.length} clicks over four laps of four beats`);
});

test('seek: nothing of the place just left is heard', () => {
  const rig = new Rig();
  const src = new Float32Array(FS * 4);
  src.set(sine(440, 1, FS, -6));               // a tone for one second, then silence
  rig.load(src);
  rig.params();
  rig.send({ type: 'play' });
  rig.run(0.5);
  assert.ok(Math.max(...rig.out.slice(-2000).map(Math.abs)) > 0.1, 'the tone is playing');
  rig.send({ type: 'pause' });
  rig.send({ type: 'seek', sample: 2 * FS });   // into the silence
  rig.out = [];
  rig.send({ type: 'play' });
  rig.run(0.2);
  // The tone goes down over 240 samples (never a cut); after that, nothing of it.
  assert.ok(biggestStep(rig.out) < 0.05, 'it goes without a click');
  assert.equal(peak(rig.out.slice(384)), 0);
});

test('seek: the sound comes up without a step', () => {
  const rig = new Rig();
  rig.load(sine(100, 4, FS, -6, Math.PI / 2));  // seeks land on a crest
  rig.params();
  rig.send({ type: 'seek', sample: FS });
  rig.send({ type: 'play' });
  rig.run(0.1);
  let step = 0;
  for (let i = 1; i < rig.out.length; i++) step = Math.max(step, Math.abs(rig.out[i] - rig.out[i - 1]));
  // A 100 Hz tone at −6 dBFS moves at most 0.0066 per sample; cutting in on its crest would step by 0.5.
  assert.ok(step < 0.02, `largest step ${step.toFixed(4)}`);
});

test('the end: the last samples play out before the transport stops', () => {
  const rig = new Rig();
  const src = new Float32Array(FS);
  for (let i = 0; i < 10; i++) src[FS - 20 + i] = 0.5 * Math.sin((i / 10) * Math.PI);   // a marker in the last 20 samples
  rig.load(src);
  rig.params();
  rig.send({ type: 'play' });
  rig.run(1.05);
  assert.ok(rig.ended(), 'ended was posted');
  const tail = rig.out.slice(FS - 20);
  assert.ok(Math.max(...tail.map(Math.abs)) > 0.4, 'the marker was heard');
  // Space at the end starts over.
  rig.out = [];
  rig.send({ type: 'play' });
  rig.run(0.05);
  assert.equal(rig.lastMeters().playing, true);
  assert.ok(rig.lastMeters().playhead > 0 && rig.lastMeters().playhead < 0.1 * FS, 'playing from the top again');
  assert.equal(Math.max(...rig.out.map(Math.abs)), 0, 'and none of the old tail with it');
});

test('trim: playback starts and ends with the kept part', () => {
  const rig = new Rig();
  rig.load(sine(440, 4, FS, -12));
  rig.params({ trimStartSec: 1, trimEndSec: 2, songLengthSec: 4 });
  rig.send({ type: 'play' });
  rig.run(0.05);
  assert.ok(Math.abs(rig.lastMeters().playhead - 1.05 * FS) < 1200, `starts at the trim (${rig.lastMeters().playhead})`);
  rig.run(1.1);
  assert.ok(rig.ended());
  assert.equal(rig.lastMeters().playhead, 2 * FS);
});

test('params set while stopped are in place when play starts', () => {
  const rig = new Rig();
  rig.load(sine(1000, 2, FS, -20));
  rig.params({ outputGainDb: 0 });
  rig.params({ outputGainDb: -18 });
  rig.send({ type: 'play' });
  rig.run(0.05);
  // Past the declick rise, the tone sits at its new level at once (no glide from the old one).
  const peak = Math.max(...rig.out.slice(1200, 2400).map(Math.abs));
  assert.ok(Math.abs(20 * Math.log10(peak) + 38) < 0.3, `level ${(20 * Math.log10(peak)).toFixed(2)} dBFS`);
});

test('meters: gain reduction reports the deepest block of the frame, and a NaN seek is ignored', () => {
  const rig = new Rig();
  rig.load(sine(200, 2, FS, 0));
  rig.params({ outputGainDb: 12, ceilingDb: -1 });
  rig.send({ type: 'play' });
  rig.run(0.5);
  const m = rig.lastMeters();
  assert.ok(m.limiterGrDb > 11, `limiter GR ${m.limiterGrDb.toFixed(1)} dB`);
  assert.ok(m.truePeakDb <= -0.9 && m.truePeakDb > -1.3, `true peak ${m.truePeakDb.toFixed(2)}`);
  assert.ok(Math.abs(m.correlation - 1) < 0.01 && Math.abs(m.correlationLow - 1) < 0.01);
  rig.send({ type: 'seek', sample: NaN });
  rig.run(0.05);
  assert.ok(Number.isFinite(rig.lastMeters().playhead));
});

test('trim: a seek never lands in what the trim cuts off', () => {
  const rig = new Rig();
  rig.load(sine(440, 4, FS, -12));
  rig.params({ trimStartSec: 1, trimEndSec: 3, songLengthSec: 4 });
  rig.send({ type: 'play' });
  rig.run(0.05);
  rig.send({ type: 'seek', sample: 0.2 * FS });   // into the cut head
  rig.run(0.05);
  const head = rig.lastMeters().playhead;
  assert.ok(head >= FS && head < 1.1 * FS, `held at the trim start (${head})`);
  rig.send({ type: 'seek', sample: 3.6 * FS });   // into the cut tail
  rig.run(0.05);
  assert.ok(rig.ended(), 'past the kept part, playback ends');
  assert.equal(rig.lastMeters().playhead, 3 * FS);
});

test('the end: the stop is reported at once, where it stopped', () => {
  const rig = new Rig();
  rig.load(sine(440, 2, FS, -12));
  rig.params({ trimEndSec: 1.5, songLengthSec: 2 });
  rig.send({ type: 'play' });
  rig.run(1.6);
  const sent = rig.proc.port.sent;
  const at = sent.findIndex((m) => m.type === 'ended');
  assert.ok(at >= 0, 'ended was posted');
  assert.equal(sent[at].playhead, 1.5 * FS, 'with the playhead at the trim end');
  const next = sent.slice(at + 1).find((m) => m.type === 'meters');
  assert.ok(next, 'a meter frame follows');
  assert.equal(next.playing, false);
  assert.equal(next.playhead, 1.5 * FS);
});

// A 60 Hz tone at −6 dBFS moves 0.004 a sample; a cut on its crest moves 0.5.
// Ramped over 5 ms, the whole way down is still under 0.01 a sample.
const NO_CLICK = 0.012;

test('transport: pausing, resuming, stopping and seeking never cut the sound', () => {
  // Every phase of the wave: the cut that clicks is the one off a crest.
  for (let phase = 0; phase < 4; phase++) {
    const rig = new Rig();
    rig.load(sine(60, 8, FS, -6));
    rig.params();
    rig.send({ type: 'play' });
    rig.run(0.5 + phase * 0.0042);
    for (const msg of [
      { type: 'pause' }, { type: 'play' }, { type: 'seek', sample: 3.004 * FS }, { type: 'pause' },
      { type: 'seek', sample: 1.002 * FS }, { type: 'play' }, { type: 'stop' }, { type: 'play' },
    ]) {
      rig.send(msg);
      rig.run(0.1 + phase * 0.0042);
    }
    const step = biggestStep(rig.out);
    assert.ok(step < NO_CLICK, `phase ${phase}: largest step ${step.toFixed(4)}`);
    assert.ok(peak(rig.out.slice(-2000)) > 0.45, 'and it plays on at full level');
  }
});

test('transport: a pause holds its place, and playing on picks up from there', () => {
  const rig = new Rig();
  rig.load(sine(60, 8, FS, -6));
  rig.params();
  rig.send({ type: 'play' });
  rig.run(1);
  rig.send({ type: 'pause' });
  rig.run(0.2);
  const at = rig.lastMeters();
  assert.equal(at.playing, false);
  assert.ok(Math.abs(at.playhead - FS) <= 512, `paused where it was asked to (${at.playhead})`);
  assert.equal(peak(rig.out.slice(-4000)), 0, 'silent while paused');
  rig.send({ type: 'play' });
  rig.run(0.5);
  assert.ok(Math.abs(rig.lastMeters().playhead - (at.playhead + 0.5 * FS)) <= 1200);
});

test('listening: Before, the speakers, what the limiter takes away and two fixes switch without a click', () => {
  const l = sine(60, 12, FS, -9), r = sine(60, 12, FS, -14, 1.1);
  for (const [name, on] of [
    ['Before', { bypass: true }],
    ['what the limiter takes away', { limiterDelta: true }],
    ['mono', { monitor: 'mono' }],
    ['sides only', { monitor: 'side' }],
    ['the bass in the centre', { bassMono: true }],
    ['one side turned over', { sourceFix: 'flip' }],
  ] as [string, Partial<ChainParams>][]) {
    const rig = new Rig();
    rig.load(l, r);
    // Shaped and widened: Before skips all of it, and must not come back to a stale filter.
    const base: Partial<ChainParams> = { outputGainDb: 0, tone: 0.5, width: 1.5 };
    rig.params(base);
    rig.send({ type: 'play' });
    rig.run(1.0);
    for (let k = 0; k < 6; k++) {
      rig.params(k % 2 ? base : { ...base, ...on });
      rig.run(0.25 + k * 0.0021);
    }
    const step = Math.max(biggestStep(rig.out), biggestStep(rig.outR));
    assert.ok(step < NO_CLICK * 2, `${name}: largest step ${step.toFixed(4)}`);
  }
});

test('frames say how many transport messages they come after', () => {
  const rig = new Rig();
  rig.load(sine(440, 4, FS, -12));
  rig.params();
  rig.run(0.05);
  assert.equal(rig.lastMeters().acks, 1, 'the load');
  rig.send({ type: 'play' });
  rig.run(0.05);
  assert.equal(rig.lastMeters().acks, 2);
  rig.proc.port.sent.length = 0;
  rig.send({ type: 'pause' });
  rig.send({ type: 'seek', sample: FS });
  rig.run(0.05);
  const frames = rig.proc.port.sent.filter((m) => m.type === 'meters');
  // Never the new count with the old state, or the store would take it as news.
  for (const m of frames) if (m.acks === 4) assert.equal(m.playing, false);
  assert.equal(frames.at(-1).acks, 4);
  assert.equal(frames.at(-1).playhead, FS);
});

test('frames carry the clock the playhead belongs to', () => {
  const g = globalThis as any;
  g.currentTime = 7;
  const rig = new Rig();
  rig.load(new Float32Array(FS * 2));
  rig.params();
  rig.send({ type: 'play' });
  rig.run(0.2);
  const m = rig.lastMeters();
  assert.ok(Math.abs(m.clock - (7 + 128 / FS)) < 1e-9, `${m.clock}`);
  assert.ok(m.latencySec > 0.001 && m.latencySec < 0.02, `${m.latencySec} s through the chain`);
  g.currentTime = 0;
});

// ── recording over the song ─────────────────────────────────────────────
/** A song that is nothing but short ticks, at these seconds. */
function ticks(sec: number, at: number[]): Float32Array {
  const x = new Float32Array(Math.round(sec * FS));
  for (const t of at) for (let i = 0; i < 60; i++) x[Math.round(t * FS) + i] = 0.5 * Math.sin((2 * Math.PI * i) / 12) * Math.exp(-i / 15);
  return x;
}
/** A room: what comes out is heard at the microphone `delay` samples later. */
const room = (rig: Rig, delay: number) => (i: number) => rig.out[i - delay] ?? 0;
/** Where the loudest sample of x[a, b) is. */
const loudest = (x: ArrayLike<number>, a: number, b: number) => {
  let at = a;
  for (let i = a; i < b; i++) if (Math.abs(x[i]) > Math.abs(x[at])) at = i;
  return at;
};

test('recording: what is sung to the song lies where it was heard', () => {
  const rig = new Rig();
  const at = [0.5, 1.25, 2.4];
  rig.load(ticks(4, at));
  rig.params();
  rig.mic = room(rig, 3000);                    // 62 ms out, through the air and back in
  const late = 3000 + lookOf(rig);
  rig.send({ type: 'record', from: 0, roll: -FS, counts: [], tail: late });
  rig.run(4);                                   // a second early, then three of the song
  assert.equal(rig.tape().end, undefined, 'it runs as long as the song does');
  rig.send({ type: 'pause' });
  rig.run(0.2);
  const t = rig.tape();
  assert.ok(t.end, 'and ends a moment after the song is stopped');
  assert.equal(t.l.length, t.total);
  assert.deepEqual(t.runs, [{ index: 0, pos: -FS }]);
  const [cut] = cutRecording(t.total, t.runs, t.end.stop, late, 0, 1000);
  assert.equal(cut.at, 0);
  const take = t.l.slice(cut.a, cut.b), song = ticks(4, at);
  for (const s of at) {
    const near = Math.round(s * FS);
    const off = loudest(take, near - 2000, near + 2000) - loudest(song, near - 2000, near + 2000);
    assert.ok(Math.abs(off) <= 1, `the tick at ${s} s lies ${off} samples off`);
  }
  // The very last thing heard before the stop is still on it.
  assert.ok(cut.b - cut.a >= 3 * FS - 512, 'nothing of the end is cut off');
});

/** How long the chain holds a sample. */
function lookOf(rig: Rig): number {
  rig.run(0.05);
  return Math.round(rig.lastMeters().latencySec * FS);
}

test('recording: each lap of a loop is its own, to the sample', () => {
  const rig = new Rig();
  rig.load(ticks(4, [1.1, 1.6]));
  rig.params();
  rig.mic = room(rig, 2222);
  const late = 2222 + lookOf(rig);
  rig.send({ type: 'loop', start: FS, end: 2 * FS });
  rig.send({ type: 'record', roll: 0.5 * FS, counts: [], tail: late });
  rig.run(3.5);                                 // half a second before it, and three laps
  rig.send({ type: 'pause' });
  rig.run(0.2);
  const t = rig.tape();
  const cuts = cutRecording(t.total, t.runs, t.end.stop, late, FS, 0.5 * FS);
  assert.equal(cuts.length, 3);
  for (const c of cuts) {
    assert.equal(c.at, FS);
    const take = t.l.slice(c.a, c.b);
    for (const s of [0.1, 0.6]) {
      const near = Math.round(s * FS);
      const off = loudest(take, near - 2000, near + 2000) - loudest(ticks(1, [s]), near - 2000, near + 2000);
      assert.ok(Math.abs(off) <= 1, `a tick lies ${off} samples off in its lap`);
    }
  }
});

test('recording: a bar is counted in, before the song begins where it must be', () => {
  for (const metronome of [false, true]) {
    const rig = new Rig();
    rig.load(new Float32Array(FS * 6));
    const beat = 0.5 * FS;
    rig.params({ metronome, gridBpm: 120, gridFirstBeatSec: 0 });
    const lat = lookOf(rig), from0 = rig.out.length;
    const counts = [-4, -3, -2, -1].map((k) => k * beat);
    rig.send({ type: 'record', roll: counts[0] - 0.05 * FS, counts, tail: 0 });
    rig.run(4);
    const clicks = onsets(rig.out).map((c) => c - from0 - lat - 0.05 * FS);
    // The click takes over on the bar line, when it is on.
    const want = Array.from({ length: metronome ? 8 : 4 }, (_, k) => k * beat);
    assert.equal(clicks.length, want.length, `${clicks.length} clicks with the click ${metronome ? 'on' : 'off'}`);
    clicks.forEach((c, k) => assert.ok(Math.abs(c - want[k]) <= 2, `click ${k + 1} is ${(c - want[k]).toFixed(1)} samples off`));
    assert.ok(rig.lastMeters().playhead > 0);
  }
});

test('recording: a song that drifts is not clicked twice where the count meets its beats', () => {
  const rig = new Rig();
  rig.load(new Float32Array(FS * 8));
  const beats = Array.from({ length: 14 }, (_, i) => 0.3 + i * 0.5);
  beats[3] += 0.03;                             // the last beat before the bar came late
  rig.params({ metronome: true, gridBpm: 120, gridFirstBeatSec: 0.3 });
  rig.send({ type: 'beats', beats, downbeat: 0 });
  rig.send({ type: 'seek', sample: 0 });
  const lat = lookOf(rig), from0 = rig.out.length;
  const bar = 2.3 * FS, counts = [4, 3, 2, 1].map((k) => bar - k * 0.5 * FS);
  rig.send({ type: 'record', roll: counts[0] - 2400, counts, tail: 0 });
  rig.run(3.2);
  const clicks = onsets(rig.out).map((c) => (c - from0 - lat + counts[0] - 2400) / FS);
  assert.deepEqual(clicks.map((c) => Math.round(c * 100) / 100), [0.3, 0.8, 1.3, 1.8, 2.3, 2.8, 3.3]);
});

test('recording: with the song silent only the count is heard, and the song is back afterwards', () => {
  const rig = new Rig();
  rig.load(sine(300, 4, FS, -6));
  rig.params();
  rig.run(0.05);
  const from0 = rig.out.length;
  rig.send({ type: 'record', roll: 0, counts: [0.2 * FS, 0.7 * FS], tail: 100, quiet: true });
  rig.run(1);
  assert.equal(onsets(rig.out.slice(from0)).length, 2);
  assert.ok(biggestStep(rig.out.slice(from0)) < 0.06);
  rig.send({ type: 'stop' });
  rig.run(0.1);
  assert.ok(rig.tape().end);
  rig.out = [];
  rig.send({ type: 'play' });
  rig.run(0.3);
  assert.ok(peak(rig.out.slice(-4000)) > 0.2, 'the song plays again');
});

test('recording: one microphone is one side, two are two, and none is silence', () => {
  const go = (mic: Rig['mic']) => {
    const rig = new Rig();
    rig.load(new Float32Array(FS));
    rig.params();
    rig.mic = mic;
    rig.send({ type: 'record', roll: 0, counts: [], tail: 128 });
    rig.run(0.5);
    rig.send({ type: 'pause' });
    rig.run(0.1);
    return rig.tape();
  };
  const mono = go((i) => Math.sin(i / 20));
  assert.ok(mono.pieces.every((p) => p.r === null));
  for (let i = 0; i < mono.total; i++) assert.equal(mono.l[i], Math.fround(Math.sin(i / 20)));
  const two = go((i) => [Math.sin(i / 20), Math.sin(i / 30)]);
  assert.equal(two.r[1000], Math.fround(Math.sin(1000 / 30)));
  const none = go(null);
  assert.ok(none.total > 0.45 * FS && none.l.every((v) => v === 0));
});

test('recording: the song’s end ends it, with what was sung to its last bar', () => {
  const rig = new Rig();
  rig.load(ticks(1, [0.95]));
  rig.params();
  rig.mic = room(rig, 4000);
  const late = 4000 + lookOf(rig);
  rig.send({ type: 'record', roll: 0, counts: [], tail: late });
  rig.run(1.4);
  assert.ok(rig.ended());
  const t = rig.tape();
  assert.ok(t.end);
  const [cut] = cutRecording(t.total, t.runs, t.end.stop, late, 0, 1000);
  const take = t.l.slice(cut.a, cut.b), near = Math.round(0.95 * FS);
  assert.ok(Math.abs(loudest(take, near - 2000, near + 2000) - loudest(ticks(1, [0.95]), near - 2000, near + 2000)) <= 1);
});

test('solo: one lane of the desk alone, and never for good', () => {
  const rig = new Rig();
  const voice = sine(500, 3, FS, -20), song = plusOf(sine(150, 3, FS, -20), voice);
  rig.load(song);
  rig.send({ type: 'layer', layer: packLayer('stem:1', voice, voice) });
  rig.params();
  rig.send({ type: 'play' });
  rig.run(0.5);
  rig.params({ soloMix: { base: 0, gains: { 'stem:1': 1 } } });
  rig.run(0.5);
  const last = () => rig.out.slice(-9600);
  assert.ok(toneDb(last(), 150) < toneDb(last(), 500) - 50, 'only the voice is left');
  assert.ok(biggestStep(rig.out.slice(9600)) < 0.03, 'without a click');
  // Before is the file as it came, whatever is soloed.
  rig.params({ soloMix: { base: 0, gains: { 'stem:1': 1 } }, bypass: true });
  rig.run(0.5);
  assert.ok(Math.abs(toneDb(last(), 150) - toneDb(last(), 500)) < 1);
});
const plusOf = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i]);
