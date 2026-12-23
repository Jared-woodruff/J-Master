// What a voice or a guitar recorded in a room goes through to sit in a song.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lowEdge, oneSound, sitIn } from '../src/audio/dsp/sit';
import { measureIntegratedLufs } from '../src/audio/dsp/loudness';
import { FS, linToDb, peakDb, pinkNoise, rmsDb, rng, sine, toneDb } from './lib/signals';

/** Notes of `sec` seconds at `hz`, `gap` seconds apart, each at its own level. */
function phrases(hz: number, sec: number, gap: number, levels: number[], partials = 10): Float32Array {
  const out = new Float32Array(Math.round((sec + gap) * levels.length * FS));
  levels.forEach((db, k) => {
    const at = Math.round((k * (sec + gap) + gap / 2) * FS), n = Math.round(sec * FS), a = Math.pow(10, db / 20);
    for (let i = 0; i < n; i++) {
      const t = i / FS;
      const env = Math.min(1, t / 0.02, (sec - t) / 0.05);
      let v = 0;
      for (let h = 1; h <= partials; h++) v += Math.sin(2 * Math.PI * hz * h * t + h * h) / h;
      out[at + i] += a * env * v * 0.5;
    }
  });
  return out;
}
const plus = (...x: Float32Array[]) => x[0].map((_, i) => x.reduce((s, y) => s + (y[i] ?? 0), 0));
const noise = (n: number, db: number, seed = 5): Float32Array => {
  const r = rng(seed), a = Math.pow(10, db / 20) * Math.sqrt(3);
  return Float32Array.from({ length: n }, () => a * (r() * 2 - 1));
};

test('one microphone is one sound, whichever socket it is in', () => {
  const v = sine(200, 1, FS, -12), none = new Float32Array(FS);
  assert.equal(oneSound(v, none).r, oneSound(v, none).l);
  assert.deepEqual(oneSound(none, v).l, v);
  const hum = noise(FS, -80);
  assert.equal(oneSound(v, hum).l, v, 'an open socket’s hiss is not a side');
  const both = oneSound(v, new Float32Array(v));
  assert.equal(both.l, both.r);
  // Two microphones in front of a guitar stay two.
  const two = oneSound(v, sine(200, 1, FS, -12, 1.4));
  assert.notEqual(two.l, two.r);
});

test('the rumble under a voice goes, a bass guitar’s lowest string stays', () => {
  const voice = phrases(180, 1.2, 0.5, [-18, -18, -18]);
  assert.equal(lowEdge(voice, voice, FS), 90);
  const bass = phrases(41.2, 1.2, 0.3, [-14, -14, -14], 5);
  assert.equal(lowEdge(bass, bass, FS), 28);
  const guitar = phrases(82.4, 1.2, 0.3, [-14, -14, -14], 6);
  assert.equal(lowEdge(guitar, guitar, FS), 60);
  // A lorry outside doesn't make a bass of a voice: it is heard between the words as well.
  const rumble = sine(35, voice.length / FS, FS, -34);
  const out = sitIn(plus(voice, rumble), plus(voice, rumble), FS, { room: 0, songLufs: -14 });
  const dry = sitIn(voice, voice, FS, { room: 0, songLufs: -14, raw: true });
  const kept = toneDb(out.l, 180) - toneDb(dry.l, 180), gone = toneDb(out.l, 35) - (toneDb(rumble, 35) + dry.gainDb);
  assert.ok(gone < kept - 25, `the rumble went down by ${gone.toFixed(1)} dB, the voice by ${kept.toFixed(1)}`);
  const low = sitIn(bass, bass, FS, { room: 0, songLufs: -14 }), was = sitIn(bass, bass, FS, { room: 0, songLufs: -14, raw: true });
  const by = (hz: number) => toneDb(low.l, hz) - toneDb(was.l, hz);
  assert.ok(Math.abs(by(41.2) - by(82.4)) < 2, 'the low string is still under its overtones');
});

test('a quiet recording comes up to the song, a little under it', () => {
  for (const db of [-50, -30, -9]) {
    const v = phrases(190, 1.5, 0.4, [db, db, db, db]);
    const { l, r } = sitIn(v, v, FS, { room: 0, songLufs: -12 });
    const lufs = measureIntegratedLufs(l, r, FS);
    assert.ok(Math.abs(lufs - -17) < 0.5, `recorded at ${db} dB it sits at ${lufs.toFixed(1)} LUFS`);
  }
  // Nothing was sung: the hiss of the empty room is not made into something.
  const empty = noise(FS * 3, -75);
  assert.equal(sitIn(empty, empty, FS, { room: 0, songLufs: -12 }).gainDb, 0);
  const own = phrases(190, 1.5, 0.4, [-20, -20]);
  assert.equal(sitIn(own, own, FS, { room: 0, songLufs: null, raw: true }).gainDb, 0);
});

test('loud and soft words come closer, and the hiss between them goes down', () => {
  const levels = [-14, -26, -14, -26, -14, -26];
  const v = phrases(200, 1.4, 0.8, levels), hiss = noise(v.length, -62);
  const { l, gainDb } = sitIn(plus(v, hiss), plus(v, hiss), FS, { room: 0, songLufs: -14 });
  const part = (x: Float32Array, k: number) => rmsDb(x, Math.round((k * 2.2 + 0.7) * FS), Math.round((k * 2.2 + 1.6) * FS));
  const before = part(v, 0) - part(v, 1), after = part(l, 0) - part(l, 1);
  assert.ok(before > 11.5 && after < before - 4, `${before.toFixed(1)} dB apart became ${after.toFixed(1)}`);
  assert.ok(after > 2, 'it still breathes');
  // In the gaps: the hiss, against what the level alone would have made of it.
  const gap = rmsDb(l, Math.round(2.15 * FS), Math.round(2.45 * FS));
  assert.ok(gap < -62 + gainDb - 7, `the hiss stands at ${gap.toFixed(1)} dB, not ${(-62 + gainDb).toFixed(1)}`);
});

test('the first sound of a word is not swallowed by the gate that shuts before it', () => {
  // Clicks out of silence and hiss: a consonant is little more than that.
  const n = FS * 6, v = new Float32Array(n), r = rng(2);
  for (let k = 0; k < 10; k++) for (let i = 0; i < 0.05 * FS; i++) v[Math.round((0.4 + k * 0.55) * FS) + i] = 0.3 * (r() * 2 - 1) * Math.exp(-i / 900);
  const x = plus(v, noise(n, -66, 9));
  const wet = sitIn(x, x, FS, { room: 0, songLufs: -16 }), dry = sitIn(x, x, FS, { room: 0, songLufs: -16, raw: true });
  for (let k = 1; k < 10; k++) {
    const a = Math.round((0.4 + k * 0.55) * FS);
    const got = rmsDb(wet.l, a, a + 240) - rmsDb(dry.l, a, a + 240), rest = rmsDb(wet.l, a + 240, a + 1400) - rmsDb(dry.l, a + 240, a + 1400);
    assert.ok(got > rest - 3, `the start of click ${k} is ${(rest - got).toFixed(1)} dB down on the rest of it`);
  }
});

test('a room is around it, and not through it', () => {
  const v = phrases(220, 0.5, 1.5, [-16, -16]);
  const dry = sitIn(v, v, FS, { room: 0, songLufs: -14 });
  let last = -Infinity;
  for (const room of [0.25, 0.6, 1]) {
    const wet = sitIn(v, v, FS, { room, songLufs: -14 });
    assert.ok(wet.l.length > v.length, 'it rings on after the last word');
    // Between the phrases only the room is left. More of the knob is more of it.
    const from = Math.round(1.36 * FS), tail = linToDb(Math.hypot(Math.pow(10, rmsDb(wet.l, from, from + 9600) / 20), Math.pow(10, rmsDb(wet.r, from, from + 9600) / 20)) / Math.SQRT2);
    assert.ok(tail > last + 3, `room ${room}: ${tail.toFixed(1)} dB`);
    last = tail;
    const under = tail - rmsDb(dry.l, Math.round(0.8 * FS), Math.round(1.2 * FS));
    assert.ok(under < -10 && under > -55, `room ${room} stands ${under.toFixed(1)} dB under the voice`);
    // Another room on each side.
    let lr = 0, ll = 0, rr = 0;
    for (let i = from; i < from + 9600; i++) { lr += wet.l[i] * wet.r[i]; ll += wet.l[i] ** 2; rr += wet.r[i] ** 2; }
    assert.ok(Math.abs(lr / Math.sqrt(ll * rr)) < 0.6);
    // It dies away: nothing left at the end.
    assert.ok(peakDb(wet.l, wet.l.length - 480) < last - 20);
  }
});

test('it begins and ends on silence, and raw is what was recorded', () => {
  const x = pinkNoise(2, FS, -20, 3);
  const { l } = sitIn(x, x, FS, { room: 0, songLufs: -14 });
  assert.ok(Math.abs(l[0]) < 1e-6 && Math.abs(l[l.length - 1]) < 1e-3);
  const raw = sitIn(x, x, FS, { room: 1, songLufs: -14, raw: true });
  const g = Math.pow(10, raw.gainDb / 20);
  for (let i = 1000; i < x.length - 1000; i += 97) assert.ok(Math.abs(raw.l[i] - g * x[i]) < 1e-5);
  assert.equal(raw.l.length, x.length);
});
