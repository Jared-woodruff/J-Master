// Part by part: a knob that moves with the song. The lines themselves, then what
// the chain makes of them: the same samples in any block size, the right
// value at the right place, and no jump when a ride changes under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MasterChain } from '../src/audio/dsp/chain';
import { ChainParams, defaultParams, dbToLin, PRESETS } from '../src/audio/dsp/params';
import {
  RIDE_KEYS, RIDE_RELEASE_SEC, RideReader, cleanRides, fitRides, layPass, layShape, liftRide, mapRides, rideAt, rideTolerance,
  shiftLane, shiftRides, thinLane, type RideLane, type Rides,
} from '../src/audio/dsp/ride';
import { renderMaster } from '../src/audio/render/master';
import { measureIntegratedLufs } from '../src/audio/dsp/loudness';
import { FS, sine, song, copy, nullDb, rmsDb, rng, Stereo } from './lib/signals';

const close = (v: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(v - want) <= tol, `${what}: ${v.toFixed(4)}, wanted ${want} ± ${tol}`);

function run(src: Stereo, params: Partial<ChainParams>, block: number, opts = { limiter: true }): Stereo {
  const chain = new MasterChain(FS, block, opts);
  chain.setParams({ ...defaultParams(), songLengthSec: src.l.length / FS, ...params });
  chain.snapParams();
  const out = copy(src);
  for (let s = 0; s < out.l.length; s += block) {
    chain.processBlock(out.l, out.r, s, Math.min(block, out.l.length - s), s);
  }
  return out;
}

// ── the lines ────────────────────────────────────────────────────────
test('a line runs straight between its points and holds its ends', () => {
  const lane = [10, 0, 12, 0.4, 20, 0.4, 22, 0];
  assert.equal(rideAt(lane, 0), 0);
  assert.equal(rideAt(lane, 10), 0);
  close(rideAt(lane, 11), 0.2, 1e-12, 'half way up');
  assert.equal(rideAt(lane, 15), 0.4);
  close(rideAt(lane, 21), 0.2, 1e-12, 'half way down');
  assert.equal(rideAt(lane, 99), 0);
  assert.equal(rideAt([5, 0.3], 0), 0.3);
  assert.equal(rideAt([5, 0.3], 50), 0.3);
  assert.equal(rideAt(undefined, 5), 0);
  // Two points at one time are a step: what comes after it is what counts.
  assert.equal(rideAt([0, 0, 5, 0, 5, 1, 9, 1], 5), 1);
});

test('the reader that follows the song reads what the look-up reads, in any order', () => {
  const r = rng(3);
  const lane: RideLane = [];
  let t = 0;
  for (let i = 0; i < 200; i++) { t += r() * 0.5; lane.push(t, r() * 2 - 1); if (i % 40 === 7) lane.push(t, r()); }
  const reader = new RideReader(lane);
  for (let k = 0; k < 4000; k++) {
    // Mostly forward, with a jump back now and then (a loop, a seek).
    const sec = k % 500 < 480 ? (k % 500) * 0.1 : r() * 60;
    assert.equal(reader.at(sec), rideAt(lane, sec), `at ${sec}`);
  }
});

test('thinning drops points, never by more than its tolerance', () => {
  const r = rng(11);
  const lane: RideLane = [];
  for (let i = 0; i < 600; i++) lane.push(i / 60, 0.5 * Math.sin(i / 40) + 0.004 * (r() - 0.5));
  const thin = thinLane(lane, 0.008);
  assert.ok(thin.length < lane.length / 5, `${thin.length / 2} points of ${lane.length / 2}`);
  for (let i = 0; i < lane.length; i += 2) close(rideAt(thin, lane[i]), lane[i + 1], 0.0081, `at ${lane[i]}`);
});

test('a pass replaces what was under it and hands the knob back', () => {
  const old: RideLane = [0, 0.2, 30, 0.2];
  const pass: RideLane = [10, 0.2, 10.5, 0.5, 14, 0.5];
  const lane = layPass('air', old, pass)!;
  close(rideAt(lane, 5), 0.2, 1e-6, 'before');
  close(rideAt(lane, 12), 0.5, 1e-6, 'during');
  close(rideAt(lane, 14 + RIDE_RELEASE_SEC), 0.2, 1e-3, 'handed back');
  close(rideAt(lane, 25), 0.2, 1e-6, 'after');
  // Run to the end of what plays: nothing to go back to.
  const last = layPass('air', undefined, [100, 0, 101, 0.4, 120, 0.4], 120)!;
  assert.equal(rideAt(last, 125), 0.4);
  // A second pass over the first leaves the rest of it standing.
  const again = layPass('air', lane, [11, 0.5, 11.2, 0.1, 12, 0.1])!;
  close(rideAt(again, 10.8), 0.5, 1e-3, 'first pass, before the second');
  close(rideAt(again, 11.6), 0.1, 1e-3, 'second pass');
  close(rideAt(again, 13), 0.5, 1e-3, 'first pass, after the second');
  // A pass that puts the knob back where it stands leaves no ride at all.
  assert.equal(layPass('air', undefined, [3, 0, 4, 0, 8, 0]), undefined);
});

test('a stretch is laid so that the knob is in place when it starts, and back when it ends', () => {
  const lane = layShape('level', [0, -1, 100, -1], 40, 60, 2, 1)!;
  close(rideAt(lane, 38.9), -1, 1e-6, 'before');
  close(rideAt(lane, 39.5), 0.5, 1e-6, 'half way up');
  close(rideAt(lane, 40), 2, 1e-6, 'there as it starts');
  close(rideAt(lane, 58.9), 2, 1e-6, 'and to the end of it');
  close(rideAt(lane, 60), -1, 1e-6, 'back as it ends');
  close(rideAt(lane, 80), -1, 1e-6, 'after');
  // From the first sample, and to the last: nothing to come from or go to.
  const whole = layShape('air', undefined, 0, 90, 0.3, 1, 90)!;
  for (const t of [0, 0.1, 45, 89.9, 90]) close(rideAt(whole, t), 0.3, 1e-6, `${t} s`);
});

test('lifting a stretch keeps its shape, and a line taken past its end stops there', () => {
  const old: RideLane = [0, 0, 20, 0, 25, 0.2, 30, 0.1, 35, 0, 60, 0];
  const up = liftRide('air', old, 22, 32, 0.3, 0.5, 60)!;
  for (const t of [22, 24, 27, 30, 31.4]) close(rideAt(up, t), rideAt(old, t) + 0.3, 0.009, `${t} s`);
  for (const t of [0, 10, 21, 33, 50]) close(rideAt(up, t), rideAt(old, t), 0.009, `${t} s`);
  assert.equal(liftRide('air', up, 22, 32, 5, 0.5, 60)!.reduce((m, v, i) => (i % 2 ? Math.max(m, v) : m), 0), 1);
  close(rideAt(shiftLane('level', [0, 2, 10, 5], 3)!, 10), 6, 1e-9, 'Volume stops at its end');
  // Lifted back down, it is gone.
  assert.equal(liftRide('air', liftRide('air', undefined, 5, 9, 0.3, 0.1, 60), 5, 9, -0.3, 0.1, 60), undefined);
});

test('rides follow a drift repair, an excerpt and a shorter song', () => {
  const r: Rides = { air: [10, 0, 20, 0.5, 30, 0], level: [0, -2] };
  const moved = mapRides(r, (t) => t * 1.1);
  close(rideAt(moved.air, 22), 0.5, 1e-9, 'the peak moved with the music');
  const cut = shiftRides(r, 15);
  assert.equal(cut.air![0], 0);
  close(rideAt(cut.air, 0), 0.25, 1e-9, 'the excerpt starts half way up');
  close(rideAt(cut.air, 5), 0.5, 1e-9, 'and peaks five seconds in');
  assert.equal(rideAt(cut.level, 3), -2);
  const fit = fitRides(r, 15);
  close(rideAt(fit.air, 15), 0.25, 1e-9, 'the line up to the end stays');
  assert.equal(fit.air![fit.air!.length - 2], 15);
});

test('rides from a file: unknown knobs, bad numbers and wrong order are dealt with', () => {
  const r = cleanRides({
    air: [5, 9, 1, -0.2, NaN, 3, 7, 'x'], bogus: [0, 1], level: [0, -40], tone: 'no', width: [], shape: [3],
  });
  assert.deepEqual(Object.keys(r).sort(), ['air', 'level']);
  assert.deepEqual(r.air, [1, -0.2, 5, 1]);
  assert.deepEqual(r.level, [0, -6]);
  assert.deepEqual(cleanRides(null), {});
});

// ── the chain ────────────────────────────────────────────────────────
/** Every knob on the move, through zero and off both ends of its travel. */
const EVERYTHING: Rides = {
  level: [0, 0, 1, -3, 2.2, 4, 3, 0, 5, -6],
  tone: [0.3, 0, 2, 1.4, 4, -1.8],
  shape: [0, -0.5, 3, 0.8],
  air: [0.5, 0, 1.7, 0.9, 1.9, -0.9, 4, 0.2],
  smooth: [0, 0, 1, -0.6, 2, 0.4, 3, -0.6, 4, 0.5],
  character: [0.2, 0, 0.9, -1, 2.1, -1, 2.6, 0.5, 5, -1],
  density: [0, 0, 2, -1, 2.5, 0.5, 4, -1],
  impact: [0, 0, 1.5, -0.8, 3, 1.2],
  width: [0, 0, 1, 0.7, 2, -0.1, 3, -1.3, 4, 0.2],
};

test('a ridden song is the same samples in the preview (128) and the export (4096)', () => {
  const src = song(6);
  for (const id of ['rock', 'flat', 'lofi']) {
    const preset = PRESETS.find((p) => p.id === id)!;
    const params: Partial<ChainParams> = {
      ...preset.macros, stagingGainDb: 2, outputGainDb: 6, fadeInSec: 0.5, fadeOutSec: 1, bassMono: id === 'rock',
      stemBassDb: 1.5, matchEqGains: [1, -1, 0.5, 0, 2, -2, 1, 0, -1, 3], rides: EVERYTHING,
    };
    const a = run(src, params, 128);
    for (const block of [4096, 77]) {
      const b = run(src, params, block);
      assert.equal(nullDb(a.l, b.l), -Infinity, `${id} left, ${block}`);
      assert.equal(nullDb(a.r, b.r), -Infinity, `${id} right, ${block}`);
    }
  }
});

test('every knob rides: a line that holds still is the knob turned that far', () => {
  const src = song(3);
  const base = PRESETS.find((p) => p.id === 'rock')!.macros;
  for (const k of RIDE_KEYS) {
    if (k === 'level') continue;
    // An offset that adds up without rounding, so the two are the very same number.
    const to = k === 'width' ? 1.5 : 0.75;
    const ridden = run(src, { ...base, [k]: 0.5, rides: { [k]: [0, to - 0.5] } }, 128);
    const turned = run(src, { ...base, [k]: to }, 128);
    assert.equal(nullDb(ridden.l, turned.l), -Infinity, k);
    const still = run(src, { ...base, [k]: 0.5 }, 128);
    assert.ok(nullDb(ridden.l, still.l) > -60, `${k} does nothing`);
  }
});

test('Volume: the gain lands on the sample it was drawn for, and Before never hears it', () => {
  const tone = sine(1000, 4, FS, -20);
  const src = { l: tone, r: new Float32Array(tone) };
  const rides: Rides = { level: [1, 0, 1.001, -6, 3, -6, 3.001, 3] };
  const chain = new MasterChain(FS, 128, { limiter: false, clipper: false });
  const lat = chain.latency;
  const flat = run(src, {}, 128, { limiter: false });
  const out = run(src, { rides }, 128, { limiter: false });
  // The clipper is in this chain (resting): its delay is on top of the ride's.
  const extra = new MasterChain(FS, 128, { limiter: false }).latency - lat;
  const at = (sec: number) => Math.round(sec * FS) + lat + extra;
  const diff = (a: number, b: number) => rmsDb(out.l, at(a), at(b)) - rmsDb(flat.l, at(a), at(b));
  close(diff(0.2, 0.99), 0, 0.001, 'before');
  close(diff(1.01, 2.99), -6, 0.01, 'down');
  close(diff(3.01, 3.9), 3, 0.01, 'up');
  // The step is where it was put, to within a couple of its grid's cells.
  const edge = at(1.0005);
  assert.ok(rmsDb(out.l, edge - 480, edge - 144) - rmsDb(flat.l, edge - 480, edge - 144) > -0.2, 'not early');
  assert.ok(rmsDb(out.l, edge + 144, edge + 480) - rmsDb(flat.l, edge + 144, edge + 480) < -5.8, 'not late');
  const ref = run(src, { rides, bypass: true }, 128);
  const refFlat = run(src, { bypass: true }, 128);
  assert.equal(nullDb(ref.l, refFlat.l), -Infinity, 'Before');
});

test('a loop that wraps mid-block rides where the song does', () => {
  // The same stretch twice: played on, and reached through a loop that wraps inside a block.
  const src = song(4);
  const rides: Rides = { air: [0, 0, 1, 0.8, 2, 0], level: [0, 0, 1, -5, 2, 0] };
  const params: ChainParams = { ...defaultParams(), songLengthSec: 4, air: 0.1, rides };
  const loopStart = Math.round(0.9 * FS), loopEnd = Math.round(1.6137 * FS);
  const chain = new MasterChain(FS, 128, { limiter: false, clipper: false });
  chain.setParams(params);
  chain.snapParams();
  const outL: number[] = [], where: number[] = [];
  let pos = loopStart;
  for (let b = 0; b < 1200; b++) {
    const L = new Float32Array(128), R = new Float32Array(128);
    const spans: number[] = [];
    let w = 0;
    while (w < 128) {
      const n = Math.min(128 - w, loopEnd - pos);
      for (let i = 0; i < n; i++) { L[w + i] = src.l[pos + i]; R[w + i] = src.r[pos + i]; where.push(pos + i); }
      spans.push(w, pos, n);
      w += n; pos += n;
      if (pos >= loopEnd) pos = loopStart;
    }
    chain.processBlock(L, R, 0, 128, spans[1], spans, spans.length / 3);
    outL.push(...L);
  }
  // Second lap against third: the same places in the song, the same sound.
  const lap = loopEnd - loopStart;
  const a = outL.slice(lap + 9600, 2 * lap), c = outL.slice(2 * lap + 9600, 3 * lap);
  assert.ok(nullDb(a, c) < -70, `laps null at ${nullDb(a, c).toFixed(1)} dB`);
});

test('a ride that changes while it plays: the knob glides on from where it is', () => {
  const tone = sine(12000, 3, FS, -20);
  const chain = new MasterChain(FS, 128, { limiter: false, clipper: false });
  const base = { ...defaultParams(), songLengthSec: 3, air: 0.2 };
  const L = new Float32Array(tone), R = new Float32Array(tone);
  // A pass holds Air at 0.8; then it lands as a ride that says 0.8 here and lets go later.
  chain.setParams({ ...base, air: 0.8, levelDb: -3 });
  chain.snapParams();
  const at = 1.5;
  const levels: number[] = [];
  for (let i = 0; i + 128 <= L.length; i += 128) {
    if (i === Math.floor((at * FS) / 128) * 128) {
      chain.setParams({ ...base, rides: { air: [0, 0, 0.5, 0.6, 1.6, 0.6, 1.85, 0], level: [0, 0, 0.5, -3, 1.6, -3, 1.85, 0] } });
    }
    chain.processBlock(L, R, i, 128, i);
    levels.push(rmsDb(L, i, i + 128));
  }
  const k = Math.floor((at * FS) / 128);
  let step = 0;
  for (let j = k - 20; j < k + 20; j++) step = Math.max(step, Math.abs(levels[j + 1] - levels[j]));
  assert.ok(step < 0.05, `jumps ${step.toFixed(3)} dB in one block`);
  // And it ends up exactly on the new line: what the export will play.
  const fresh = run({ l: tone, r: new Float32Array(tone) }, {
    ...base, rides: { air: [0, 0, 0.5, 0.6, 1.6, 0.6, 1.85, 0], level: [0, 0, 0.5, -3, 1.6, -3, 1.85, 0] },
  }, 128, { limiter: false });
  const lat2 = new MasterChain(FS, 128, { limiter: false }).latency - chain.latency;
  const from = Math.round(2.6 * FS);
  assert.ok(nullDb(L.subarray(from, from + 9600), fresh.l.subarray(from + lat2, from + lat2 + 9600)) < -100, 'settles on the line');
});

test('the master of a ridden song still lands on its target', () => {
  const src = song(8);
  const lufs = measureIntegratedLufs(src.l, src.r, FS);
  const pop = PRESETS.find((p) => p.id === 'pop')!.macros;
  // (A fader still held, levelDb, belongs to a pass that isn't finished: no master takes it.)
  const at = (targetLufs: number, rides: Rides) => renderMaster(src.l, src.r, FS, {
    ...defaultParams(), ...pop, songLengthSec: 8, targetLufs, rides, levelDb: -20,
  }, lufs);
  close(at(-14, { level: [0, 0, 2, -4, 6, 0] }).lufs, -14, 0.1, 'loudness');
  // Where the limiter has nothing to do, the ride comes out at the size it went in.
  const m = at(-26, { level: [0, -4, 4, -4, 4.1, 0] }), flat = at(-26, {});
  close(m.lufs, -26, 0.1, 'loudness, quiet');
  const step = (x: Float32Array) => rmsDb(x, 1 * FS, 4 * FS) - rmsDb(x, 5 * FS, 8 * FS);
  close(step(m.L) - step(flat.L), -4, 0.1, 'the first half against the second');
});

test('tolerances stay under what anyone could hear', () => {
  for (const k of RIDE_KEYS) assert.ok(rideTolerance(k) > 0 && rideTolerance(k) <= 0.1);
  assert.ok(Math.abs(20 * Math.log10(dbToLin(rideTolerance('level')))) < 0.1);
});
