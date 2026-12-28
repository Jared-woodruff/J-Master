// What Part by part measures along a song, what a knob does to it, and what it
// offers from the two: every suggestion has to be about something real, and
// the ride it lays has to do what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MasterChain } from '../src/audio/dsp/chain';
import { Biquad } from '../src/audio/dsp/biquad';
import { defaultParams, PRESETS, type MacroValues } from '../src/audio/dsp/params';
import { layShape, rideAt } from '../src/audio/dsp/ride';
import { measureLine, measureOver, measureTrack } from '../src/audio/analysis/measures';
import { rideTips, tipLaid, tipWhere } from '../src/audio/analysis/ride-tips';
import { rideEffect, rideFor, rideText } from '../src/lib/ride-view';
import { FS, pinkNoise } from './lib/signals';

const close = (v: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(v - want) <= tol, `${what}: ${v.toFixed(3)}, wanted ${want} ± ${tol}`);

const FLAT = PRESETS.find((p) => p.id === 'flat')!.macros;
const SEC = 60;

/** Pink noise with a side of its own; `shape` changes the last third. */
function bed(shape?: (l: Float32Array, r: Float32Array, from: number) => void): { l: Float32Array; r: Float32Array } {
  const m = pinkNoise(SEC, FS, -20, 3), s = pinkNoise(SEC, FS, -20, 4);
  const l = m.map((v, i) => 0.5 * (v + 0.4 * s[i])), r = m.map((v, i) => 0.5 * (v - 0.4 * s[i]));
  shape?.(l, r, 40 * FS);
  return { l, r };
}
const duller = (db: number) => (l: Float32Array, r: Float32Array, from: number) => {
  for (const x of [l, r]) {
    const f = new Biquad();
    f.setHighShelf(FS, 7500, -db, 0.9);
    for (let i = from; i < x.length; i++) x[i] = f.process(x[i]);
  }
};
const PARTS = [
  { startSec: 0, endSec: 10, label: 'LOW' }, { startSec: 10, endSec: 25, label: 'PEAK' },
  { startSec: 25, endSec: 40, label: 'PEAK' }, { startSec: 40, endSec: 60, label: 'PEAK' },
];
const lane = (level: (sec: number) => number) =>
  ({ stepSec: 0.5, values: Float32Array.from({ length: 2 * SEC + 1 }, (_, i) => level(i / 2)) });
const swell = lane((t) => (t < 10 ? -18 : -10));

test('the lines follow the song: top end, width and silence', () => {
  const { l, r } = bed((a, b, from) => {
    duller(6)(a, b, from);
    a.fill(0, 55 * FS); b.fill(0, 55 * FS);
  });
  const m = measureTrack(l, r, FS);
  assert.equal(m.mid.length, Math.ceil((SEC * FS) / Math.round(m.stepSec * FS)));
  const top = measureLine(m, 'top');
  const before = measureOver(m, 'top', 5, 35);
  close(measureOver(m, 'top', 42, 54) - before, -5.6, 0.7, 'six dB off the top is seen');
  close(top[20], before, 1.5, 'the line sits on its average');
  assert.ok(Number.isNaN(top[118]), 'silence has no balance');
  close(measureOver(m, 'width', 5, 35), 20 * Math.log10(0.4), 0.5, 'the side against the middle');
  // Out of phase is measured, not cancelled.
  const flipped = measureTrack(l, r.map((v) => -v), FS);
  close(measureOver(flipped, 'top', 5, 35), before, 0.01, 'one side upside down');
});

test('a turn of the knob moves its line by what the drawing says', () => {
  const { l, r } = bed();
  const src = measureTrack(l, r, FS);
  for (const [key, line, a, b] of [
    ['air', 'top', 0, 0.5], ['air', 'top', 0.2, 1], ['tone', 'tilt', 0, 0.4], ['tone', 'tilt', 0, -0.6],
    ['shape', 'presence', 0, 0.7], ['shape', 'presence', 0, -0.5], ['width', 'width', 1, 1.5],
  ] as const) {
    const effect = rideEffect(key, src, FS);
    const run = (v: number) => {
      const chain = new MasterChain(FS, 4096, { limiter: false });
      chain.setParams({ ...defaultParams(), ...FLAT, [key]: v, songLengthSec: SEC });
      chain.snapParams();
      const x = l.slice(), y = r.slice();
      for (let s = 0; s < x.length; s += 4096) chain.processBlock(x, y, s, Math.min(4096, x.length - s), s);
      return measureOver(measureTrack(x, y, FS), line, 5, 55);
    };
    close(run(b) - run(a), effect(b) - effect(a), key === 'width' ? 1.6 : 0.5, `${key} ${a} to ${b}`);
  }
});

test('the knob for a number of dB is the one that gives them', () => {
  const effect = rideEffect('air', null, FS);
  const v = rideFor(effect, 'air', 0.1, 1);
  close(effect(v) - effect(0.1), 1, 0.01, 'one dB more');
  assert.equal(rideFor(effect, 'air', 0.1, 99), 1, 'or the end of the knob');
  assert.equal(rideFor(effect, 'air', 0.1, -99), 0);
  assert.equal(rideText('air', 0.462), '+46');
  assert.equal(rideText('level', -1.8), '−1.8 dB');
  assert.equal(rideText('level', 0.01), '0.0 dB');
});

test('a peak that lost its top end gets Air, sized to what is missing', () => {
  const { l, r } = bed(duller(3));
  const m = measureTrack(l, r, FS);
  // (Noise is as wide in one part as in the next, which is a thing to say too: see below.)
  const tips = rideTips(PARTS, m, swell, FLAT, FS, false);
  assert.deepEqual(tips.map((t) => t.id), ['top']);
  const [t] = tips;
  assert.equal(t.name, 'The last loud part is dull');
  assert.match(t.found, /^The last loud part has \d\.\d dB less top end than the others$/);
  assert.equal(t.does, `Air ${rideText('air', t.offset)}`);
  assert.equal(tipWhere(t), '0:40 to 1:00');
  assert.ok(t.fault && t.offset > 0.3 && t.offset <= 0.7, `${t.offset}`);
  const laid = layShape('air', undefined, ...t.stretches[0], t.offset, t.rampSec, SEC)!;
  assert.ok(tipLaid(t, { air: laid }) && !tipLaid(t, {}));
  close(rideAt(laid, 40), t.offset, 1e-6, 'there on the downbeat');
  // And it brings back what it says it does.
  const run = (rides: object) => {
    const chain = new MasterChain(FS, 4096, { limiter: false });
    chain.setParams({ ...defaultParams(), ...FLAT, rides, songLengthSec: SEC });
    chain.snapParams();
    const x = l.slice(), y = r.slice();
    for (let s = 0; s < x.length; s += 4096) chain.processBlock(x, y, s, Math.min(4096, x.length - s), s);
    return measureTrack(x, y, FS);
  };
  const was = run({}), now = run({ air: laid });
  close(measureOver(now, 'top', 41, 59) - measureOver(was, 'top', 41, 59), t.gives!, 0.4, 'the lift in the last peak');
  close(measureOver(now, 'top', 11, 39) - measureOver(was, 'top', 11, 39), 0, 0.02, 'and nowhere else');
  // With the knob already well up there is less of it left to give.
  const up = rideTips(PARTS, m, swell, { ...FLAT, air: 0.8 } as MacroValues, FS).find((x) => x.id === 'top')!;
  assert.ok(up.offset <= 0.2 + 1e-9, `${up.offset}`);
});

test('a crash on the first beat is not what the part sounds like, wherever its start falls', () => {
  // A dark arrangement: most of its top end is the crash.
  const { l, r } = bed((a, b) => duller(15)(a, b, 0));
  const hit = pinkNoise(1, FS, -8, 9);
  const f = new Biquad();
  f.setHighpass(FS, 8000, 0.707);
  const crash = hit.map((v, i) => f.process(v) * Math.exp(-i / (0.25 * FS)));
  for (const late of [0, 0.05, 0.2, 0.35, 0.45, 0.49]) {
    // Each peak starts somewhere else between two steps of the measurement.
    const parts = PARTS.map((s, i) => ({ ...s, startSec: s.startSec + (i === 2 ? late : 0), endSec: s.endSec + (i === 1 ? late : 0) }));
    const x = l.slice(), y = r.slice();
    for (const s of parts.slice(1)) crash.forEach((v, i) => { const at = Math.round(s.startSec * FS) + i; x[at] += v; y[at] += v; });
    const tips = rideTips(parts, measureTrack(x, y, FS), swell, FLAT, FS, false);
    assert.deepEqual(tips.map((t) => t.name), [], `the second peak ${late} s late`);
  }
});

test('loudness: a last peak that came out quieter, and quiet parts that are not', () => {
  const m = measureTrack(...Object.values(bed()) as [Float32Array, Float32Array], FS);
  const quiet = rideTips(PARTS, m, lane((t) => (t < 10 ? -18 : t < 40 ? -10 : -11.6)), FLAT, FS, false);
  assert.deepEqual(quiet.map((t) => [t.id, t.key, t.offset]), [['lift', 'level', 1.6]]);
  const flat = rideTips(PARTS, m, lane((t) => (t < 10 ? -11 : -10)), FLAT, FS).find((t) => t.id === 'contrast')!;
  assert.equal(flat.offset, -2);
  assert.equal(flat.fault, false, 'an idea, not a fault');
  assert.deepEqual(flat.stretches, [[0, 10]]);
});

test('peaks in a row are ridden as one stretch', () => {
  const m = measureTrack(...Object.values(bed()) as [Float32Array, Float32Array], FS);
  const wide = rideTips(PARTS, m, swell, FLAT, FS, true).find((t) => t.id === 'wide')!;
  assert.deepEqual(wide.stretches, [[10, 60]]);
  assert.ok(!rideTips(PARTS, m, swell, FLAT, FS, false).some((t) => t.id === 'wide'), 'never on an unsteady image');
});

test('a song that is even, one with a single peak, and one too short: nothing to say', () => {
  const { l, r } = bed();
  // The image opens up where it gets loud.
  for (let i = 10 * FS; i < l.length; i++) { const m = (l[i] + r[i]) / 2, s = ((l[i] - r[i]) / 2) * 1.3; l[i] = m + s; r[i] = m - s; }
  const m = measureTrack(l, r, FS);
  assert.deepEqual(rideTips(PARTS, m, swell, FLAT, FS), []);
  assert.deepEqual(rideTips([PARTS[0], PARTS[3]], m, swell, FLAT, FS).filter((t) => t.fault), []);
  assert.deepEqual(rideTips([], m, swell, FLAT, FS), []);
  assert.deepEqual(rideTips(PARTS, null, swell, FLAT, FS), []);
  const blip = measureTrack(new Float32Array(100), new Float32Array(100), FS);
  assert.deepEqual(rideTips([{ startSec: 0, endSec: 0.002, label: 'PEAK' }], blip, null, FLAT, FS), []);
});
