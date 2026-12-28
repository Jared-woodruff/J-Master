// The desk: its arithmetic, what a file's name says it is, stems laid
// over the song they are of, a recording cut to the song it was sung to, and
// a zip read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asVersion, cleanDesk, cleanFaders, cutRecording, deskLost, deskMix, deskSummary, isPartName, lookLikeStems, lostText, nextTakeNumber, punchIn, readStemNames, versionName, versionOf, withFader,
  type DeskStem,
} from '../src/lib/desk';
import { unzip, zipEntries } from '../src/lib/unzip';
import { zipOf } from './lib/zip';
import { mixdown, mixFor, packLayer, sameSound, soundMark, type Layer } from '../src/audio/layers';
import { LANE_SPB, findLag, fitStems, laneWave, restWave } from '../src/audio/analysis/stem-fit';
import { FS, pinkNoise, rmsDb, song, type Stereo } from './lib/signals';

const stem = (id: number, name: string, kind: DeskStem['kind'] = 'part'): DeskStem =>
  ({ id: `stem:${id}`, name, kind, file: `${name}.wav`, path: null });

// ── the faders ──────────────────────────────────────────────────────────
test('faders at 0 ask for nothing: the file itself plays', () => {
  const stems = [stem(1, 'Vocals', 'vocal'), stem(2, 'Drums')];
  assert.equal(deskMix(stems, [], {}), null);
  assert.equal(mixFor({ deshimmer: 0, mix: deskMix(stems, [], {}) }), null);
  // Moved and put back, it is as if it had never moved.
  const back = withFader(withFader({}, 'stem:1', { db: 3 }), 'stem:1', { db: 0 });
  assert.deepEqual(back, {});
  assert.deepEqual(withFader(withFader({}, 'stem:1', { mute: true }), 'stem:1', { mute: false }), {});
});

test('a stem is moved by its difference from the song, a take by itself', () => {
  const stems = [stem(1, 'Vocals', 'vocal'), stem(2, 'Drums')];
  const take = [{ id: 'take:1' }];
  const near = (a: number | undefined, b: number) => assert.ok(a !== undefined && Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
  const up = deskMix(stems, take, { 'stem:1': { db: 6 } })!;
  near(up.base, 1);
  near(up.gains['stem:1'], Math.pow(10, 6 / 20) - 1);
  near(up.gains['take:1'], 1);
  assert.equal('stem:2' in up.gains, false);
  assert.equal(deskMix(stems, [], { 'stem:1': { db: 0, mute: true } })!.gains['stem:1'], -1);
  // The rest out: only the stems are left, each at its own level.
  const alone = deskMix(stems, [], { rest: { db: 0, mute: true }, 'stem:2': { db: -6 } })!;
  near(alone.base, 0);
  near(alone.gains['stem:1'], 1);
  near(alone.gains['stem:2'], Math.pow(10, -6 / 20));
  // Heard alone: a mute doesn't silence what you ask to hear.
  const solo = deskMix(stems, take, { 'stem:2': { db: 0, mute: true } }, ['stem:2'])!;
  assert.deepEqual(solo, { base: 0, gains: { 'stem:2': 1 } });
});

test('the versions are mutes, and read back from them', () => {
  const stems = [stem(1, 'Vocals', 'vocal'), stem(2, 'Backing vocals', 'vocal'), stem(3, 'Drums')];
  const level = { 'stem:3': { db: 2 } };
  const inst = asVersion(stems, level, 'instrumental');
  assert.equal(versionOf(stems, inst), 'instrumental');
  assert.equal(inst['stem:3'].db, 2, 'the levels stay');
  const voice = asVersion(stems, inst, 'acapella');
  assert.equal(versionOf(stems, voice), 'acapella');
  assert.deepEqual(asVersion(stems, voice, 'full'), level);
  assert.equal(versionOf(stems, { 'stem:1': { db: 0, mute: true } }), null, 'one of two singers out is neither');
  assert.equal(versionOf([stem(3, 'Drums')], {}), 'full');
  assert.deepEqual(deskSummary(stems, [], inst), ['Vocals muted', 'Backing vocals muted', 'Drums +2.0 dB']);
});

test('what a master goes without is what its faders ask for in vain', () => {
  const stems = [{ ...stem(1, 'Vocals', 'vocal'), missing: true }, stem(2, 'Drums')];
  const sung: any = { id: 'take:3', name: 'Recording 1', status: 'missing' };
  const of = (faders: any, takes: any[] = []) => deskLost(stems, takes, faders).map((x) => x.name);
  assert.deepEqual(of({}), [], 'at 0 a stem is in the file, found or not');
  assert.deepEqual(of(asVersion(stems, {}, 'instrumental')), ['Vocals'], 'the voice would still be there');
  assert.deepEqual(of(asVersion(stems, {}, 'acapella')), ['Vocals'], 'nothing would be there');
  assert.deepEqual(of({ 'stem:2': { db: -3 } }), [], 'a fader that works is no loss');
  assert.deepEqual(of({}, [sung]), ['Recording 1']);
  assert.deepEqual(of({ 'take:3': { db: 0, mute: true } }, [sung]), [], 'a take that is out is not missed');
  assert.equal(lostText([]), null);
  assert.equal(lostText([sung]), 'Not found: Recording 1. The master goes out without it.');
  assert.equal(lostText([stems[0]]), 'Not found: Vocals. The master goes out without its volume change.');
  assert.equal(lostText([stems[0], sung]), 'Not found: Vocals, Recording 1. The master goes out without their volume changes.');
});

test('a sound is known again by how it goes, not by its last bit', () => {
  const n = 48000, song = (gain: number, dirt = 0) => {
    const l = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      l[i] = gain * Math.sin(i / 7) * (0.2 + 0.1 * Math.sin(i / 3000)) + dirt * Math.sin(i * 1.7);
      r[i] = 0.8 * l[i];
    }
    return soundMark(packLayer('x', l, r));
  };
  assert.equal(song(1).length, 16);
  assert.ok(sameSound(song(1), song(1, 1e-5)), 'decoded by another version of a decoder');
  assert.ok(!sameSound(song(1), song(1.02)), 'a fifth of a dB louder it is another file');
  assert.ok(!sameSound(song(1), []), 'a project that says nothing of it');
  assert.ok(sameSound(soundMark(packLayer('x', new Float32Array(9), new Float32Array(9))), Array(16).fill(-100)), 'silence, and shorter than its marks');
});

test('a master of a version is named after it', () => {
  assert.equal(versionName('Night Bus.wav', 'instrumental'), 'Night Bus (Instrumental).wav');
  assert.equal(versionName('No. 7 in A.flac', 'acapella'), 'No. 7 in A (Acapella).flac');
  assert.equal(versionName('Night Bus', 'instrumental'), 'Night Bus (Instrumental)');
  assert.equal(versionName('Night Bus (instrumental).wav', 'instrumental'), 'Night Bus (instrumental).wav', 'said once');
  for (const v of ['full', null] as const) assert.equal(versionName('Night Bus.wav', v), 'Night Bus.wav');
});

test('what comes from disk is checked before it reaches a fader', () => {
  assert.deepEqual(cleanFaders({
    'stem:1': { db: 99, mute: 'yes' }, 'stem:2': { db: 'x' }, rest: { db: -3, mute: true }, 'take:4': { db: 0, nudge: -9999, room: 2, raw: true },
    __proto__: { db: 1 }, 'stem:x': { db: 1 }, evil: { db: 1 }, 'stem:3': null,
  }), { 'stem:1': { db: 12 }, rest: { db: -3, mute: true }, 'take:4': { db: 0, nudge: -500, room: 1, raw: true } });
  assert.deepEqual(cleanFaders([1, 2]), {});
  assert.equal(cleanDesk(null), null);
  assert.equal(cleanDesk({ stems: [{ id: 'stem:1' }] }), null, 'a stem without a file is no stem');
  const d = cleanDesk({
    stems: [{ id: 'stem:1', name: 'vocals', kind: 'vocal', path: 'C:\\a.zip', entry: 'v.wav', file: 'v.wav' }, { id: 'stem:1', path: 'C:\\b' }, 7],
    takes: [{ id: 'take:2', name: '', path: 'C:\\t.wav', at: 1.6, lengthSec: 3, mark: [-20, 'x', null, -12.5] }], songLength: 100.4,
  })!;
  assert.deepEqual(d.stems, [{ id: 'stem:1', name: 'vocals', kind: 'vocal', file: 'v.wav', path: 'C:\\a.zip', entry: 'v.wav' }]);
  assert.deepEqual(d.takes, [{ id: 'take:2', name: 'Recording', path: 'C:\\t.wav', at: 2, lengthSec: 3, mark: [-20, -12.5], recorded: true }]);
  assert.equal(d.songLength, 100);
});

test('a project from when the desk spoke in capitals reads as the desk does now', () => {
  const stems = ['VOCALS', 'BACKING VOCALS 2', 'FX', 'STEM', 'STEM 3', 'XYLO', 'Marimba', ''], takes = ['TAKE 1', 'TAKE 12', 'TAMBOURINE'];
  const d = cleanDesk({
    stems: stems.map((name, i) => ({ id: `stem:${i + 1}`, name, path: 'C:\\s.wav' })),
    takes: takes.map((name, i) => ({ id: `take:${i + 20}`, name, path: 'C:\\t.wav' })),
  })!;
  assert.deepEqual(d.stems.map((s) => s.name), ['Vocals', 'Backing vocals 2', 'Effects', 'Stem', 'Stem 3', 'XYLO', 'Marimba', 'Stem']);
  assert.deepEqual(d.takes.map((t) => t.name), ['Recording 1', 'Recording 12', 'TAMBOURINE']);
  assert.equal(nextTakeNumber(d.takes), 13, 'and the next recording is counted on from there');
  assert.ok(isPartName(d.stems[1].name) && !isPartName(d.stems[5].name));
});

// ── names ───────────────────────────────────────────────────────────────
test('stems are known by their files’ names, whatever the song is called', () => {
  const names = (files: string[], songName: string | null = null) => readStemNames(files, songName).map((x) => x.name);
  assert.deepEqual(names(['Neon Rain (Vocals).wav', 'Neon Rain (Drums).wav', 'Neon Rain (Bass).wav', 'Neon Rain (Other).wav']),
    ['Vocals', 'Drums', 'Bass', 'Other']);
  assert.deepEqual(names(['0_Vocals.wav', '1_Backing_Vocals.wav', '2_Drums.wav', '3_FX.wav', '4_Guitar.wav', '5_Keyboard.wav']),
    ['Vocals', 'Backing vocals', 'Drums', 'Effects', 'Guitar', 'Keys']);
  // A song about basses has a vocal all the same.
  assert.deepEqual(names(['Bass Drums Forever-Vocals.mp3'], 'Bass Drums Forever.mp3'), ['Vocals']);
  assert.deepEqual(names(['song_no_vocals.wav', 'song_vocals.wav']), ['Instrumental', 'Vocals']);
  assert.deepEqual(names(['Instrumental.wav', 'A Cappella.wav']), ['Instrumental', 'Vocals']);
  assert.deepEqual(names(['Guitar L.wav', 'Guitar R.wav']), ['Guitar', 'Guitar 2']);
  assert.deepEqual(names(['xylo.wav', 'Harp.wav', 'harp.flac']), ['xylo', 'Harp', 'harp 2'], 'a name of its own stays as it is written');
  assert.equal(readStemNames(['Back Vox.wav'], null)[0].kind, 'vocal');
});

test('an album is not taken for a set of stems', () => {
  assert.ok(lookLikeStems(['Song Vocals.wav', 'Song Drums.wav', 'Song Bass.wav'], 'Song.wav'));
  assert.ok(!lookLikeStems(['01 Opening.wav', '02 Drumline.wav', '03 The Long Way.wav', '04 Closer.wav'], null));
  assert.ok(!lookLikeStems(['Song Vocals.wav'], 'Song.wav'));
  assert.ok(!lookLikeStems(['Bass One.wav', 'Bass Two.wav'], 'Other.wav'), 'what they all share is a title');
});

// ── recordings ──────────────────────────────────────────────────────────
test('a recording lands where it was heard, not where it was fed in', () => {
  // Rolled from 0 at recorded sample 100, stopped after 5000; the sound takes 300 samples there and back.
  assert.deepEqual(cutRecording(9000, [{ index: 100, pos: 0 }], 5100, 300, 0, 10), [{ a: 400, b: 5400, at: 0 }]);
  // The count-in is not kept.
  assert.deepEqual(cutRecording(9000, [{ index: 0, pos: 1000 }], 8700, 300, 3000, 10), [{ a: 2300, b: 9000, at: 3000 }]);
  // A loop: each lap is its own, and what is sung over the seam goes to the lap it was sung to.
  assert.deepEqual(cutRecording(4000, [{ index: 0, pos: 500 }, { index: 1000, pos: 500 }, { index: 2000, pos: 500 }], 3000, 300, 0, 10), [
    { a: 300, b: 1300, at: 500 }, { a: 1300, b: 2300, at: 500 }, { a: 2300, b: 3300, at: 500 },
  ]);
  assert.deepEqual(cutRecording(900, [{ index: 0, pos: 0 }], 100, 300, 0, 200), [], 'a scrap is no take');
});

test('recording sets in on a bar line, a bar after the song starts to roll', () => {
  const tempo = { bpm: 120, firstBarSec: 0.25, beats: [], downbeat: 0, drift: null };
  const p = punchIn(5.1 * FS, FS, tempo, true);
  assert.equal(p.from, 4.25 * FS);                      // the bar 5.1 s is in
  assert.deepEqual(p.counts, [2.25, 2.75, 3.25, 3.75].map((s) => s * FS));
  assert.ok(p.roll < p.counts[0] && p.counts[0] - p.roll < 0.1 * FS);
  // A hair before the line it means the bar about to start.
  assert.equal(punchIn(6.2 * FS, FS, tempo, true).from, 6.25 * FS);
  // At the very top the beat is counted before the song begins, and no bar of silence after it.
  // (A song cut just after its bar line begins with that bar.)
  for (const [firstBarSec, from] of [[0.02, 0.02], [0.4, 0.4], [1.9, -0.1]]) {
    const top = punchIn(0, FS, { ...tempo, firstBarSec }, true);
    assert.equal(top.from, Math.round(from * FS));
    assert.ok(top.roll < 0);
  }
  assert.deepEqual(punchIn(3 * FS, FS, null, true), { from: 3 * FS, roll: FS, counts: [] });
  assert.deepEqual(punchIn(3 * FS, FS, null, false), { from: 3 * FS, roll: 3 * FS, counts: [] });
  // A drifting song is counted on its own beats.
  const beats = Array.from({ length: 40 }, (_, i) => 1 + i * 0.5 + i * i * 0.001);
  const d = punchIn(beats[13] * FS, FS, { bpm: 118, firstBarSec: 1, beats, downbeat: 0, drift: {} }, true);
  assert.equal(d.from, Math.round(beats[12] * FS));
  assert.equal(punchIn(0, FS, { bpm: 118, firstBarSec: 1, beats, downbeat: 0, drift: {} }, true).from, FS);
});

// ── stems laid over the song ────────────────────────────────────────────
const SEC = 24;
/** A voice of sorts: a harmonic tone in phrases, wandering in pitch. */
function voice(sec: number, seed = 3): Float32Array {
  const out = new Float32Array(Math.round(sec * FS));
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / FS;
    ph += (2 * Math.PI * (200 + 60 * Math.sin(2 * Math.PI * 0.31 * t + seed) + 6 * Math.sin(2 * Math.PI * 5.3 * t))) / FS;
    const sung = Math.max(0, Math.sin(2 * Math.PI * 0.4 * t + seed)) ** 0.5;
    let v = 0;
    for (let h = 1; h <= 12; h++) v += Math.sin(h * ph) / h;
    out[i] = 0.12 * sung * v;
  }
  return out;
}
const sub = (a: Stereo, b: Stereo): Stereo => ({ l: a.l.map((v, i) => v - b.l[i]), r: a.r.map((v, i) => v - b.r[i]) });
const add = (a: Stereo, b: Stereo): Stereo => ({ l: a.l.map((v, i) => v + b.l[i]), r: a.r.map((v, i) => v + b.r[i]) });
const turned = (a: Stereo, db: number): Stereo => { const k = Math.pow(10, db / 20); return { l: a.l.map((v) => v * k), r: a.r.map((v) => v * k) }; };
const layer = (id: string, s: Stereo, at = 0): Layer => packLayer(id, s.l, s.r, at);

const band = song(SEC, 120, FS, 7);
const pad = song(SEC, 120, FS, 7, { drums: () => false });
const drums = sub(band, pad);
const vox: Stereo = (() => { const v = voice(SEC); return { l: v, r: v }; })();
const full = add(band, vox);

test('stems of the song are found in it, and at the level they have there', () => {
  // Levelled on their own, as separators do it: the fit puts them back.
  const f = fitStems(full.l, full.r, [layer('stem:1', turned(vox, 5)), layer('stem:2', turned(drums, -4)), layer('stem:3', pad)], [], FS);
  assert.deepEqual(f.inSong, [true, true, true]);
  assert.ok(Math.abs(f.lag) < 0.02, `lag ${f.lag}`);
  assert.ok(f.restDb < -50, `they leave ${f.restDb.toFixed(1)} dB of the song`);
  // The singer out: what is left is the band.
  const m = mixdown(full.l, full.r, new Map(f.layers.map((x) => [x.id, x])), { base: 1, gains: { 'stem:1': -1 } });
  assert.ok(rmsDb(m.l.map((v, i) => v - band.l[i])) - rmsDb(band.l) < -50);
});

test('one stem alone is enough, and the rest is everything else', () => {
  const f = fitStems(full.l, full.r, [layer('stem:1', vox)], [], FS);
  assert.deepEqual(f.inSong, [true]);
  const m = mixdown(full.l, full.r, new Map([['stem:1', f.layers[0]]]), { base: 0, gains: { 'stem:1': 1 } });
  assert.ok(Math.abs(rmsDb(m.l) - rmsDb(vox.l)) < 0.5, 'at the level it is sung at');
  const rest = restWave(full.l, full.r, f.layers), own = laneWave(layer('x', band));
  assert.equal(rest.maxs.length, Math.ceil(full.l.length / LANE_SPB));
  let off = 0;
  rest.maxs.forEach((v, i) => { off = Math.max(off, Math.abs(v - own.maxs[i]), Math.abs(rest.mins[i] - own.mins[i])); });
  assert.ok(off < 0.06, `the rest is drawn ${off.toFixed(3)} off what is left`);
});

/** `x` later by `by` samples, part of one included. */
function late(x: Float32Array, by: number): Float32Array {
  const out = new Float32Array(x.length), whole = Math.round(by), part = by - whole;
  const taps = Array.from({ length: 81 }, (_, k) => {
    const d = k - 40 - part;
    return (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / 41));
  });
  for (let i = 0; i < x.length; i++) {
    let v = 0;
    for (let k = 0; k < 81; k++) { const j = i - whole - k + 40; if (j >= 0 && j < x.length) v += x[j] * taps[k]; }
    out[i] = v;
  }
  return out;
}

test('a song that starts late by an MP3’s frame, and part of a sample, still finds its stems', () => {
  const by = 1202.72;
  const song2: Stereo = { l: late(full.l, by), r: late(full.r, by) };
  const f = fitStems(song2.l, song2.r, [layer('stem:1', vox), layer('stem:2', drums)], [], FS);
  assert.ok(Math.abs(f.lag - by) < 0.03, `found ${f.lag.toFixed(3)}, not ${by}`);
  assert.deepEqual(f.inSong, [true, true]);
  const m = mixdown(song2.l, song2.r, new Map(f.layers.map((x) => [x.id, x])), { base: 1, gains: { 'stem:1': -1, 'stem:2': -1 } });
  const want = late(pad.l, by);
  assert.ok(rmsDb(m.l.map((v, i) => v - want[i])) - rmsDb(want) < -30, 'what is left is the pad');
});

test('a file from somewhere else is told from a stem, and the stems beside it stay true', () => {
  const f = fitStems(full.l, full.r, [layer('stem:1', vox), layer('stem:2', { l: pinkNoise(SEC, FS, -18, 5), r: pinkNoise(SEC, FS, -18, 6) })], [], FS);
  assert.deepEqual(f.inSong, [true, false]);
  const other = song(SEC, 97, FS, 99);
  const g = fitStems(full.l, full.r, [layer('stem:1', other)], [], FS);
  assert.deepEqual(g.inSong, [false]);
  assert.ok(g.alike < 0.6, `another song is ${g.alike.toFixed(2)} alike`);
  assert.equal(findLag(new Float32Array(FS * 5), new Float32Array(FS * 5), [layer('stem:1', vox)], FS), null, 'silence has no stems');
});

test('the whole song among its stems is told from them, and doesn’t take their place', () => {
  const f = fitStems(full.l, full.r, [layer('stem:1', vox), layer('stem:2', turned(full, -3)), layer('stem:3', band)], [], FS);
  assert.deepEqual(f.whole, [false, true, false]);
  assert.deepEqual(f.inSong, [true, false, true]);
  assert.ok(f.restDb < -50);
});

test('stems that were made again rather than taken out are known for the song’s own', () => {
  // The same parts with every partial at another phase: they sound alike and cancel nothing.
  const again = (x: Float32Array): Float32Array => {
    const out = new Float32Array(x.length);
    let a = 0, b = 0;
    for (let i = 0; i < x.length; i++) {
      // Two all-passes in a row turn the phase round without touching the level.
      const p = -0.6 * x[i] + a; a = x[i] + 0.6 * p;
      const d = i >= 700 ? x[i - 700] : 0;
      const q = 0.7 * p + b; b = d - 0.7 * q;
      out[i] = q;
    }
    return out;
  };
  const made = { l: again(vox.l).map((v, i) => v * Math.sin(i / 900)), r: again(vox.r).map((v, i) => v * Math.sin(i / 900)) };
  const beat = { l: pinkNoise(SEC, FS, -20, 11).map((v, i) => v * (Math.abs(drums.l[i]) > 0.03 ? 1 : 0.1)), r: new Float32Array(0) };
  beat.r = beat.l;
  const f = fitStems(full.l, full.r, [layer('stem:1', made), layer('stem:2', beat)], [], FS);
  assert.deepEqual(f.inSong, [false, false]);
});

// ── zips ────────────────────────────────────────────────────────────────
test('a zip of stems is read file by file, packed or not', async () => {
  const a = new Uint8Array(200000).map((_, i) => (i * 7) & 255), b = new Uint8Array([1, 2, 3]);
  const pack = async (long: boolean) => new Blob([await zipOf([['Pack/', new Uint8Array(0), false], ['Pack/Vocals ünd so.wav', a, true], ['Pack/Drums.wav', b, false]], long)]);
  // (Some packers write every number in the 64-bit form, however small the pack.)
  for (const long of [true, false]) {
    const zip = await pack(long), list = await zipEntries(zip);
    assert.deepEqual(list.map((e) => e.name), ['Pack/Vocals ünd so.wav', 'Pack/Drums.wav']);
    assert.deepEqual(new Uint8Array(await unzip(zip, list[0])), a);
    assert.deepEqual(new Uint8Array(await unzip(zip, list[1])), b);
  }
  const zip = await pack(false), list = await zipEntries(zip);
  await assert.rejects(zipEntries(new Blob([new Uint8Array(500)])), /isn’t a ZIP file/);
  // One that says it is smaller than what comes out of it is not unpacked past what it said.
  await assert.rejects(unzip(zip, { ...list[0], size: 1000 }), /damaged/);
  await assert.rejects(unzip(zip, { ...list[0], at: 5 }), /damaged/);
  // Cut short, or with a list that points past its end: said so, in words.
  const long = new Uint8Array(await (await pack(true)).arrayBuffer());
  long[long.length - 22 - 20 + 8 + 3] = 0x7f;
  await assert.rejects(zipEntries(new Blob([long])), /the ZIP is damaged/);
});

// ── a recording's file, and the timing check ────────────────────────────
test('a recording’s file says where in the song it goes', async () => {
  const { encodeTake, takePlace, encodeWavFloat } = await import('../src/audio/wav');
  const l = pinkNoise(0.2, FS, -20, 1), r = pinkNoise(0.2, FS, -20, 2);
  const one = encodeTake(l, l, FS, 123456.4, 'Take 1 over “Ω”'), two = encodeTake(l, r, FS, 2 ** 33 + 5, 'x');
  assert.deepEqual(takePlace(one), { at: 123456, sampleRate: FS });
  assert.deepEqual(takePlace(two), { at: 2 ** 33 + 5, sampleRate: FS });
  assert.equal(takePlace(encodeWavFloat(l, r, FS)), null, 'any other file goes where it is put');
  assert.equal(takePlace(new ArrayBuffer(3)), null);
  const v = new DataView(one);
  assert.equal(v.getUint16(22, true), 1, 'one sound is one channel');
  assert.equal(v.getUint32(4, true), one.byteLength - 8);
  const at = one.byteLength - 4 * l.length;
  for (let i = 0; i < l.length; i += 501) assert.equal(v.getFloat32(at + 4 * i, true), l[i]);
  assert.equal(new DataView(two).getUint16(22, true), 2);
});

test('the timing check hears the clicks through a room, and says so when it can’t', async () => {
  const { clickLag } = await import('../src/audio/analysis/click-lag');
  const { makeClick } = await import('../src/audio/dsp/click');
  const click = makeClick(FS, false), at = [0.3, 0.75, 1.2, 1.65, 2.1].map((s) => Math.round(s * FS));
  const heard = (lag: number, level: number, noiseDb: number) => {
    const x = pinkNoise(3, FS, noiseDb, 8);
    // Thinned by a tiny speaker, with two reflections behind it.
    for (const a of at) for (const [d, g] of [[0, 1], [310, 0.4], [900, 0.25]]) {
      let was = 0;
      for (let i = 0; i < click.length; i++) { x[a + lag + d + i] += level * g * (click[i] - 0.6 * was); was = click[i]; }
    }
    return x;
  };
  for (const lag of [700, 4800, 14000]) {
    const got = clickLag(heard(lag, 0.3, -60), at, click, FS);
    assert.ok(got !== null && Math.abs(got - lag) < 12, `${lag} samples late, found ${got}`);
  }
  assert.equal(clickLag(pinkNoise(3, FS, -30, 4), at, click, FS), null, 'a noisy room is not a click');
  assert.equal(clickLag(new Float32Array(3 * FS), at, click, FS), null);
});
