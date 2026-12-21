// What the console draws has to be what the console does: the tone curve
// against the chain itself, and the average spectrum against known tones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MasterChain } from '../src/audio/dsp/chain';
import { defaultParams, type AdvEqBand, type ChainParams } from '../src/audio/dsp/params';
import { averageSpectrumDb } from '../src/audio/analysis/average-spectrum';
import { logFreqs, toneCurves } from '../src/lib/tone-curve';
import { FS, sine, toneDb } from './lib/signals';

const FREQS = [60, 125, 260, 520, 1100, 2300, 4700, 9500, 14000];

/** What the chain does to each of FREQS, in dB, for a quiet mid or side signal. */
function measured(params: Partial<ChainParams>, side: boolean): number[] {
  const run = (p: Partial<ChainParams>): Float32Array => {
    const l = new Float32Array(FS * 2);
    for (const f of FREQS) { const s = sine(f, 2, FS, -50, f); for (let i = 0; i < l.length; i++) l[i] += s[i]; }
    const r = side ? l.map((v) => -v) : l.slice();
    const chain = new MasterChain(FS, 512, { limiter: false });
    chain.setParams({ ...defaultParams(), songLengthSec: 2, ...p });
    chain.snapParams();
    for (let s = 0; s < l.length; s += 512) chain.processBlock(l, r, s, Math.min(512, l.length - s), s);
    return l.subarray(FS);
  };
  const flat = run({}), shaped = run(params);
  return FREQS.map((f) => toneDb(shaped, f, FS) - toneDb(flat, f, FS));
}

const band = (over: Partial<AdvEqBand>, base: AdvEqBand): AdvEqBand => ({ ...base, on: true, ...over });

test('the tone curve is the response of the chain, mid and side', () => {
  const base = defaultParams();
  const advEq = base.advEq.map((b, i) => (
    i === 1 ? band({ type: 'peak', gainDb: -4, freq: 300, q: 1.2, ch: 'side' }, b)
    : i === 3 ? band({ type: 'peak', gainDb: 3, freq: 2500, q: 0.9 }, b)
    : b));
  const matchEqGains = base.matchEqGains.map((_, i) => (i % 3 === 0 ? 1.5 : i % 3 === 1 ? -1 : 0));
  const dials = { tone: 0.5, shape: -0.6, air: 0.7 };
  const params = { ...dials, advEq, matchEqGains };
  const freqs = Float32Array.from(FREQS);
  const drawn = toneCurves({ ...dials, advEq, matchEqGains }, freqs, FS);
  assert.equal(drawn.split, true, 'a side-only band splits the curve');
  for (const [name, want, side] of [['mid', drawn.mid, false], ['side', drawn.side, true]] as const) {
    measured(params, side).forEach((db, i) => {
      assert.ok(Math.abs(db - want[i]) < 0.1, `${name} at ${FREQS[i]} Hz: the chain does ${db.toFixed(2)} dB, the curve says ${want[i].toFixed(2)}`);
    });
  }
});

test('a console at rest draws a flat line', () => {
  const p = defaultParams();
  const c = toneCurves({ tone: 0, shape: 0, air: 0, advEq: p.advEq, matchEqGains: p.matchEqGains.map(() => 0) }, logFreqs(64, 20, 20000), FS);
  assert.equal(c.split, false);
  assert.ok(c.mid.every((v) => Math.abs(v) < 1e-6) && c.side.every((v) => Math.abs(v) < 1e-6));
});

test('the average spectrum reads a tone where an analyser would', () => {
  const size = 8192;
  const k = 171;
  const tone = sine((k * FS) / size, 4, FS, -12);
  const db = averageSpectrumDb(tone, tone, size);
  assert.equal(db.length, size / 2);
  assert.equal(db.indexOf(Math.max(...db)), k);
  // Half the amplitude in the positive bin, times the Blackman window's mean.
  assert.ok(Math.abs(db[k] - (-12 + 20 * Math.log10(0.21))) < 0.1, `${db[k]}`);
  // Opposite sides cancel in the mono fold; a clip shorter than the window still reads.
  const flipped = averageSpectrumDb(tone, tone.map((v) => -v), size);
  assert.ok(Math.max(...flipped) < -130);
  const short = averageSpectrumDb(tone.subarray(0, 3000), tone.subarray(0, 3000), size);
  assert.ok(short.every(Number.isFinite) && Math.max(...short) > -60);
});
