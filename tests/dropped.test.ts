// What is in a dropped folder, and whether it still counts once it has been looked through.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, type Booted } from './lib/store-harness';
import { filesIn, lookThrough } from '../src/lib/dropped';

/** A folder as the browser hands it over: its files a hundred at a time, and only once `ready` is. */
type Tree = { [name: string]: Tree | string };
function entry(name: string, what: Tree | string, ready: Promise<unknown> = Promise.resolve()): FileSystemEntry {
  if (typeof what === 'string') return { name, isFile: true, isDirectory: false, file: (go: (f: File) => void) => go(new File([what], name)) } as unknown as FileSystemEntry;
  const inside = Object.entries(what).map(([n, x]) => entry(n, x));
  const createReader = () => { let at = 0; return { readEntries: (go: (e: FileSystemEntry[]) => void) => void ready.then(() => go(inside.slice(at, at += 100))) }; };
  return { name, isFile: false, isDirectory: true, createReader } as unknown as FileSystemEntry;
}
const names = (files: File[] | null) => files?.map((f) => f.name) ?? null;

test('a folder stands for the songs, stems and pictures in it, in the order of their names', async () => {
  const album = entry('Album', { '10 Last.wav': '', '2 Second.flac': '', 'Thumbs.db': '', 'notes.txt': '', 'cover.png': '', Stems: { 'Drums.wav': '', 'Bass.wav': '' }, 'Song.jmaster': '', 'Stems.zip': '' });
  assert.deepEqual(names(await filesIn([album, entry('1 First.mp3', '')])), ['1 First.mp3', '2 Second.flac', '10 Last.wav', 'cover.png', 'Song.jmaster', 'Bass.wav', 'Drums.wav', 'Stems.zip']);
  const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`${i + 1}.wav`, '']));
  const all = names(await filesIn([entry('Many', many)]))!;
  assert.deepEqual([all.length, all[0], all[249]], [250, '1.wav', '250.wav']);
  assert.deepEqual(names(await filesIn([entry('a', { b: { c: { d: { 'deep.wav': '' } }, 'in.wav': '' } })])), ['in.wav'], 'three folders down is far enough');
});

test('a folder that takes a while counts only as long as nothing else is opened', async () => {
  let opened = 0, go: () => void = () => undefined;
  const slow = (name: string) => entry(name, { [`${name}.wav`]: '' }, new Promise<void>((ready) => { go = ready; }));
  const asked = () => opened;
  let found = lookThrough([slow('One')], asked);
  go();
  assert.deepEqual(names(await found), ['One.wav']);
  found = lookThrough([slow('One')], asked);
  opened++;
  go();
  assert.equal(await found, null, 'a song was opened meanwhile');
  found = lookThrough([slow('One')], asked);
  const first = go, second = lookThrough([slow('Two')], asked);
  go();
  assert.deepEqual(names(await second), ['Two.wav']);
  first();
  assert.equal(await found, null, 'another folder was dropped after it');
});

// ── what counts as opening something ──────────────────────────────────
let b: Booted;
before(async () => { b = await boot(); });

test('every request to open counts once: a project with its song, not one that is refused', async () => {
  const st = () => b.useStore.getState(), bytes = () => new Uint8Array(64).buffer;
  const { opensAsked } = b.mod, from = opensAsked();
  await st().loadFile(bytes(), 'a.wav', 'C:\\m\\a.wav');
  assert.equal(opensAsked() - from, 1);
  b.files.set('C:\\m\\a.wav', bytes());
  const project = JSON.stringify({ app: 'J-Master', track: { name: 'a.wav', path: 'C:\\m\\a.wav' } });
  await st().loadFile(new TextEncoder().encode(project).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  assert.equal(st().source?.name, 'a.wav');
  assert.equal(opensAsked() - from, 2, 'the song a project brings is no request of its own');
  b.useStore.setState({ exporting: { phase: 'Saving', pct: 0 } });
  await st().loadFile(bytes(), 'b.wav', 'C:\\m\\b.wav');
  b.useStore.setState({ exporting: null });
  assert.equal(opensAsked() - from, 2, 'refused while a master is being saved');
});
