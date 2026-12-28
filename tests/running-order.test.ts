// The running order: what a song feels like, and the order an album is
// given from that. Every property here has to hold for any set of songs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestOrder, orderCost, energyArc, songFeel, type OrderSong } from '../src/lib/running-order';
import type { Measures } from '../src/audio/analysis/measures';

const song = (lufs: number, bpm: number, tiltDb: number, openDb = -2, closeDb = -3): OrderSong =>
  ({ lufs, feel: { bpm, tiltDb, openDb, closeDb } });

/** The same made-up songs every time. */
function made(n: number, seed = 7): OrderSong[] {
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  return Array.from({ length: n }, () => song(-16 + 8 * rnd(), Math.round(70 + 80 * rnd()), -22 + 12 * rnd(), -20 * rnd(), -25 * rnd()));
}

const POP = [
  song(-9.2, 128, -14, -1, -4), song(-10.1, 124, -15, -6, -2), song(-14.8, 72, -21, -12, -18), song(-9.0, 140, -12, -1, -1),
  song(-11.5, 96, -17, -3, -8), song(-10.4, 128, -14, -2, -3), song(-13.0, 84, -19, -9, -12), song(-9.8, 110, -13, 0, -6),
  song(-12.0, 100, -18, -4, -20), song(-10.0, 126, -16, -1, -2),
];
const from = (songs: OrderSong[]) => suggestOrder(songs).map((p) => p.from);

test('every song is in the order once, whatever the size of the album', () => {
  for (const n of [1, 2, 3, 4, 5, 8, 14, 15, 22, 30, 99]) {
    const order = from(made(n));
    assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), `${n} songs`);
  }
  assert.deepEqual(suggestOrder([]), []);
});

test('a tempo that may be read twice as fast as it is felt is not held against a song', () => {
  // Two songs alike but for the count: the further up, the less it says.
  const [house, twice, ballad] = [128, 158, 79].map((bpm) => suggestOrder([song(-10, 128, -15), song(-10, bpm, -15), song(-10, 79, -15)])
    .find((p) => p.from === 1)!.energy);
  assert.ok(twice < house + 0.03 && twice > ballad, `${ballad} < ${twice} < ${house}`);
  // And what is said of two songs holds however they were counted.
  let said = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const songs = made(12, seed).map((s, i) => (i % 3 ? s : { ...s, feel: { ...s.feel!, bpm: s.feel!.bpm + 50 } }));
    const picks = suggestOrder(songs);
    const counts = (p: number) => { const b = songs[picks[p].from].feel!.bpm; return b > 135 ? [b, b / 2] : [b]; };
    if (counts(0).length > 1) assert.doesNotMatch(picks[0].reason, /fast/);
    picks.forEach(({ reason }, p) => {
      const m = /^(Faster|Slower) than/.exec(reason);
      if (!m) return;
      said++;
      for (const a of counts(p)) for (const b of counts(p - 1)) assert.ok(m[1] === 'Faster' ? a > b : a < b, `seed ${seed}: ${a} is not ${reason} (${b})`);
    });
  }
  assert.ok(said > 20, `${said} said`);
});

test('the same songs get the same order every time', () => {
  for (const n of [2, 7, 14, 24]) assert.deepEqual(suggestOrder(made(n)), suggestOrder(made(n)));
});

test('it opens strong but not at the top, and ends on the song that ends', () => {
  const picks = suggestOrder(POP);
  const energies = picks.map((p) => p.energy);
  assert.ok(energies[0] > 0.6, `opens at ${energies[0]}`);
  assert.ok(energies[0] < Math.max(...energies), 'the opener leaves something to come');
  assert.equal(picks.at(-1)!.from, 2, 'the slow one that fades away');
  // A breath in the first half, the peak in the second.
  const peak = energies.indexOf(Math.max(...energies));
  assert.ok(peak >= 5 && peak <= 8, `peaks at ${peak + 1}`);
  assert.ok(Math.min(...energies.slice(1, 5)) < 0.35, 'nothing to breathe in');
});

test('for three songs or more the most driven one never opens', () => {
  for (let seed = 1; seed <= 40; seed++) {
    for (const n of [3, 5, 9, 14, 18]) {
      const picks = suggestOrder(made(n, seed));
      const top = Math.max(...picks.map((p) => p.energy));
      assert.ok(picks[0].energy < top, `seed ${seed}, ${n} songs`);
    }
  }
});

test('no two songs of the same pace side by side where that can be helped', () => {
  // Four paces, two songs of each: there is always a way round.
  const songs = [128, 128, 96, 96, 110, 110, 74, 74].map((bpm, i) => song(-11 + (i % 3) * 0.4, bpm, -15 + i * 0.9));
  const order = from(songs);
  for (let i = 0; i + 1 < order.length; i++) {
    assert.notEqual(songs[order[i]].feel!.bpm, songs[order[i + 1]].feel!.bpm, `${i + 1} and ${i + 2}`);
  }
});

test('nor two of the same colour', () => {
  const songs = [-12, -12, -18, -18, -15, -15].map((tilt, i) => song(-11, 90 + i * 9, tilt));
  const order = from(songs);
  for (let i = 0; i + 1 < order.length; i++) {
    assert.notEqual(songs[order[i]].feel!.tiltDb, songs[order[i + 1]].feel!.tiltDb, `${i + 1} and ${i + 2}`);
  }
});

test('two songs: the strong one first, the one that fades last', () => {
  assert.deepEqual(from([song(-14, 70, -20, -10, -20), song(-9, 128, -12)]), [1, 0]);
  assert.deepEqual(from([song(-9, 128, -12), song(-14, 70, -20, -10, -20)]), [0, 1]);
});

test('songs that are all alike stay where they are', () => {
  for (const n of [2, 6, 14, 20]) {
    assert.deepEqual(from(Array.from({ length: n }, () => song(-11, 120, -15))), Array.from({ length: n }, (_, i) => i));
  }
});

test('nothing beats the order given to a small album', () => {
  // Every order of six songs, weighed one by one.
  const songs = made(6, 3);
  const best = orderCost(songs, from(songs));
  const walk = (left: number[], done: number[]): void => {
    if (left.length === 0) { assert.ok(orderCost(songs, done) >= best - 1e-9, done.join(' ')); return; }
    left.forEach((s, i) => walk([...left.slice(0, i), ...left.slice(i + 1)], [...done, s]));
  };
  walk([0, 1, 2, 3, 4, 5], []);
});

test('the search used for a long album comes close to the best there is', () => {
  let worst = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const songs = made(13, seed);
    const exact = orderCost(songs, from(songs));
    const found = orderCost(songs, suggestOrder(songs, 2).map((p) => p.from));
    assert.ok(found >= exact - 1e-9);
    worst = Math.max(worst, found - exact);
  }
  // A single pair of songs at the same pace costs 0.5.
  assert.ok(worst < 0.25, `off by ${worst.toFixed(3)}`);
});

test('a song nobody could measure stays about where it was put', () => {
  for (const at of [0, 4, 9]) {
    const songs: OrderSong[] = [...POP.slice(0, at), {}, ...POP.slice(at)];
    const picks = suggestOrder(songs);
    const place = picks.findIndex((p) => p.from === at);
    assert.ok(Math.abs(place - at) <= 3, `from ${at + 1} to ${place + 1}`);
    if (place > 0 && place < picks.length - 1) assert.match(picks[place].reason, /^Not measured/);
  }
  // None of them measured: the order there is.
  assert.deepEqual(from([{}, {}, {}, {}]), [0, 1, 2, 3]);
});

test('songs without a pulse, and silence, are taken in their stride', () => {
  const songs = [song(-Infinity, 0, 0, -40, -40), song(-70, 0, -20), ...POP.slice(0, 5)];
  const picks = suggestOrder(songs);
  assert.equal(new Set(picks.map((p) => p.from)).size, songs.length);
  for (const p of picks) assert.ok(Number.isFinite(p.energy) && p.energy >= 0 && p.energy <= 1, String(p.energy));
});

test('every song says why, and names only songs before it', () => {
  for (const n of [2, 3, 8, 14, 20]) {
    const picks = suggestOrder(made(n));
    picks.forEach((p, i) => {
      assert.ok(p.reason.length > 0 && p.reason.length <= 48, `${p.reason.length}: ${p.reason}`);
      assert.ok(!/undefined|NaN|[\u2013\u2014]/.test(p.reason), p.reason);
      const named = /\btrack (\d+)$/.exec(p.reason);
      if (named) assert.equal(Number(named[1]), i, `${i + 1} speaks of the song before it`);
    });
    assert.match(picks[0].reason, /^Opens the album: /);
    assert.match(picks.at(-1)!.reason, /^Closes the album/);
    assert.ok(picks.filter((p) => p.reason === 'The high point of the album').length <= 1);
  }
  assert.match(suggestOrder(POP).at(-1)!.reason, /it fades away/);
  assert.match(suggestOrder(POP)[0].reason, /fast and bright/);
});

test('the arc: one peak, late; a quiet end; two breaths on a long record', () => {
  for (let n = 3; n <= 40; n++) {
    const arc = energyArc(n);
    assert.equal(arc.length, n);
    for (const v of arc) assert.ok(v >= 0.1 && v <= 1, `${n}: ${arc}`);
    const peak = arc.indexOf(1);
    assert.equal(arc.lastIndexOf(1), peak);
    if (n > 3) assert.ok(peak / (n - 1) >= 0.55 && peak / (n - 1) <= 0.85, `${n} songs peak at ${peak + 1}`);
    assert.equal(arc[n - 1], 0.1);
  }
  const breaths = (n: number) => energyArc(n).filter((v, i, a) => i > 0 && i < n - 1 && v < a[i - 1] && v < a[i + 1]).length;
  assert.equal(breaths(10), 1);
  assert.equal(breaths(16), 2);
});

test('a song’s feel: its tone, and how far its ends sit under the whole', () => {
  // Forty seconds in half-second steps: loud, with a soft start and a fade.
  const n = 80;
  const flat = (v: number) => new Array<number>(n).fill(v);
  const mid = flat(1);
  for (let i = 0; i < 16; i++) { mid[i] = 0.1; mid[n - 1 - i] = 0.001; }
  const at = (high: number): Measures => ({ stepSec: 0.5, mid, side: flat(0), bands: [flat(0.5), flat(0.3), flat(0.2), flat(high), flat(high / 4)] });
  const feel = songFeel(120.004, at(0.02), 40);
  assert.ok(feel);
  assert.equal(feel.bpm, 120);
  assert.ok(feel.openDb < -7 && feel.openDb > -12, `${feel.openDb} dB in`);
  assert.ok(feel.closeDb < -25, `${feel.closeDb} dB out`);
  assert.ok(songFeel(120, at(0.2), 40)!.tiltDb > feel.tiltDb + 2, 'more top end reads as brighter');
  assert.equal(songFeel(0, at(0.02), 40)!.bpm, 0);
  assert.equal(songFeel(120, null, 40), null);
  assert.equal(songFeel(120, { ...at(0.02), mid: flat(0) }, 40), null, 'silence has no feel');
});
