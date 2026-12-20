// Where the file dialogs start: loading and saving each remember their own
// folder across launches, and a folder that is gone is never offered.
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

test('with nothing remembered, the dialogs keep their own default', () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    assert.equal(f.start('open'), undefined);
    assert.equal(f.start('save'), undefined);
  } finally { s.done(); }
});

test('loading and saving each start where they were last left, after a restart too', () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    f.remember('save', s.masters);
    assert.equal(f.start('open'), s.tracks + sep);
    assert.equal(f.start('save'), s.masters + sep);
    const next = new FolderMemory(() => s.file);
    assert.equal(next.start('open'), s.tracks + sep);
    assert.equal(next.start('save'), s.masters + sep);
  } finally { s.done(); }
});

test('saving starts beside the tracks until something has been saved', () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    assert.equal(f.start('save'), s.tracks + sep);
  } finally { s.done(); }
});

test('a folder that has gone is never offered', () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    f.remember('open', s.tracks);
    f.remember('save', s.masters);
    rmSync(s.masters, { recursive: true });
    assert.equal(f.start('save'), s.tracks + sep, 'saving falls back to the tracks folder');
    rmSync(s.tracks, { recursive: true });
    assert.equal(f.start('open'), undefined);
    assert.equal(f.start('save'), undefined);
  } finally { s.done(); }
});

test('a damaged or hand-edited file is ignored, then written over', () => {
  const s = scratch();
  try {
    writeFileSync(s.file, '{ not json');
    const f = new FolderMemory(() => s.file);
    assert.equal(f.start('open'), undefined);
    f.remember('open', s.tracks);
    assert.equal(new FolderMemory(() => s.file).start('open'), s.tracks + sep);

    writeFileSync(s.file, JSON.stringify({ open: 'relative/folder', save: 42 }));
    const g = new FolderMemory(() => s.file);
    assert.equal(g.start('open'), undefined);
    assert.equal(g.start('save'), undefined);
    g.remember('save', 'not/absolute');
    assert.equal(g.start('save'), undefined);
  } finally { s.done(); }
});

test('a network folder is passed on without reaching for it', { skip: process.platform !== 'win32' }, () => {
  const s = scratch();
  try {
    const f = new FolderMemory(() => s.file);
    // Nothing answers at this name: a check would fail, or hang.
    f.remember('open', '\\\\jmaster-test-nas.invalid\\music');
    assert.equal(f.start('open'), '\\\\jmaster-test-nas.invalid\\music\\');
  } finally { s.done(); }
});
