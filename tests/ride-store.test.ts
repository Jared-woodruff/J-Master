// Part by part in the console: what a pass writes and when it lands, what the knobs
// do once they ride, and where a ride goes (undo, projects, repairs, the
// batch) and where it doesn't (slots, presets, the next track).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, type Booted } from './lib/store-harness';
import { rideAt } from '../src/audio/dsp/ride';
import { RidePass } from '../src/state/ride-pass';
import { defaultParams } from '../src/audio/dsp/params';
import { MEASURE_BANDS, type Measures } from '../src/audio/analysis/measures';

let b: Booted;
const listeners: ((m: any) => void)[] = [];
before(async () => {
  // The store takes its meter frames from the engine as it is made.
  const eng: any = await import('../src/audio/engine');
  const real = eng.engine.onMeters.bind(eng.engine);
  eng.engine.onMeters = (fn: (m: any) => void) => { listeners.push(fn); return real(fn); };
  b = await boot();
});
const st = () => b.useStore.getState();
const close = (v: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(v - want) <= tol, `${what}: ${v}, wanted ${want} ± ${tol}`);

/** The audio at `sec`, as a frame says it. */
function hear(sec: number, playing = true): void {
  b.engine.__heard = sec;
  for (const fn of listeners) fn({ playing, playhead: sec * 48000, stale: false });
}

async function fresh(name = 'ride.wav', over: Record<string, unknown> = {}, path: string | null = null): Promise<void> {
  b.useStore.setState({
    batchRunning: false, exporting: null, place: 'start', matchRef: null, autoFix: false,
    snapshots: { A: null, B: null }, activeSlot: 'A', presetAmount: 1, toasts: [],
  });
  st().applyPreset('flat');
  b.next.source = over;
  await st().loadFile(new ArrayBuffer(8), name, path);
  await sleep(0);
  b.tick(5000);
}

/** Recording on, playing from `sec`. */
function roll(sec: number): void {
  hear(sec, false);
  st().setRideArmed(true);
  st().togglePlay();
  hear(sec);
}

/** Air up from 10 s to 12 s, held to 20 s. */
function ridden(): void {
  roll(10);
  for (let i = 0; i <= 20; i++) { hear(10 + i * 0.1); st().turnKnob('air', 0.02 * i); }
  for (let t = 12.1; t < 20; t += 0.1) hear(t);
  hear(20);
  st().togglePlay();
}

test('a pass: a knob that stood still held, then went', () => {
  const p = new RidePass();
  p.move('air', 1, 0.1);
  p.move('air', 1.016, 0.2);
  p.move('air', 5, 0.6);
  p.move('air', 5.0005, 0.7);
  assert.deepEqual(p.points('air'), [1, 0.1, 1.016, 0.2, 4.988, 0.2, 5, 0.7]);
  p.hear(6);
  const out = p.land({}, null, 100);
  close(rideAt(out.air, 3), 0.2, 1e-6, 'held');
  close(rideAt(out.air, 5.9), 0.7, 1e-6, 'held to where the song was heard');
  close(rideAt(out.air, 7), 0, 1e-6, 'handed back');
  assert.equal(p.running, false);
});

test('a pass over the console: each knob where the hand has it, off its own line', () => {
  const p = new RidePass();
  const base = { ...defaultParams(), air: 0.3, rides: { air: [0, 0.5], tone: [0, 0.1] } };
  assert.equal(p.over(base), base);
  p.move('air', 1, 0.9);
  p.move('level', 1, -2);
  const over = p.over(base);
  assert.equal(over.air, 1, 'held to the end of the knob');
  assert.equal(over.levelDb, -2);
  assert.deepEqual(over.rides, { tone: [0, 0.1] });
  assert.deepEqual(base.rides, { air: [0, 0.5], tone: [0, 0.1] }, 'the console itself is left alone');
});

test('recording on, play and turn: the knob writes its ride, and holds where it is left', async () => {
  await fresh();
  st().setMacro('air', 0);
  b.tick(5000);
  const steps = st().undoDepth;
  ridden();
  const s = st();
  assert.equal(s.macros.air, 0, 'the knob itself stays where it was');
  assert.equal(s.rideHold, null);
  const lane = s.rides.air;
  close(rideAt(lane, 9), 0, 1e-6, 'before the pass');
  close(rideAt(lane, 11), 0.2, 0.01, 'on its way');
  close(rideAt(lane, 16), 0.4, 0.01, 'held');
  close(rideAt(lane, 20.5), 0, 1e-6, 'handed back after it');
  assert.ok(lane.length <= 12, `${lane.length / 2} points for one straight move`);
  assert.equal(s.undoDepth, steps + 1, 'one pass, one step');
  assert.deepEqual(b.engine.__params.rides.air, lane, 'and the chain has it');
  assert.equal(b.engine.__held, false);
  s.undo();
  assert.equal(st().rides.air, undefined);
  st().redo();
  assert.deepEqual(st().rides.air, lane);
});

test('while it is written, the chain holds the knob and nothing is worked out', async () => {
  await fresh();
  roll(5);
  st().turnKnob('level', -3);
  assert.equal(b.engine.__held, true);
  assert.equal(b.engine.__params.levelDb, -3);
  assert.equal(b.engine.__params.rides.level, undefined);
  assert.deepEqual(st().rideHold, { level: -3 });
  st().turnKnob('width', 1.4);
  assert.equal(b.engine.__params.width, 1.4);
  assert.equal(st().macros.width, 1);
  assert.equal(st().rideLane, 'width', 'the strip shows the knob under the hand');
  hear(8);
  st().setRideArmed(false);
  assert.equal(b.engine.__held, false);
  assert.equal(b.engine.__params.levelDb, 0);
  close(rideAt(st().rides.level, 7), -3, 1e-6, 'Volume landed');
  close(rideAt(st().rides.width, 7), 0.4, 1e-6, 'and Width with it');
  st().togglePlay();
});

test('a lap ends the pass where the loop does; the next one is its own step', async () => {
  await fresh();
  st().setLoopRange(30, 40);
  roll(35);
  const steps = st().undoDepth;
  st().turnKnob('tone', 0.5);
  hear(38);
  hear(39.98);
  hear(30.01);
  assert.equal(st().rideHold, null);
  close(rideAt(st().rides.tone, 39.9), 0.5, 1e-6, 'to the end of the loop');
  close(rideAt(st().rides.tone, 34.9), 0, 1e-6, 'and not before it was touched');
  st().turnKnob('tone', 0.2);
  hear(33);
  st().stop();
  close(rideAt(st().rides.tone, 32), 0.2, 1e-6, 'the second lap');
  close(rideAt(st().rides.tone, 36), 0.5, 1e-6, 'lies beside the first');
  assert.equal(st().undoDepth, steps + 2);
});

test('the end of the song ends the pass with it', async () => {
  await fresh();
  roll(195);
  st().turnKnob('air', 0.5);
  hear(199.9);
  hear(200, false);
  close(rideAt(st().rides.air, 200), 0.5, 1e-6, 'held to the last sample');
  // A pause from anywhere else lands where the song was heard to.
  await fresh();
  roll(20);
  st().turnKnob('air', 0.5);
  hear(25);
  hear(25.2, false);
  close(rideAt(st().rides.air, 25.1), 0.5, 1e-6, 'held');
  close(rideAt(st().rides.air, 26), 0, 1e-6, 'and let go');
});

test('an undo while recording takes back what was just played', async () => {
  await fresh();
  st().setMacro('tone', 0.3);
  b.tick(5000);
  roll(5);
  st().turnKnob('air', 0.5);
  hear(9);
  st().undo();
  assert.equal(st().rides.air, undefined);
  assert.equal(st().macros.tone, 0.3, 'and nothing older');
  st().stop();
});

test('a knob that rides takes its line along when it is turned', async () => {
  await fresh();
  st().setMacro('air', 0.2);
  b.tick(5000);
  ridden();                      // up to 0.4 absolute: +0.2 on top of 0.2
  st().setRideArmed(false);
  const top = rideAt(st().rides.air, 16);
  close(top, 0.2, 0.01, 'the ride');
  hear(16, false);
  st().turnKnob('air', 0.5, 0.4);
  close(st().macros.air, 0.3, 1e-6, 'the knob took the change');
  close(rideAt(st().rides.air, 16), top, 1e-9, 'the line is as it was, on top of it');
  // Below the knob's own end the line takes the rest.
  st().turnKnob('air', 0.1, 0.5);
  close(st().macros.air, 0, 1e-6, 'the knob is at its stop');
  close(rideAt(st().rides.air, 16), 0.1, 0.01, 'and the line came down');
  const lane = st().rides.air;
  st().undo();
  assert.equal(st().macros.air, 0.2, 'one gesture, one step');
  st().redo();
  assert.deepEqual(st().rides.air, lane);
});

test('Volume has no knob of its own: it only rides, and can be set before the song starts', async () => {
  await fresh();
  const steps = st().undoDepth;
  st().turnKnob('level', 3);
  assert.deepEqual(st().rides, {});
  assert.equal(st().rideHold, null);
  // With recording on it is put where the ride is to begin…
  hear(30, false);
  st().setRideArmed(true);
  st().turnKnob('level', -3);
  st().turnKnob('level', -2);
  hear(30, false);
  assert.deepEqual(st().rideHold, { level: -2 });
  st().seekSec(50);
  assert.equal(st().rideHold, null);
  assert.deepEqual(st().rides, {}, 'nothing was heard with it, so nothing is written');
  assert.equal(st().undoDepth, steps);
  hear(50, false);
  st().turnKnob('level', -2);
  st().togglePlay();
  hear(50);
  hear(56);
  st().togglePlay();
  // …and it is there from the first moment.
  close(rideAt(st().rides.level, 50), -2, 1e-6, 'as it starts');
  close(rideAt(st().rides.level, 55.9), -2, 1e-6, 'as it goes');
  // A ride of its level is not a level for the song: the fader is no trim.
  const lane = st().rides.level;
  st().setRideArmed(false);
  st().turnKnob('level', 4);
  assert.deepEqual(st().rides.level, lane);
});

test('a module switched out takes its ride with it, and brings it back', async () => {
  await fresh();
  st().setMacro('air', 0.2);
  b.tick(5000);
  st().drawRide('air', [0, 0, 10, 0.3, 20, 0], 'x');
  const lane = st().rides.air;
  b.tick(5000);
  st().setModule('air', 0, undefined);
  assert.equal(st().macros.air, 0);
  assert.equal(st().rides.air, undefined);
  st().setModule('air', 0.2, lane);
  assert.equal(st().macros.air, 0.2);
  assert.deepEqual(st().rides.air, lane);
});

test('a line drawn on the strip is one step for each drag', async () => {
  await fresh();
  const steps = st().undoDepth;
  for (let i = 1; i <= 5; i++) { b.tick(1500); st().drawRide('tone', [0, 0, 10, i / 10, 20, 0], 'drag-1'); }
  assert.equal(st().undoDepth, steps + 1);
  st().drawRide('tone', [0, 0, 10, 0.9, 20, 0], 'drag-2');
  assert.equal(st().undoDepth, steps + 2);
  st().undo();
  close(rideAt(st().rides.tone, 10), 0.5, 1e-9, 'the first drag as it ended');
  st().clearRide();
  assert.deepEqual(st().rides, {});
  st().undo();
  assert.ok(st().rides.tone);
});

test('a ride belongs to its track: not to slots, presets, or the next one', async () => {
  await fresh();
  st().drawRide('air', [0, 0, 10, 0.3], 'y');
  st().switchSlot('B');
  assert.ok(st().rides.air, 'the slot has no say in it');
  assert.ok(!('rides' in st().snapshots.A!));
  st().applyPreset('pop');
  assert.ok(st().rides.air);
  b.flush();
  assert.ok(!b.mem.get('jmaster-settings')!.includes('"rides"'), 'and the settings never hold it');
  await fresh('other.wav');
  assert.deepEqual(st().rides, {});
  assert.equal(st().rideArmed, false, 'recording never carries over to a new song');
});

test('nothing is recorded out of sight: leaving the tab lands the pass and ends the recording', async () => {
  await fresh();
  roll(10);
  assert.equal(st().place, 'time', 'and it begins in view');
  st().turnKnob('air', 0.5);
  hear(14);
  assert.ok(st().rideHold);
  st().go('style');
  assert.deepEqual([st().rideArmed, st().rideHold, b.engine.__held], [false, null, false]);
  close(rideAt(st().rides.air, 12), 0.5, 1e-6, 'what was turned until then is kept');
  close(rideAt(st().rides.air, 15), 0, 1e-6, 'and no further');
  // From here on a knob is a knob, though the song plays on.
  st().turnKnob('tone', 0.2);
  assert.equal(st().macros.tone, 0.2);
  assert.equal(st().rides.tone, undefined);
  st().stop();
});

test('what needs the console whole waits for the pass to land', async () => {
  await fresh();
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'x'; };
  roll(10);
  st().turnKnob('air', 0.5);
  hear(14);
  await st().saveProject();
  const lane = JSON.parse(saved).console.rides.air;
  close(rideAt(lane, 12), 0.5, 1e-6, 'the pass is in the project');
  st().turnKnob('air', 0.7);
  hear(16);
  st().applyPreset('pop');
  assert.equal(st().rideHold, null);
  close(rideAt(st().rides.air, 15), 0.7, 1e-6, 'written against the knob as it stood');
  st().stop();
});

test('a pass that is running does not land on a project that opens', async () => {
  await fresh();
  roll(10);
  st().turnKnob('air', 0.5);
  hear(14);
  assert.ok(st().rideHold);
  await st().loadFile(new TextEncoder().encode('{"app":"J-Master","track":null,"console":{}}').buffer, 'p.jmaster', null);
  assert.equal(st().rideHold, null);
  hear(16);
  st().stop();
  assert.deepEqual(st().rides, {});
});

test('a project brings its rides back, held inside the file it finds', async () => {
  await fresh('proj.wav', {}, 'C:\\m\\proj.wav');
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'x'; };
  st().drawRide('air', [0, 0, 100, 0.3, 190, 0.3], 'z');
  await st().saveProject();
  const lane = st().rides.air;
  await fresh('other.wav');
  b.files.set('C:\\m\\proj.wav', new ArrayBuffer(8));
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster');
  assert.deepEqual(st().rides.air, lane);
  assert.deepEqual(b.engine.__params.rides.air, lane);
  // The same project over a file that got shorter.
  b.next.source = { durationSec: 50 };
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster');
  close(rideAt(st().rides.air, 50), 0.15, 1e-3, 'cut where the song now ends');
  assert.ok(st().rides.air.length === 4);
  // And waiting for a file that isn't there.
  b.files.delete('C:\\m\\proj.wav');
  await fresh('third.wav');
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster');
  assert.deepEqual(st().rides, {}, 'another track takes nothing of it');
  await fresh('proj.wav');
  assert.deepEqual(st().rides.air, lane, 'its own does');
});

test('a drift repair moves the ride, and what undo goes back to, with the music', async () => {
  await fresh('drift.wav');
  st().setTrim('start', 10);
  b.tick(5000);
  st().drawRide('air', [0, 0, 100, 0.3, 120, 0], 'r');
  b.tick(5000);
  st().setBalance(1);
  const info = { ...b.engine.source, durationSec: 100, name: 'drift.wav' };
  b.engine.repairBase = () => null;
  b.engine.repair = { originalDurationSec: 200 };
  b.engine.repairDrift = async () => ({ info, map: (sec: number) => sec / 2 });
  await st().repairDrift(120);
  await sleep(5);
  close(rideAt(st().rides.air, 50), 0.3, 1e-6, 'the same bar');
  assert.equal(st().trimStartSec, 5);
  st().undo();
  assert.equal(st().balanceDb, 0);
  close(rideAt(st().rides.air, 50), 0.3, 1e-6, 'the step before it, on the new take');
  assert.equal(st().trimStartSec, 5);
});

test('the batch renders a ride only on the track it was made for', async () => {
  await fresh('mine.wav', {}, 'C:\\m\\mine.wav');
  st().drawRide('air', [0, 0, 100, 0.3], 'b');
  b.files.set('C:\\m\\mine.wav', new ArrayBuffer(8));
  b.files.set('C:\\m\\else.wav', new ArrayBuffer(8));
  b.bridge.pickFiles = async () => [{ name: 'mine.wav', path: 'C:\\m\\mine.wav' }, { name: 'else.wav', path: 'C:\\m\\else.wav' }];
  st().clearBatch();
  await st().addBatchFiles();
  await sleep(40);
  b.useStore.setState({ batchDir: 'C:\\out' });
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 2);
  assert.deepEqual(b.renders[0].params.rides, st().rides);
  assert.deepEqual(b.renders[1].params.rides, {});
  st().clearBatch();
});

/** Measured lines: every part alike, but for the top end of the last. */
function measured(dullFrom: number, dull: number, steps = 400): Measures {
  const bands = MEASURE_BANDS.map((_, i) => Array.from({ length: steps }, (_x, s) => (i === 4 && s * 0.5 >= dullFrom ? dull : 1) * [4, 2, 1, 0.3, 0.08][i]));
  return { stepSec: 0.5, bands, mid: new Array(steps).fill(1), side: Array.from({ length: steps }, (_, s) => (s < 60 ? 0.05 : 0.1)) };
}

test('a last peak without its top end is found, offered, and never laid by itself', async () => {
  b.engine.loudnessLane = { stepSec: 0.5, values: Float32Array.from({ length: 401 }, (_, i) => (i < 60 ? -18 : -10)) };
  b.tempo.value = {
    bpm: 120, firstBeatSec: 0, firstBarSec: 0, confidence: 1, curve: null, beats: [], downbeat: 0, drift: null,
    sections: [
      { startSec: 0, endSec: 30, label: 'LOW' }, { startSec: 30, endSec: 80, label: 'PEAK' },
      { startSec: 80, endSec: 130, label: 'PEAK' }, { startSec: 130, endSec: 200, label: 'PEAK' },
    ],
    measures: measured(130, 0.5),
  };
  await fresh('dull.wav');
  await sleep(5);
  assert.deepEqual(st().rides, {});
  const row = st().diagChecks.find((c: any) => c.id === 'parts');
  assert.equal(row.pass, false);
  assert.match(row.detail, /The last loud part has 3\.0 dB less top end than the others/);
  const issue = st().diagIssues.find((i: any) => i.id === 'ride-top');
  assert.equal(issue.recommended, false, 'offered, not assumed');
  const [tip] = b.mod.rideTipsOf(st());
  assert.equal(tip.key, 'air');
  st().toggleRideTip(tip);
  close(rideAt(st().rides.air, 130), tip.offset, 1e-6, 'in place as the peak starts');
  close(rideAt(st().rides.air, 200), tip.offset, 1e-6, 'and to the end of the song');
  close(rideAt(st().rides.air, 120), 0, 1e-6, 'nothing before it');
  assert.equal(st().rideLane, 'air', 'and its line is the one that is shown');
  st().toggleRideTip(tip);
  assert.deepEqual(st().rides, {}, 'and off again');
  // It changes the music, so Fix all leaves it where it is; its own button lays it, and takes it off.
  assert.ok(!st().applyDiagFixes().includes(issue.fixLabel));
  assert.deepEqual(st().rides, {});
  st().fixIssue('ride-top');
  close(rideAt(st().rides.air, 150), tip.offset, 1e-6, 'fixed from Problems');
  st().unfixIssue('ride-top');
  assert.deepEqual(st().rides, {});
  b.tempo.value = null;
  b.engine.loudnessLane = null;
});

test('parts that match say so', async () => {
  b.tempo.value = {
    bpm: 120, firstBeatSec: 0, firstBarSec: 0, confidence: 1, curve: null, beats: [], downbeat: 0, drift: null,
    sections: [{ startSec: 0, endSec: 30, label: 'INTRO' }, { startSec: 30, endSec: 80, label: 'PEAK' }, { startSec: 80, endSec: 200, label: 'PEAK' }],
    measures: measured(999, 1),
  };
  await fresh('even.wav');
  await sleep(5);
  const row = st().diagChecks.find((c: any) => c.id === 'parts');
  assert.equal(row.pass, true);
  assert.deepEqual([row.spec, row.detail], ['They match', '2 loud parts, alike in level, highs and harshness']);
  assert.ok(!st().diagIssues.some((i: any) => i.action.type === 'ride'));
  b.tempo.value = null;
});
