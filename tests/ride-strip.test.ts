// The ride strip's arithmetic: the line it draws, the scale it chooses,
// and what a pointer does to a lane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MEASURE_BANDS, type Measures } from '../src/audio/analysis/measures';
import { addPoint, dropPoint, groundAt, lineAt, movePoint, pointUnder, rideLift, roomFor, stripLine, stripRange } from '../src/lib/ride-strip';
import { rideEffect } from '../src/lib/ride-view';
import { rideAt, rideMoves } from '../src/audio/dsp/ride';

const close = (v: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(v - want) <= tol, `${what}: ${v}, wanted ${want} ± ${tol}`);

const steps = 200;
const measures: Measures = {
  stepSec: 0.5,
  bands: MEASURE_BANDS.map((_, b) => Array.from({ length: steps }, (_x, i) => (i >= 190 ? 0 : (b === 4 && i >= 100 ? 0.5 : 1) * [4, 2, 1, 0.3, 0.08][b]))),
  mid: Array.from({ length: steps }, (_, i) => (i >= 190 ? 0 : 1)), side: Array.from({ length: steps }, (_, i) => (i >= 190 ? 0 : 0.1)),
};
const loud = { stepSec: 0.5, values: Float32Array.from({ length: 201 }, (_, i) => (i < 20 ? -45 : i < 190 ? -12 : -70)) };

test('the line is the song’s own, gaps and all', () => {
  const top = stripLine('air', measures, loud)!;
  close(lineAt(top, 20) - lineAt(top, 70), 3, 0.05, 'half the top end is three dB');
  assert.ok(Number.isNaN(lineAt(top, 99)), 'silence has no balance');
  close(top.hi - top.lo, 3, 0.05, 'from where it mostly runs to where it mostly runs');
  const lv = stripLine('level', measures, loud)!;
  close(lineAt(lv, 50), -12, 1e-6, 'loudness as measured');
  assert.ok(Number.isNaN(lineAt(lv, 99.5)));
  close(lv.lo, -24, 1e-6, 'a quiet intro runs along the floor of the scale');
  assert.equal(stripLine('air', null, loud), null, 'not measured yet');
  assert.equal(stripLine('level', measures, null), null);
});

test('the scale holds the line and what the ride does to it, and is never cramped', () => {
  const effect = rideEffect('air', measures, 48000);
  const line = stripLine('air', measures, loud)!;
  const [lo, hi] = stripRange(line, effect, 'air', 0, []);
  assert.ok(hi - lo >= 8 && lo < line.lo && hi > line.hi);
  const [lo2, hi2] = stripRange(line, effect, 'air', 0, [[0, 1, 90, 1]]);
  assert.ok(lo2 <= lo + 1e-9 || lo2 < line.lo, 'the song’s own line stays in sight');
  assert.ok(hi2 >= line.hi + rideLift(effect, 'air', 0, 1) + 1, `${hi2}`);
  assert.deepEqual(stripRange(null, (v) => v, 'level', 0, []), [-5.2, 5.2]);
  // A knob already at its end has nothing more to show.
  close(rideLift(effect, 'air', 1, 0.5), 0, 1e-9, 'past the end');
});

test('a crash does not set the scale: the song stays in sight, and the crash runs along the ceiling', () => {
  // Ten times the top end for two seconds, where the second part begins.
  const crash: Measures = { ...measures, bands: measures.bands.map((b, k) => (k === 4 ? b.map((e, i) => (i >= 100 && i < 104 ? e * 10 : e)) : b)) };
  const calm = stripLine('air', measures, loud)!, line = stripLine('air', crash, loud)!;
  assert.ok(lineAt(line, 50.5) > lineAt(line, 20) + 4, 'the crash is there');
  assert.ok(line.hi <= calm.hi + 3 + 1e-6, `${line.hi} over ${calm.hi}`);
  for (const sec of [20, 45, 60, 90]) {
    assert.ok(lineAt(line, sec) >= line.lo - 1e-6 && lineAt(line, sec) <= line.hi + 1e-6, `${sec} s is on the scale`);
    close(groundAt(line, sec), lineAt(line, sec), 1e-9, `${sec} s is drawn where it is`);
  }
  assert.equal(groundAt(line, 50.5), line.hi);
  // A part that stays up there is the song, not a crash.
  const bright: Measures = { ...measures, bands: measures.bands.map((b, k) => (k === 4 ? b.map((e, i) => (i >= 100 && i < 130 ? e * 10 : e)) : b)) };
  close(stripLine('air', bright, loud)!.hi, lineAt(stripLine('air', bright, loud)!, 57), 0.3, 'its level is the top of the scale');
});

test('where the song leaves the scale, a ride is drawn and dragged from the scale’s edge', () => {
  // No top end at all until 30 s.
  const late: Measures = { ...measures, bands: measures.bands.map((b, k) => (k === 4 ? b.map((e, i) => (i < 60 ? e * 1e-3 : e)) : b)) };
  const line = stripLine('air', late, loud)!, effect = rideEffect('air', late, 48000);
  assert.ok(lineAt(line, 10) < line.lo - 10, 'far under it');
  assert.equal(groundAt(line, 10), line.lo);
  assert.equal(groundAt(line, 99), line.mid, 'silence runs along the middle');
  assert.ok(line.mid >= line.lo && line.mid <= line.hi);
  assert.equal(groundAt(null, 10), 0);
  // The scale has room for the ride there, without opening all the way down to the song.
  const [lo, hi] = stripRange(line, effect, 'air', 0, [[5, 1, 20, 1]]);
  const [lo0, hi0] = stripRange(line, effect, 'air', 0, []);
  assert.ok(lo >= lo0 - 1e-9 && hi >= hi0 - 1e-9);
  assert.ok(line.lo + rideLift(effect, 'air', 0, 1) + 1 <= hi);
});

test('points: found under the pointer, moved between their neighbours, added on the line, taken off', () => {
  const lane = [10, 0, 20, 0.5, 30, 0];
  const xOf = (s: number) => s * 10, yOf = (i: number) => 100 - lane[i + 1] * 100;
  assert.equal(pointUnder(lane, 203, 52, xOf, yOf), 2);
  assert.equal(pointUnder(lane, 215, 52, xOf, yOf), null);
  assert.equal(pointUnder(undefined, 0, 0, xOf, yOf), null);
  assert.deepEqual(movePoint('air', lane, 2, 12, 0.7, 60), [10, 0, 12, 0.7, 30, 0]);
  assert.deepEqual(movePoint('air', lane, 2, 45, 9, 60), [10, 0, 29.995, 1, 30, 0], 'held by its neighbour and the knob');
  assert.deepEqual(movePoint('air', lane, 4, 99, 0, 60), [10, 0, 20, 0.5, 60, 0], 'and by the end of the song');
  const { lane: more, at } = addPoint(lane, 15);
  assert.equal(at, 2);
  for (const t of [5, 12, 15, 18, 25, 40]) close(rideAt(more, t), rideAt(lane, t), 1e-4, `${t} s is as it was`);
  assert.deepEqual(dropPoint(more, at), lane);
  assert.equal(dropPoint([5, 1], 0), undefined);
  assert.deepEqual(addPoint(undefined, 7), { lane: [7, 0], at: 0 });
  assert.equal(rideMoves([7, 0]), false, 'a point at nothing turns nothing');
  assert.equal(rideMoves(lane), true);
  assert.equal(rideMoves(undefined), false);
});

test('an offset is held to what the knob has left', () => {
  close(roomFor('air', 0.7, 0.5), 0.3, 1e-9, 'up');
  close(roomFor('air', 0.7, -0.9), -0.7, 1e-9, 'down');
  close(roomFor('level', 0, 9), 6, 1e-9, 'Volume');
});
