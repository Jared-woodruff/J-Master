// Where the file dialogs start: loading and saving each remember their own
// folder across launches, and a folder that is gone is never offered, nor
// waited for when it is on a drive that doesn't answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { FolderMemory } from '../electron/folders';

function scratch() {
  const root = mkdtempSync(join(tmpdir(), 'jmaster-folders-'));
  const tracks = join(root, 'tracks');
  const masters = join(root, 'masters');
  mkdirSync(tracks);
  mkdirSync(masters);
  const file = join(root, 'folders.json');
  return { root, tracks, masters, file, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('with nothing remembered, the dialogs keep their own default', async () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    assert.equal(await f.start('open'), undefined);
    assert.equal(await f.start('save'), undefined);
  } finally { s.done(); }
});

test('loading and saving each start where they were last left, after a restart too', async () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    f.remember('save', s.masters);
    assert.equal(await f.start('open'), s.tracks + sep);
    assert.equal(await f.start('save'), s.masters + sep);
    const next = new FolderMemory(() => s.file);
    assert.equal(await next.start('open'), s.tracks + sep);
    assert.equal(await next.start('save'), s.masters + sep);
  } finally { s.done(); }
});

test('saving starts beside the tracks until something has been saved', async () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    assert.equal(await f.start('save'), s.tracks + sep);
  } finally { s.done(); }
});

test('a folder that has gone is never offered', async () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    f.remember('save', s.masters);
    rmSync(s.masters, { recursive: true });
    assert.equal(await f.start('save'), s.tracks + sep, 'saving falls back to the tracks folder');
    rmSync(s.tracks, { recursive: true });
    assert.equal(await f.start('open'), undefined);
    assert.equal(await f.start('save'), undefined);
    writeFileSync(s.tracks, 'a file of that name');
    assert.equal(await f.start('open'), undefined);
  } finally { s.done(); }
});

test('a damaged or hand-edited file is ignored, then written over', async () => {
  const s = scratch();
  try {
    writeFileSync(s.file, '{ not json');
    const f = new FolderMemory(() => s.file);
    assert.equal(await f.start('open'), undefined);
    f.remember('open', s.tracks);
    assert.equal(await new FolderMemory(() => s.file).start('open'), s.tracks + sep);

    writeFileSync(s.file, JSON.stringify({ open: 'relative/folder', save: 42 }));
    const g = new FolderMemory(() => s.file);
    assert.equal(await g.start('open'), undefined);
    assert.equal(await g.start('save'), undefined);
    g.remember('save', 'not/absolute');
    assert.equal(await g.start('save'), undefined);
  } finally { s.done(); }
});

test('a drive that doesn’t answer is not waited for, and is asked once', async () => {
  const s = scratch();
  try {
    const NAS = process.platform === 'win32' ? 'N:\\Music' : '/mnt/music', asked: string[] = [];
    let answer!: (there: boolean) => void;
    const f = new FolderMemory(() => s.file, (dir) => {
      asked.push(dir);
      return dir === NAS ? new Promise((say) => { answer = say; }) : Promise.resolve(true);
    }, 250);
    f.remember('open', NAS);
    let began = Date.now();
    assert.equal(await f.start('open'), undefined, 'the dialog opens where it would by itself');
    assert.ok(Date.now() - began >= 240, 'a moment is given');
    // Saving would start beside the songs, but nothing has been heard of them yet.
    began = Date.now();
    assert.equal(await f.start('save'), undefined);
    assert.ok(Date.now() - began < 150, 'the next one doesn’t wait again');
    f.remember('save', s.masters);
    assert.equal(await f.start('save'), s.masters + sep);
    assert.deepEqual(asked, [NAS, s.masters]);
    // It is back: from then on it is asked again, and offered.
    answer(true);
    await new Promise((r) => setTimeout(r, 0));
    const back = f.start('open');
    answer(true);
    assert.equal(await back, NAS + sep);
    assert.deepEqual(asked, [NAS, s.masters, NAS]);
  } finally { s.done(); }
});

test('a folder on the network is offered when it answers', { skip: process.platform !== 'win32' }, async () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file, (dir) => Promise.resolve(dir.startsWith('\\\\nas')));
    f.remember('open', '\\\\nas\\music');
    assert.equal(await f.start('open'), '\\\\nas\\music\\');
    f.remember('open', '\\\\other\\music');
    assert.equal(await f.start('open'), undefined);
  } finally { s.done(); }
});
