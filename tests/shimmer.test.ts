// The ear of Remove shimmer: flicker is found and evened out, and what only moves as
// real sound does is left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findShimmer, measureShimmer } from '../src/audio/analysis/shimmer';
import { FftPlan } from '../src/audio/dsp/fft';
import { deriveDiagnosis, fixApplied } from '../src/state/diagnosis';
import { FS, flicker, pinkNoise, rng, sine } from './lib/signals';

const less = (x: Float32Array, y: Float32Array, amount = 1) => { const s = findShimmer(x, y, FS); return x.map((v, i) => v - amount * s.l[i]); };
const rms = (x: Float32Array, y?: Float32Array) => Math.sqrt(x.reduce((s, v, i) => s + (v - (y ? y[i] : 0)) ** 2, 0) / x.length);
const db = (v: number) => 20 * Math.log10(Math.max(v, 1e-12));

/** Levels (dB) of tiles 24 ms long and 560 Hz wide, 5 to 15 kHz. */
function tiles(x: Float32Array): Float64Array[] {
  const N = 1024, plan = new FftPlan(N), out: Float64Array[] = [];
  for (let s = 0; s + N <= x.length; s += N) {
    const re = Float64Array.from({ length: N }, (_, i) => x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))), im = new Float64Array(N);
    plan.forward(re, im);
    const row = new Float64Array(18);
    for (let b = 0; b < 18; b++) {
      let p = 1e-9;
      for (let k = 0; k < 12; k++) { const q = 107 + 12 * b + k; p += re[q] ** 2 + im[q] ** 2; }
      row[b] = 10 * Math.log10(p);
    }
    out.push(row);
  }
  return out;
}
/** How far two sounds' tiles are apart (dB RMS). */
const apart = (a: Float32Array, b: Float32Array) => {
  const x = tiles(a), y = tiles(b);
  let s = 0;
  x.forEach((row, t) => row.forEach((v, k) => { s += (v - y[t][k]) ** 2; }));
  return Math.sqrt(s / (18 * x.length));
};

const L = pinkNoise(6, FS, -20, 5), R = pinkNoise(6, FS, -20, 6);
const badL = flicker(L, 10), badR = flicker(R, 10);

test('flicker is found, measured and more than halved', () => {
  const was = apart(badL, L), is = apart(less(badL, badR), L);
  assert.ok(was > 3, `the flicker laid on: ${was.toFixed(2)} dB`);
  assert.ok(is < 0.5 * was, `${was.toFixed(2)} dB came down to ${is.toFixed(2)}`);
  assert.ok(measureShimmer(badL, badR, FS)! > 0.75);
});

test('sound that only moves as sound does is left alone', () => {
  assert.ok(measureShimmer(L, R, FS)! < 0.1, 'noise jitters by itself: that is not flicker');
  assert.ok(apart(less(L, R), L) < 0.1);
  // A hat every eighth, the whole top end at once.
  const r = rng(4), hat = Float32Array.from({ length: 6 * FS }, (_, i) => (r() * 2 - 1) * 0.2 * Math.exp(-(i % 6000) / FS / 0.03));
  assert.ok(measureShimmer(hat, hat, FS)! < 0.45);
  assert.ok(db(rms(less(hat, hat), hat)) < db(rms(hat)) - 20);
});

test('steady tones stand as they stood: nothing here hides a pattern', () => {
  const x = Float32Array.from(L);
  for (let k = 0; k < 40; k++) { const s = sine(5000 + 100 * k, 6, FS, -46, k); for (let i = 0; i < x.length; i++) x[i] += s[i]; }
  const y = less(x, x);
  for (const f of [5000, 6300, 8900]) {
    const at = (z: Float32Array) => { let a = 0, b = 0; for (let i = 0; i < z.length; i++) { const w = (2 * Math.PI * f * i) / FS; a += z[i] * Math.cos(w); b += z[i] * Math.sin(w); } return db(Math.hypot(a, b) / z.length); };
    assert.ok(Math.abs(at(y) - at(x)) < 0.5, `${f} Hz: ${at(x).toFixed(1)} and ${at(y).toFixed(1)} dB`);
  }
});

test('only the top end is touched, and the same song is always read the same', () => {
  const s = findShimmer(badL, badR, FS), again = findShimmer(badL, badR, FS);
  assert.deepEqual(s.l.subarray(0, 9000), again.l.subarray(0, 9000));
  const N = 32768, plan = new FftPlan(N), re = Float64Array.from({ length: N }, (_, i) => s.l[60000 + i] * Math.sin((Math.PI * i) / N) ** 2), im = new Float64Array(N);
  plan.forward(re, im);
  let low = 0, all = 0;
  for (let k = 1; k < N / 2; k++) { const p = re[k] ** 2 + im[k] ** 2; all += p; if ((k * FS) / N < 4000) low += p; }
  assert.ok(10 * Math.log10(low / all) < -50, `${(10 * Math.log10(low / all)).toFixed(0)} dB of it is under 4 kHz`);
});

test('silence, a breath of a file, a song with no top end: nothing to find and nothing goes wrong', () => {
  const none = new Float32Array(FS);
  assert.ok(findShimmer(none, none, FS).l.every((v) => v === 0));
  assert.equal(measureShimmer(none, none, FS), null);
  assert.equal(findShimmer(new Float32Array(40), new Float32Array(40), FS).l.length, 40);
  assert.equal(measureShimmer(new Float32Array(0), new Float32Array(0), FS), null);
  const low = sine(200, 2, FS, -6);
  assert.equal(measureShimmer(low, low, FS), null);
  assert.ok(db(rms(findShimmer(low, low, FS).l)) < -90);
});

test('a long song is read in stretches that join without a seam', () => {
  // 40 s: three stretches of 16 s. The flicker is everywhere, so a seam would leave some behind.
  const x = pinkNoise(40, FS, -20, 8), y = flicker(x, 10, 3), z = less(y, y);
  const second = (t: number) => apart(z.subarray(t * FS, (t + 1) * FS), x.subarray(t * FS, (t + 1) * FS));
  const all = Array.from({ length: 38 }, (_, t) => second(t + 1)), mean = all.reduce((a, b) => a + b) / all.length;
  assert.ok(Math.max(...all) < 1.35 * mean, `worst second ${Math.max(...all).toFixed(2)} dB, mean ${mean.toFixed(2)}`);
});

test('Problems: a number on every song, a fix only where the shimmer is plain', () => {
  const d = { sideBassRelDb: -30, harshRelDb: -20, corrMean: 0.8, corrWorst: 0.5, deadChannel: null };
  const c = { cutoffHz: null, cutoffDropDb: 0, headSilenceSec: 0, tailSilenceSec: 0, startLevelDb: -90, endLevelDb: -90, abruptStart: false, abruptEnd: false, clippedRuns: 0, dcOffset: 0 };
  const sheet = (flick?: number | null) => deriveDiagnosis(d, 0, { ...c, flicker: flick }, 100);
  const row = (s: ReturnType<typeof sheet>) => s.checks.find((x) => x.id === 'shimmer');
  assert.equal(row(sheet(undefined)), undefined, 'not measured, not in the list');
  assert.deepEqual([row(sheet(null))!.detail, row(sheet(null))!.pass], ['There is no top end to judge', true]);
  const fine = row(sheet(0.44))!;
  assert.deepEqual([fine.spec, fine.pass, sheet(0.44).issues.length], ['None you would hear', true, 0]);
  assert.match(fine.detail, /^44% .* from 60% on you hear it$/);
  const bad = sheet(0.81);
  assert.equal(row(bad)!.pass, false);
  assert.deepEqual(bad.issues.map((i) => [i.id, i.fixLabel, i.recommended]), [['shimmer', 'Remove the shimmer', true]]);
  const now = { macros: { width: 1, smooth: 0 }, bassMono: false, balanceDb: 0, sourceFix: 'none' as const, airRestore: 0, deshimmer: 0, trimStartSec: 0, trimEndSec: 0, fadeInSec: 0, fadeOutSec: 0, rides: {} };
  assert.equal(fixApplied(bad.issues[0], now, 0), false);
  assert.equal(fixApplied(bad.issues[0], { ...now, deshimmer: 0.4 }, 0), true, 'the knob where you want it counts');
});
