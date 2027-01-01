// What the app says and takes in plain words: how loud a song is and what
// became of it, the words of the equaliser, the parts of a song, and what a
// saved file is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultAdvEq, eqBandActive, type AdvEqBand } from '../src/audio/dsp/params';
import { rideAt } from '../src/audio/dsp/ride';
import { EQ_WORDS, pressWord, wordAt } from '../src/lib/eq-words';
import { loudnessStory, loudnessWord, underStreams } from '../src/lib/level-text';
import { partTo } from '../src/lib/ride-strip';
import { partAt, partNames, sectionName } from '../src/lib/sections';
import { companionFileName, fileErrorText, masterFileName } from '../src/state/files';

// ── loudness ──────────────────────────────────────────────────────────

test('a loudness has a word', () => {
  assert.deepEqual([-23, -17.1, -17, -14, -12.5, -12.4, -10, -9, -8.9, -6].map(loudnessWord),
    ['Quiet', 'Quiet', 'Normal', 'Normal', 'Normal', 'Loud', 'Loud', 'Loud', 'Very loud', 'Very loud']);
});

test('what became of a song’s loudness is one sentence, whichever way it went', () => {
  assert.equal(loudnessStory(-9.7, -14), '4.3 dB quieter than it came: as loud as Spotify and YouTube play songs.');
  assert.equal(loudnessStory(-18, -10), '8.0 dB louder than it came: loud enough for Spotify, YouTube and a club.');
  assert.equal(loudnessStory(-9.7, -10), 'As loud as it came: loud enough for Spotify, YouTube and a club.');
  assert.equal(loudnessStory(-22, -8), '14.0 dB louder than it came: as loud as the loudest releases.');
  assert.equal(loudnessStory(null, -18), 'Quieter than Spotify and YouTube play songs.', 'too quiet to say how it came');
  // Apple Music's −16 is "Normal" too, and not as loud as Spotify's −14: never said to be.
  assert.equal(loudnessStory(-20, -16), '4.0 dB louder than it came: a little quieter than Spotify and YouTube play songs.');
  assert.deepEqual([-17.1, -17, -16, -14.7, -14.6, -14, -12.5].map(underStreams), [false, true, true, true, false, false, false]);
  // Shown as −17.7 and −10.0: the difference is the one between those two.
  assert.equal(loudnessStory(-17.66, -10.04), '7.7 dB louder than it came: loud enough for Spotify, YouTube and a club.');
});

// ── the words of the equaliser ────────────────────────────────────────

const word = (w: string) => EQ_WORDS.find((x) => x.word === w)!;
/** The six points after pressing these words, one after the other. */
const press = (from: AdvEqBand[], ...words: string[]): AdvEqBand[] => words.reduce((bands, w) => {
  const { i, band } = pressWord(bands, word(w));
  return bands.map((x, k) => (k === i ? band : x));
}, from);

test('a word moves one point, and pressed again puts it back', () => {
  for (const w of EQ_WORDS) {
    const on = press(defaultAdvEq(), w.word);
    assert.equal(on.filter(eqBandActive).length, 1, w.word);
    assert.equal(wordAt(on, w), w.home);
    assert.deepEqual(EQ_WORDS.filter((o) => wordAt(on, o) >= 0).map((o) => o.word), [w.word], 'and only that word is lit');
    assert.ok(!press(on, w.word).some(eqBandActive), `${w.word}, taken back`);
  }
  assert.ok(Math.max(...EQ_WORDS.map((w) => Math.abs(w.band.gainDb))) <= 3, 'gently');
});

test('all that can be true at once are', () => {
  const all = press(defaultAdvEq(), 'Boomy', 'Muddy', 'Nasal', 'Harsh', 'Dull');
  assert.deepEqual(EQ_WORDS.map((w) => wordAt(all, w) >= 0), [true, false, true, true, true, true]);
  // Boomy and Thin say the opposite: one takes the other's place.
  const thin = press(all, 'Thin');
  assert.deepEqual(EQ_WORDS.map((w) => wordAt(thin, w) >= 0), [false, true, true, true, true, true]);
  assert.equal(thin.filter(eqBandActive).length, 5);
});

test('a point you set yourself is left alone while another is free', () => {
  const mine = defaultAdvEq().map((x, i) => (i === 1 ? { ...x, gainDb: 4 } : x));
  const next = press(mine, 'Muddy');
  assert.equal(next[1].gainDb, 4);
  assert.equal(next.filter(eqBandActive).length, 2);
  assert.ok(!press(next, 'Muddy').some((x, i) => i !== 1 && eqBandActive(x)));
  // With all six in use there is nowhere else to go.
  const full = defaultAdvEq().map((x) => ({ ...x, gainDb: 4 }));
  assert.equal(wordAt(press(full, 'Muddy'), word('Muddy')), 1);
});

test('dragged a little, it is still that word; dragged off or turned over, it is not', () => {
  const [i, on] = [1, press(defaultAdvEq(), 'Muddy')];
  const with_ = (p: Partial<AdvEqBand>) => wordAt(on.map((x, k) => (k === i ? { ...x, ...p } : x)), word('Muddy')) >= 0;
  assert.ok(with_({ freq: 320, gainDb: -5 }));
  assert.ok(!with_({ freq: 600 }));
  assert.ok(!with_({ gainDb: 2 }));
  assert.ok(!with_({ on: false }));
  assert.ok(!with_({ ch: 'side' }));
});

// ── the parts of a song ───────────────────────────────────────────────

const sections = [
  { startSec: 0, endSec: 20.0004, label: 'INTRO' }, { startSec: 20.0004, endSec: 60, label: 'PEAK' }, { startSec: 60, endSec: 80, label: 'OUTRO' },
] as any;
const at = (sec: number, over: object = {}) => partAt({ loopStartSec: null, loopEndSec: null, tempo: { sections }, source: { durationSec: 80 }, ...over }, sec);

test('every moment is in one part, the loop first', () => {
  assert.deepEqual([0, 10, 19.9, 40, 60, 80].map((t) => at(t).name), ['Intro', 'Intro', 'Intro', 'Loud', 'Outro', 'Outro']);
  assert.equal(at(20).name, 'Loud', 'sent to where a part starts, it may stand a few samples before it');
  assert.deepEqual(at(25, { loopStartSec: 24, loopEndSec: 28 }), { a: 24, b: 28, name: 'the loop', whole: false });
  assert.equal(at(40, { loopStartSec: 24, loopEndSec: 28 }).name, 'Loud', 'outside the loop');
  for (const tempo of [null, { sections: [] }, { sections: sections.slice(0, 1) }]) {
    assert.deepEqual(at(40, { tempo }), { a: 0, b: 80, name: 'the whole song', whole: true });
  }
  assert.equal(sectionName('TRACK'), 'Music', 'one even stretch between silences');
});

test('where one is to be picked, a loud part says it is often the chorus', () => {
  const names = partNames('PEAK');
  assert.ok(names.every((n, i) => n.startsWith('Loud') && (i === 0 || n.length < names[i - 1].length)), 'the longest first, for whatever fits');
  assert.equal(names.at(-1), sectionName('PEAK'));
  for (const other of ['INTRO', 'LOW', 'MID', 'OUTRO', 'SILENCE', 'TRACK'] as const) assert.deepEqual(partNames(other), [sectionName(other)]);
});

test('a part is put where the hand has it, and keeps what it does within itself', () => {
  const up = partTo('level', undefined, 20, 60, 25, 0, 3, 80);
  assert.deepEqual([10, 25, 50, 70].map((t) => rideAt(up, t)), [0, 3, 3, 0]);
  // Set again from there: where it is put, not that much further.
  assert.deepEqual([10, 25, 50, 70].map((t) => rideAt(partTo('level', up, 20, 60, 25, 0, 1, 80), t)), [0, 1, 1, 0]);
  // One that already moves within the part comes along as it is.
  const slope = partTo('level', [20, 0, 60, 2], 20, 60, 20, 0, 2, 80);
  assert.ok(Math.abs(rideAt(slope, 40) - 3) < 0.05 && Math.abs(rideAt(slope, 20) - 2) < 1e-6);
  // The setting's own place counts: "Air at 50%" with 20% for the whole song is 30 more here.
  assert.ok(Math.abs(rideAt(partTo('air', undefined, 20, 60, 25, 0.2, 0.5, 80), 40) - 0.3) < 1e-6);
  assert.equal(partTo('level', up, 20, 60, 25, 0, 0, 80), undefined, 'back to nothing, the line is gone');
});

// ── what a file is called ─────────────────────────────────────────────

test('a master says its quality in its name only when that is not the usual one', () => {
  const wav = { format: 'wav', bitDepth: 24, mp3Kbps: 320 } as const;
  const name = (o: object) => masterFileName('Blue Hour.flac', { ...wav, ...o } as any);
  assert.equal(name({}), 'Blue Hour - Master.wav');
  assert.equal(name({ sampleRate: 44100, bitDepth: 16 }), 'Blue Hour - Master 44k16.wav');
  assert.equal(name({ sampleRate: 96000, bitDepth: 32 }), 'Blue Hour - Master 96k32f.wav');
  assert.equal(name({ format: 'flac', bitDepth: 32 }), 'Blue Hour - Master.flac', 'FLAC has no float: it is saved as 24-bit');
  assert.deepEqual([320, 192].map((mp3Kbps) => name({ format: 'mp3', mp3Kbps })), ['Blue Hour - Master.mp3', 'Blue Hour - Master 192.mp3']);
  assert.deepEqual([undefined, 192, 128].map((opusKbps) => name({ format: 'opus', opusKbps })),
    ['Blue Hour - Master.opus', 'Blue Hour - Master.opus', 'Blue Hour - Master 128.opus']);
  // What is saved beside it goes by its own quality, or by the name the master was given.
  const cd = { ...wav, sampleRate: 44100, bitDepth: 16 } as any, mp3 = { ...wav, format: 'mp3' } as any;
  assert.equal(companionFileName('Blue Hour - Master 44k16.wav', 'Blue Hour.flac', cd, mp3), 'Blue Hour - Master.mp3');
  assert.equal(companionFileName('final.wav', 'Blue Hour.flac', cd, mp3), 'final.mp3');
});

test('what went wrong with a file is said in words, whatever the file is called', () => {
  const read = (what: string, name = 'song.wav') => fileErrorText(new Error(`Error invoking remote method 'jmaster:readFileByPath': Error: ${what}, open 'C:\\Music\\${name}'`));
  const said = {
    'ENOENT: no such file or directory': 'the file or folder was not found',
    'EBUSY: resource busy or locked': 'the file is open in another program',
    'EPERM: operation not permitted': 'Windows doesn’t allow it',
    'ENOSPC: no space left on device': 'there is no space left on the drive',
    'UNKNOWN: unknown error': 'the drive it is on doesn’t answer',
  };
  for (const [what, words] of Object.entries(said)) {
    for (const name of ['song.wav', 'Locked Out.wav', 'Permission, open \'ENOSPC\'.wav', 'UNKNOWN: unknown error.wav']) assert.equal(read(what, name), words, `${what} ${name}`);
    // Said twice, it stays what it is.
    assert.equal(fileErrorText(new Error(words)), words);
  }
  assert.equal(read('EMFILE: too many open files'), 'EMFILE: too many open files', 'the rest as it comes');
});
