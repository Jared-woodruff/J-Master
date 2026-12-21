// What people type into the console, and what the desktop app writes to disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseClock, parseEntry, parseFreq } from '../src/lib/entry';
import { writeNew, writeUnique, writeWhole } from '../electron/write';

test('a frequency reads however it is written', () => {
  for (const [text, hz] of [
    ['1.5 kHz', 1500], ['1.5k', 1500], ['1,5 kHz', 1500], ['1k5', 1500], ['1500', 1500], ['1500 Hz', 1500],
    ['1,500', 1500], ['1,500 Hz', 1500], ['12,000', 12000], ['80', 80], ['80 hz', 80], ['12 KHZ', 12000],
    ['62.5', 62.5], ['8', 8000], ['20', 20], ['16', 16000], ['15 Hz', 15], ['  440  ', 440],
  ] as const) assert.equal(parseFreq(text), hz, `"${text}"`);
  for (const text of ['', 'k', 'loud', '1.2.3k?', '-']) assert.ok(Number.isNaN(parseFreq(text)), `"${text}" is no frequency`);
});

test('a number reads with a comma, a real minus and its unit', () => {
  assert.equal(parseEntry('1,5'), 1.5);
  assert.equal(parseEntry('−3 dB'), -3);
  assert.equal(parseEntry('+2.5'), 2.5);
});

const folder = () => mkdtempSync(join(tmpdir(), 'jmaster-write-'));

test('saving over a file replaces it whole, and leaves nothing else behind', async () => {
  const dir = folder();
  try {
    const path = join(dir, 'song.jmaster');
    writeFileSync(path, 'the old session');
    await writeWhole(path, 'the new session');
    assert.equal(readFileSync(path, 'utf8'), 'the new session');
    await writeWhole(join(dir, 'first.jmaster'), Buffer.from([1, 2, 3]));
    assert.deepEqual(readdirSync(dir).sort(), ['first.jmaster', 'song.jmaster']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a save that fails leaves the old file as it was', async () => {
  const dir = folder();
  try {
    const path = join(dir, 'song.jmaster');
    writeFileSync(path, 'the old session');
    // Not something a file can be written from: the write itself fails.
    await assert.rejects(writeWhole(path, { bad: true } as unknown as string));
    assert.equal(readFileSync(path, 'utf8'), 'the old session');
    assert.deepEqual(readdirSync(dir), ['song.jmaster']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a new file never replaces one, and a failed one is taken away', async () => {
  const dir = folder();
  try {
    writeFileSync(join(dir, 'Track.wav'), 'theirs');
    assert.equal(await writeUnique(dir, 'Track.wav', Buffer.from('a')), join(dir, 'Track (2).wav'));
    assert.equal(await writeUnique(dir, 'Track.wav', Buffer.from('b')), join(dir, 'Track (3).wav'));
    assert.equal(readFileSync(join(dir, 'Track.wav'), 'utf8'), 'theirs');
    // A stream that dies half-way, as a full disk ends one.
    async function* dies() { yield Buffer.from('half a master'); throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); }
    await assert.rejects(writeNew(join(dir, 'Cut.wav'), dies() as unknown as Buffer), /ENOSPC/);
    assert.ok(!readdirSync(dir).includes('Cut.wav'), 'no cut-short master is left');
    await assert.rejects(writeNew(join(dir, 'Track.wav'), 'mine'), /EEXIST/);
    assert.equal(readFileSync(join(dir, 'Track.wav'), 'utf8'), 'theirs');
    mkdirSync(join(dir, 'sub'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a time reads as a clock, as seconds or in words', () => {
  for (const [text, sec] of [
    ['1:02.5', 62.5], ['62.5', 62.5], ['0:04', 4], ['1m 2s', 62], ['1:02:03', 3723], [' 3 ', 3], ['1:02,5', 62.5],
  ] as const) assert.ok(Math.abs(parseClock(text) - sec) < 1e-9, `"${text}" is ${parseClock(text)}, wanted ${sec}`);
  for (const text of ['', 'soon', ':', '1:2:3:4']) assert.ok(Number.isNaN(parseClock(text)), `"${text}" is no time`);
});
