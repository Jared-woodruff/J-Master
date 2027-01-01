// Saved settings: what an older version wrote still opens, nothing from
// disk reaches the chain unchecked, and a meter frame never costs a write.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { yearOf } from '../src/state/console';
import { boot, sleep, type Booted } from './lib/store-harness';

// What 2.7 wrote (persist version 1), with a few values a hand edit or a
// bad write could leave behind.
const OLD = {
  version: 1,
  state: {
    theme: 'paper',
    waveView: 'spec',
    macros: { tone: 0.3, shape: 0, air: 0.2, smooth: 0, character: 0, density: 0.35, impact: 0, width: 1.15 },
    presetId: 'rock',
    targetLufs: -11,
    ceilingDb: 'loud',
    balanceDb: 2,
    bassMono: true,
    fadeInSec: 3,
    userPresets: [
      { id: 'u-abc123', name: 'mine', macros: { tone: 0.5 }, targetLufs: -12, ceilingDb: -1, savedAt: '2026-01-01' },
      { id: 'rock', name: 'SHADOW', macros: {}, targetLufs: -3, ceilingDb: 0 },
      { id: 'u-zzz', name: { not: 'a name' } },
    ],
    snapshots: {
      A: {
        macros: { tone: -0.2, shape: 0, air: 0, smooth: 0, character: 0, density: 0, impact: 0, width: 1 },
        targetLufs: -14, ceilingDb: -1, presetId: null, platformId: 'spotify',
        balanceDb: 2.5, bassMono: true, matchEqGains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], fadeOutSec: 8,
      },
      B: null,
    },
    recentFiles: [{ name: 'a.wav', path: 'C:\\a.wav' }, { name: 5 }, null],
    exportFormat: 'aiff',
    exportBitDepth: 16,
    exportHistory: [{ name: 'x.wav', path: 'C:\\x.wav', format: 'wav', bytes: 'big', lufs: null, truePeakDb: -1, when: 'then' }, 'junk'],
    batchDir: '\\\\server\\share\\masters',
    meta: { artist: 'Someone', genre: { evil: true } },
  },
};

let b: Booted;
before(async () => { b = await boot({ blob: JSON.stringify(OLD) }); });
const st = () => b.useStore.getState();

test('settings from an older version are kept, not thrown away', () => {
  const s = st();
  assert.equal(s.theme, 'paper');
  assert.equal(s.waveView, 'spec');
  assert.equal(s.macros.tone, 0.3);
  assert.equal(s.macros.width, 1.15);
  assert.equal(s.presetId, 'rock');
  assert.equal(s.lastPresetId, 'rock', 'a console saved before the field existed came from the preset it shows');
  assert.equal(s.targetLufs, -11);
  assert.equal(s.exportBitDepth, 16);
  assert.equal(s.meta.artist, 'Someone');
  assert.deepEqual(s.recentFiles, [{ name: 'a.wav', path: 'C:\\a.wav' }]);
});

test('a first start is on the neutral style; settings of your own stay your own', () => {
  const { merge } = b.useStore.persist.getOptions();
  const blank = b.useStore.getInitialState();
  const first = merge(undefined, blank);
  assert.deepEqual([first.presetId, first.lastPresetId], ['flat', 'flat']);
  const own = merge({ macros: { ...blank.macros, tone: 0.4 }, presetId: null, lastPresetId: null }, blank);
  assert.deepEqual([own.presetId, own.lastPresetId, own.macros.tone], [null, null, 0.4]);
});

test('settings added since arrive at their defaults', () => {
  const s = st();
  assert.equal(s.clipMode, 'off');
  assert.equal(s.presetAmount, 1);
  assert.equal(s.exportRate, 48000);
  assert.equal(s.exportDither, 'tpdf');
  assert.equal(s.advEq.length, 6);
  assert.deepEqual(s.stems, { bass: 0, drums: 0, vocal: 0, air: 0 });
  assert.equal(s.followPlayhead, true);
  assert.equal(s.meterView, 'spectrum');
  assert.deepEqual(s.favourites, []);
});

test('nothing unchecked comes through', () => {
  const s = st();
  assert.equal(s.ceilingDb, -1, 'a ceiling that is not a number is the default');
  assert.equal(s.exportFormat, 'wav');
  assert.equal(typeof s.meta.genre, 'string');
  assert.deepEqual(s.userPresets.map((p: any) => p.id), ['u-abc123'], 'a preset may not shadow a built-in, or lack a name');
  assert.equal(s.userPresets[0].name, 'mine', 'a name as it was given');
  assert.equal(s.userPresets[0].macros.width, 1, 'missing knobs are neutral');
  assert.deepEqual(s.exportHistory, [{ name: 'x.wav', path: 'C:\\x.wav', format: 'wav', bytes: 0, lufs: -70, truePeakDb: -1, when: 'then' }]);
  assert.equal(s.batchDir, null, 'a network folder is chosen again, never reused');
});

test('one track\'s corrections never ride along through a restart', () => {
  const s = st();
  assert.equal(s.balanceDb, 0);
  assert.equal(s.bassMono, false);
  assert.equal(s.fadeInSec, 0);
  const a = s.snapshots.A;
  assert.equal(a.macros.tone, -0.2);
  assert.equal(a.platformId, 'spotify');
  for (const k of ['balanceDb', 'bassMono', 'matchEqGains', 'fadeOutSec']) assert.ok(!(k in a), `slot A holds ${k}`);
});

test('meter frames and the transport cost no writes; a real change costs one', async () => {
  b.flush();
  const n0 = b.writes.n;
  for (let i = 0; i < 200; i++) {
    b.useStore.setState({ meters: { playhead: i, playing: true, momentary: -14 + i / 100 }, playing: true, playheadSec: i / 46 });
  }
  st().pushToast('Hello');
  b.useStore.setState({ keysOpen: true, place: 'problems' });
  b.flush();
  assert.equal(b.writes.n, n0);

  // A drag: many values, one write, and only once the moment has passed.
  for (let i = 1; i <= 50; i++) st().setMacro('tone', i / 100);
  assert.equal(b.writes.n, n0);
  await sleep(500);
  assert.equal(b.writes.n, n0 + 1);
  const saved = JSON.parse(b.mem.get('jmaster-settings')!);
  assert.equal(saved.version, 2);
  assert.equal(saved.state.macros.tone, 0.5);
  assert.ok(!('meters' in saved.state) && !('balanceDb' in saved.state) && !('toasts' in saved.state));

  // Closing the window right after a change still saves it.
  st().setClipMode('hard');
  b.flush();
  assert.equal(b.writes.n, n0 + 2);
  assert.equal(JSON.parse(b.mem.get('jmaster-settings')!).state.clipMode, 'hard');
});

test('the equaliser and the bass, drums and vocals survive a restart with the rest of the sound', () => {
  st().setAdvBand(3, { gainDb: 2, ch: 'mid', type: 'peak' });
  st().setStem('air', 1.5);
  st().toggleFavourite('pop');
  b.flush();
  const saved = JSON.parse(b.mem.get('jmaster-settings')!).state;
  assert.equal(saved.advEq[3].gainDb, 2);
  assert.equal(saved.advEq[3].ch, 'mid');
  assert.equal(saved.stems.air, 1.5);
  assert.deepEqual(saved.favourites, ['pop']);
});

test('settings from before the master was shown open with both lanes; a choice since is kept', async () => {
  // OLD never said either way: today's defaults.
  assert.equal(st().masterView, true);
  assert.equal(st().outSplit, true);
  const merge = b.useStore.persist.getOptions().merge!;
  const now = merge({ outSplit: false }, st());
  assert.equal(now.outSplit, true, 'an off that was only the old default');
  const chosen = merge({ masterView: false, outSplit: false }, st());
  assert.equal(chosen.masterView, false);
  assert.equal(chosen.outSplit, false);
});

test('the year moves on by itself, unless another one was typed', () => {
  const now = new Date().getFullYear();
  const auto = { year: '2028', yearTyped: false }, own = (year: string) => ({ year, yearTyped: true });
  assert.deepEqual(yearOf('2027', false, 2028), auto);
  assert.deepEqual(yearOf('2027', true, 2028), own('2027'));
  assert.deepEqual(yearOf('', true, 2028), own(''), 'no year is a choice too');
  assert.deepEqual(yearOf(undefined, undefined, 2028), auto);
  // Settings from before anyone kept track: a year the app may have put there itself moves on, no other.
  assert.deepEqual(yearOf('2026', undefined, 2028), auto);
  for (const y of ['1998', '2025', '2030', '', 'MMXX']) assert.deepEqual(yearOf(y, undefined, 2028), own(y), y);

  const merge = b.useStore.persist.getOptions().merge!;
  const again = () => { b.flush(); return merge(JSON.parse(b.mem.get('jmaster-settings')!).state, st()); };
  st().setMeta('year', String(now));
  st().setMeta('artist', 'Someone else');
  assert.equal(again().yearTyped, false, 'this year is what it would say anyway');
  b.useStore.setState({ meta: { ...st().meta, year: String(now - 1) } });
  assert.equal(again().meta.year, String(now), 'last year’s settings');
  assert.equal(again().meta.artist, 'Someone else');
  st().setMeta('year', '1998');
  assert.equal(again().meta.year, '1998');
  st().setMeta('year', String(now));
});

test('a project keeps the year it was saved with, and does not pass it on', async () => {
  const now = new Date().getFullYear();
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\p.jmaster'; };
  await st().saveProject();
  delete b.bridge.saveProjectFile;
  const file = JSON.parse(saved);
  const openWith = (over: object) => st().loadFile(new TextEncoder().encode(JSON.stringify({ ...file, ...over })).buffer, 'p.jmaster', null);
  const merge = b.useStore.persist.getOptions().merge!;
  const next = () => { b.flush(); return merge(JSON.parse(b.mem.get('jmaster-settings')!).state, st()).meta.year; };
  await openWith({ meta: { ...file.meta, year: String(now - 1) }, yearTyped: undefined });
  assert.equal(st().meta.year, String(now - 1));
  assert.equal(next(), String(now));
  await st().loadFile(new ArrayBuffer(8), 'the next.wav', null);
  assert.equal(st().meta.year, String(now), 'nor to the song opened after it');
  await openWith({ meta: { ...file.meta, year: '1998' }, yearTyped: true });
  assert.equal(next(), '1998');
  await st().loadFile(new ArrayBuffer(8), 'the next.wav', null);
  assert.equal(st().meta.year, '1998');
});
