// What a list makes of its songs: a row says what the song's master gets, the
// open song's included, whenever the list is started and however often a file
// has to be read. The open song is one of them until somebody works on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, CLEAN_CHECKS, CLEAN_DIAG } from './lib/store-harness';
import { PRESETS } from '../src/audio/dsp/params';

const b = await boot();
const st = () => b.useStore.getState();
const OPEN = 'C:\\q\\open.wav';

// A file's first byte: 1 harsh, 2 bass in the sides, 3 an ending that is cut off, 4 all of what the open song has.
const BAD = {
  durationSec: 100, diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6, harshRelDb: -5 }, balanceOffsetDb: 0.84,
  checks: { ...CLEAN_CHECKS, headSilenceSec: 3, abruptEnd: true },
};
const { analyzeBuffers } = b.engine;
b.engine.analyzeBuffers = async (l: Float32Array) => ({
  ...await analyzeBuffers(l),
  ...(l[0] === 3 ? { checks: { ...CLEAN_CHECKS, abruptEnd: true } } : l[0] === 4 ? BAD : {}),
});

async function settled(pred: () => boolean, ms = 2000): Promise<void> {
  const until = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > until) throw new Error('timed out waiting');
    await sleep(3);
  }
}
const scanned = () => settled(() => st().batchItems.every((it: any) => it.scanned));
const CODE: Record<string, number> = { 'harsh.wav': 1, 'bassy.wav': 2, 'cut.wav': 3, 'open.wav': 4, 'next.wav': 4 };
const there = (n: string) => b.files.set(`C:\\q\\${n}`, new Uint8Array([CODE[n] ?? 0]).buffer);
async function list(...names: string[]): Promise<void> {
  for (const n of names) there(n);
  b.bridge.pickFiles = async () => names.map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  await st().addBatchFiles();
}
/** The faulty song open, with nothing done to it, and in a list. */
async function begin(over: Record<string, unknown> = {}, names = ['open.wav', 'harsh.wav']): Promise<void> {
  const initial: any = b.useStore.getInitialState();
  st().clearBatch();
  b.useStore.setState({
    batchDir: 'C:\\out', toasts: [], houseSound: initial.houseSound,
    ...Object.fromEntries(['macros', 'sliderFixes', 'presetId', 'lastPresetId', 'presetAmount', 'targetLufs', 'ceilingDb', 'platformId', 'clipMode', 'advEq', 'stems', 'autoFix', 'houseEvery', 'activeSlot', 'snapshots'].map((k) => [k, initial[k]])),
    ...over,
  });
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'open.wav', OPEN);
  await sleep(5);
  await list(...names);
  b.renders.length = 0;
  b.tick(5000);
}
/** What a song's row says: the fixes it counts and its tick, or that it goes out as you have it. */
const row = (i = 0): unknown => {
  const it = st().batchItems[i];
  return b.mod.asItStands(st(), it) ? 'as you have it' : [b.mod.itemFixes(it).map((f: any) => f.id).join(' '), it.fixesEnabled ?? true];
};
const tick = (i = 0) => st().toggleItemFixes(st().batchItems[i].id);
/** Which of its fixes the master of the open song has. */
const fixesOf = (p: any): string =>
  [p.bassMono && 'bassmono', p.balanceDb === -0.8 && 'balance', p.smooth >= 0.5 && 'smooth', p.trimStartSec === 2.95 && 'trim', p.fadeOutSec > 0 && 'fadeout'].filter(Boolean).join(' ');
async function mastered(i = 0): Promise<string> {
  b.renders.length = 0;
  await st().startBatch();
  return fixesOf(b.renders[i].params);
}
const ALL = 'bassmono balance smooth trim';
const own = () => [st().bassMono, st().balanceDb, st().macros.smooth, st().trimStartSec];
/** Saved, and opened again as another run of the app would. */
async function reopened(): Promise<void> {
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  const proj = JSON.parse(saved);
  // Which song a curve was fitted to is known only until the app closes.
  proj.console.matchEqGains = proj.console.matchEqGains.map((g: number) => g + 1e-9);
  b.next.source = BAD;
  await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
  await scanned();
}

test('the open song that nobody has worked on gets its fixes like the others, as its row says', async () => {
  await begin();
  await scanned();
  assert.deepEqual(row(), [ALL, true]);
  assert.deepEqual(row(1), ['smooth', true]);
  // How loud the list is to be is nothing done to the song.
  st().nudgeTarget(3);
  st().setClipMode('soft');
  assert.deepEqual(row(), [ALL, true]);
  assert.equal(await mastered(), ALL);
  assert.equal(b.renders[0].params.targetLufs, -11);
  assert.deepEqual(own(), [false, 0, 0, 0], 'its own console is left alone');

  tick();
  assert.deepEqual(row(), [ALL, false]);
  assert.equal(await mastered(), '');
  tick();
  assert.deepEqual(row(), [ALL, true]);
});

test('however early the list is started', async () => {
  await begin();
  assert.equal(await mastered(), ALL);
  assert.deepEqual(row(), [ALL, true]);
});

test('once it has been worked on it goes out as you have it, and the list takes nothing from it', async () => {
  await begin();
  await scanned();
  const kept = () => b.mod.albumView(st()).rows[0].keptSec;
  assert.equal(kept(), 97.05, 'on an album without its silence');
  st().setMacro('density', 0.4);
  assert.equal(row(), 'as you have it');
  assert.equal(kept(), 100);
  assert.equal(await mastered(), '', 'what was offered and left stays left');

  b.tick(5000);
  st().fixIssue('bassmono');
  st().setBalance(-0.6);
  assert.equal(await mastered(), 'bassmono');
  assert.deepEqual([b.renders[0].params.balanceDb, b.renders[0].params.density], [-0.6, 0.4]);
  assert.equal(b.renders[1].params.smooth >= 0.5, true, 'the others get theirs');
  // A style picked in its row is on top of what was put right.
  st().setBatchItemPreset(st().batchItems[0].id, 'metal');
  assert.equal(await mastered(), 'bassmono');
  assert.equal(b.renders[0].params.density, PRESETS.find((p) => p.id === 'metal')!.macros.density);

  // All of it taken back, it is as it came, and one of them again.
  while (st().undoDepth > 0) st().undo();
  assert.deepEqual(row(), [ALL, true]);
  st().redo();
  assert.equal(row(), 'as you have it');
});

test('fixed on opening, its tick is still its own: ticked with them, unticked without', async () => {
  await begin({ autoFix: true });
  await scanned();
  const fixed = [true, -0.8, 0.5, 2.95];
  assert.deepEqual(own(), fixed);
  assert.deepEqual(row(), [ALL, true]);
  assert.equal(await mastered(), ALL);
  tick();
  assert.deepEqual(row(), [ALL, false]);
  assert.equal(await mastered(), '');
  assert.deepEqual(own(), fixed, 'as it plays is left alone');
  tick();

  // Taken off by hand they stay off, and put back it is as it was opened.
  st().undo();
  assert.deepEqual(own(), [false, 0, 0, 0]);
  assert.equal(row(), 'as you have it');
  assert.equal(await mastered(), '');
  st().redo();
  assert.deepEqual(row(), [ALL, true]);
});

test('a song comes out of a list with the same fixes as on its own', async () => {
  await begin({ autoFix: true });
  st().setBatchSuits(false);
  await st().startBatch();
  const listed = b.renders[0].params, alone = b.mod.chainParamsFrom(st());
  for (const k of ['bassMono', 'balanceDb', 'smooth', 'width', 'trimStartSec', 'trimEndSec', 'fadeInSec', 'fadeOutSec', 'sourceFix', 'airRestore', 'deshimmer']) {
    assert.deepEqual(listed[k], alone[k], k);
  }
});

test('what was switched off after “Master it for me” is not put in by a list, also when its project is opened again', async () => {
  await begin();
  await st().masterIt();
  assert.equal(row(), 'as you have it');
  assert.equal(await mastered(), ALL);
  for (const id of ['style', ...ALL.split(' ')]) st().setChange(id, false);
  assert.equal(await mastered(), '');
  // All of it taken back is a song nobody has worked on.
  st().undoMasterIt();
  assert.deepEqual(row(), [ALL, true]);
  st().undo();
  assert.equal(row(), 'as you have it');
  await reopened();
  assert.equal(row(), 'as you have it');
  assert.equal(await mastered(), '');
});

test('a list makes the same of the open song after its project was closed and opened', async () => {
  const song = { name: 'a', lufs: -10, sideRatioDb: -8, bands: new Array(30).fill(0).map((_, i) => (i % 2 ? 1 : 0)) };
  const mine = { houseEvery: true, houseSound: { name: 'Mine', songs: [song, { ...song, name: 'b' }] } };
  for (const [what, over, act, want] of [
    ['nothing done to it', {}, () => undefined, ALL],
    ['only its loudness', {}, () => st().nudgeTarget(2), ALL],
    ['fixed on opening', { autoFix: true }, () => undefined, ALL],
    ['fixed on opening and taken back', { autoFix: true }, () => st().undo(), ''],
    ['matched to your releases on opening', mine, () => settled(() => st().matchEqGains.length > 0), ALL],
    ['one thing put right by hand', {}, () => st().fixIssue('bassmono'), 'bassmono'],
    ['put right and undone', {}, () => { st().fixIssue('bassmono'); st().unfixIssue('bassmono'); }, ''],
  ] as [string, Record<string, unknown>, () => unknown, string][]) {
    for (const suits of [true, false]) {
      await begin(over);
      await act();
      await scanned();
      st().setBatchSuits(suits);
      const before = row(), style = b.mod.itemStyle(st(), st().batchItems[0])?.preset.id;
      assert.equal(await mastered(), want, what);
      const first = b.renders[0].params;
      await reopened();
      assert.deepEqual(row(), before, what);
      assert.equal(b.mod.itemStyle(st(), st().batchItems[0])?.preset.id, style, what);
      assert.equal(await mastered(), want, what);
      const again = b.renders[0].params;
      assert.deepEqual({ ...again, matchEqGains: 0, advEq: 0 }, { ...first, matchEqGains: 0, advEq: 0 }, what);
      assert.equal(again.matchEqGains.length, first.matchEqGains.length, what);
    }
  }
});

test('a project from before 3.4 goes out as it was left', async () => {
  await begin();
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  const proj = JSON.parse(saved);
  assert.deepEqual(proj.track.work, { song: false, A: 'no', B: 'no' });
  delete proj.track.work;
  b.next.source = BAD;
  await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
  assert.equal(row(), 'as you have it');
  assert.equal(await mastered(), '');
});

test('a style left over from the song before is nothing done to this one', async () => {
  await begin();
  st().applyPreset('metal');
  assert.equal(row(), 'as you have it');
  // The next song starts out with it, and so do the others.
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'next.wav', 'C:\\q\\next.wav');
  await list('next.wav');
  await scanned();
  assert.deepEqual([row(), row(2)], [[ALL, true], [ALL, true]], 'and the song before it is no longer open');
  st().setBatchSuits(true);
  assert.equal(b.mod.itemStyle(st(), st().batchItems[2])?.preset.id, b.mod.itemStyle(st(), st().batchItems[0])?.preset.id);
  assert.ok(b.mod.itemStyle(st(), st().batchItems[2]), 'each its own: the open one too');
  st().setBatchSuits(false);
  await st().startBatch();
  assert.deepEqual([...new Set(b.renders.map((r) => r.params.density))], [st().macros.density], 'or the same for all');
});

test('the curve that every new song gets is nothing done to it either', async () => {
  const song = { name: 'a', lufs: -10, sideRatioDb: -8, bands: new Array(30).fill(0).map((_, i) => (i % 2 ? 1 : 0)) };
  await begin({ houseEvery: true, houseSound: { name: 'Mine', songs: [song, { ...song, name: 'b' }] } });
  await settled(() => st().matchEqGains.length > 0);
  await scanned();
  assert.deepEqual(row(), [ALL, true]);
  assert.equal(await mastered(), ALL);
  assert.ok(b.renders.every((r) => r.params.matchEqGains.length > 0), 'they all have one');
  // With a style for each it gets one too, on top of its curve, as they do.
  st().setBatchSuits(true);
  assert.ok(b.mod.itemStyle(st(), st().batchItems[0]));
  // No longer for every song, it is the only one with a curve: it keeps it, and gets its fixes and its style all the same.
  st().setHouseEvery(false);
  assert.deepEqual(row(), [ALL, true]);
  assert.ok(b.mod.itemStyle(st(), st().batchItems[0]));
  assert.equal(await mastered(), ALL);
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains.length > 0), [true, false]);
  st().setHouseEvery(true);
  // Taken off by hand, it stays off.
  st().undo();
  assert.equal(row(), 'as you have it');
  await mastered();
  assert.deepEqual(b.renders[0].params.matchEqGains, []);
  // It is not in the settings that start out as a copy: once it is back, those are as they came.
  st().redo();
  st().clearMatch();
  other();
  other();
  st().undo();
  other();
  assert.deepEqual(row(), [ALL, true]);
});

test('nor is the curve of a reference song that is still loaded: it stays, and the rest is as for the others', async () => {
  await begin();
  b.engine.requestSourceProfile = (own => async () => ({ ...await own(), bands: new Float32Array(30).fill(0).map((_, i) => (i < 8 ? -4 : 0)) }))(b.engine.requestSourceProfile);
  await st().loadReference(new File([new Uint8Array(8)], 'ref.wav'));
  st().applyMatch();
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'next.wav', 'C:\\q\\next.wav');
  await settled(() => st().matchEqGains.length > 0);
  st().clearBatch();
  await list('next.wav', 'harsh.wav');
  st().setBatchSuits(true);
  await scanned();
  for (const when of ['as opened', 'from its project']) {
    assert.deepEqual([b.mod.worked(st()), row(), st().batchSuits], ['no', [ALL, true], true], when);
    const style = b.mod.itemStyle(st(), st().batchItems[0]);
    assert.ok(style, 'it gets the style that suits it');
    assert.equal(await mastered(), ALL);
    assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [st().matchEqGains, []]);
    assert.ok(st().matchEqGains.some((g: number) => Math.abs(g) > 0.5));
    assert.equal(b.renders[0].params.tone, style.preset.macros.tone * style.amount);
    await reopened();
  }
  // Taken off by hand, it is gone from the list as well, and the song goes out as you have it.
  st().clearMatch();
  assert.equal(row(), 'as you have it');
  assert.equal(await mastered(), '');
  assert.deepEqual(b.renders[0].params.matchEqGains, []);
});

test('an edit from before the curve came is no way around having taken it off', async () => {
  const song = { name: 'a', lufs: -10, sideRatioDb: -8, bands: new Array(30).fill(0).map((_, i) => (i % 2 ? 1 : 0)) };
  const { requestSourceProfile } = b.engine;
  b.engine.requestSourceProfile = async () => { await sleep(30); return requestSourceProfile(); };
  await begin({ houseEvery: true, houseSound: { name: 'Mine', songs: [song, { ...song, name: 'b' }] } });
  st().setMacro('density', 0.4);
  await settled(() => st().matchEqGains.length > 0);
  st().undo();
  st().undo();
  assert.deepEqual([st().macros.density, st().matchEqGains, st().undoDepth], [0, [], 0]);
  assert.equal(row(), 'as you have it');
  b.engine.requestSourceProfile = requestSourceProfile;
});

test('the other settings, A or B, picked by hand are work on the song', async () => {
  await begin();
  await scanned();
  st().setMacro('density', 0.4);
  st().copyToOtherSlot();
  st().undo();
  assert.deepEqual(row(), [ALL, true]);
  st().switchSlot('B');
  assert.equal(st().macros.density, 0.4);
  assert.equal(row(), 'as you have it');
  st().switchSlot('A');
});

const other = () => st().switchSlot(st().activeSlot === 'A' ? 'B' : 'A');

test('a look at the other settings and back is no work on the song', async () => {
  // The last song had a sound of its own in A and one in B; this one opens in A.
  await begin();
  st().setMacro('density', 0.2);
  other();
  st().setMacro('density', 0.6);
  other();
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'next.wav', 'C:\\q\\next.wav');
  st().clearBatch();
  await list('next.wav');
  await scanned();
  st().setBatchSuits(false);
  const overview = () => b.mod.worked(st());
  assert.deepEqual([row(), overview(), st().macros.density], [[ALL, true], 'no', 0.2]);
  for (let i = 0; i < 2; i++) {
    other();
    assert.deepEqual([row(), overview(), st().macros.density], ['as you have it', 'yes', 0.6], 'the other sound is one you picked');
    other();
    assert.deepEqual([row(), overview(), st().macros.density], [[ALL, true], 'no', 0.2]);
  }
  assert.equal(await mastered(), ALL);

  // What is done to its sound in B is done there and nowhere else, …
  other();
  st().setAdvBand(1, { gainDb: 2 });
  other();
  assert.deepEqual(row(), [ALL, true]);
  // … and what is done to the song itself is done in both.
  other();
  b.tick(5000);
  st().setTrim('start', 7);
  other();
  assert.equal(row(), 'as you have it');
  st().undo();
  assert.deepEqual([st().activeSlot, st().trimStartSec, row()], ['B', 0, 'as you have it']);
  other();
  assert.deepEqual(row(), [ALL, true]);
  st().redo();
  other();
  assert.deepEqual([st().activeSlot, st().trimStartSec, row()], ['A', 7, 'as you have it']);
});

test('settings that sound the same, or are only louder, are nothing done to it', async () => {
  await begin();
  await scanned();
  // Never used, B starts out as A is.
  other();
  assert.deepEqual([row(), b.mod.worked(st())], [[ALL, true], 'no']);
  st().nudgeTarget(3);
  assert.deepEqual([row(), b.mod.worked(st())], [[ALL, true], 'loudness']);
  other();
  assert.deepEqual([row(), b.mod.worked(st()), st().targetLufs], [[ALL, true], 'no', -14]);
  // Taken back and done again, it is only its loudness still, and louder after work is work.
  st().undo();
  assert.deepEqual([st().activeSlot, b.mod.worked(st())], ['B', 'no']);
  st().redo();
  assert.deepEqual([b.mod.worked(st()), st().targetLufs], ['loudness', -11]);
  st().setMacro('density', 0.4);
  st().nudgeTarget(-1);
  assert.equal(b.mod.worked(st()), 'yes');
  st().undo();
  st().undo();
  // The next song opens in B, and A is only quieter.
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'next.wav', 'C:\\q\\next.wav');
  assert.equal(b.mod.worked(st()), 'no');
  other();
  assert.deepEqual([b.mod.worked(st()), st().targetLufs], ['loudness', -14]);
});

test('and any setting that is heard is', async () => {
  const eq = (over: object) => st().setAdvBand(1, over);
  const differ: [string, () => void, string][] = [
    ['nothing', () => undefined, 'no'], ['a slider', () => st().setMacro('tone', 0.2), 'yes'], ['the equaliser', () => eq({ gainDb: 2 }), 'yes'],
    ['a band that does nothing', () => eq({ freq: 300 }), 'no'], ['a stem', () => st().setStem('bass', 1), 'yes'],
    ['the limit', () => st().nudgeCeiling(-0.5), 'loudness'], ['the clipping', () => st().setClipMode('soft'), 'loudness'],
  ];
  for (const [what, step, want] of differ) {
    await begin();
    other();
    step();
    other();
    b.next.source = BAD;
    await st().loadFile(new ArrayBuffer(8), 'next.wav', 'C:\\q\\next.wav');
    assert.equal(b.mod.worked(st()), 'no', what);
    other();
    assert.equal(b.mod.worked(st()), want, what);
  }
});

test('settings copied over take along what was done to the song in them', async () => {
  await begin();
  await scanned();
  other();
  other();
  st().setMacro('density', 0.4);
  st().copyToOtherSlot();
  st().undo();
  assert.deepEqual([row(), st().macros.density], [[ALL, true], 0]);
  other();
  assert.deepEqual([row(), st().macros.density], ['as you have it', 0.4]);
  // And the other way round: as it came.
  other();
  st().copyToOtherSlot();
  other();
  assert.deepEqual([row(), st().macros.density], [[ALL, true], 0]);
});

test('what is done to the song and taken back leaves nothing in settings that were first looked at meanwhile', async () => {
  // Each of these is the song's alone; a fix through a slider is in the sound that is copied, too.
  const steps: [string, () => void, boolean][] = [
    ['a cut', () => st().setTrim('start', 7), false], ['a fix', () => st().fixIssue('bassmono'), false],
    ['a line', () => st().drawRide('air', [10, 0, 20, 0.5], 'one'), false], ['a slider’s fix', () => st().fixIssue('smooth'), true],
    ['its style', () => st().applyPreset('rock'), true], ['Master it for me', () => st().masterIt(), true],
    ['a match', () => { b.useStore.setState({ matchRef: { name: 'ref.wav', lufs: -8, sideRatioDb: -8, bands: [], deltaGains: [1, 0], suggestedWidth: 1.4 } }); st().applyMatch(); }, true],
  ];
  for (const [what, step, stays] of steps) {
    for (const over of [() => other(), () => st().copyToOtherSlot()]) {
      await begin();
      await scanned();
      await step();
      over();
      if (st().activeSlot === 'A') other();
      assert.deepEqual([st().activeSlot, row()], ['B', 'as you have it'], what);
      st().undo();
      assert.deepEqual([st().activeSlot, row()], ['A', [ALL, true]], what);
      other();
      assert.deepEqual(row(), stays ? 'as you have it' : [ALL, true], what);
      b.useStore.setState({ matchRef: null });
    }
  }
});

test('a slider that is switched on with its line is work in both settings', async () => {
  await begin();
  await scanned();
  st().drawRide('air', [10, 0, 20, 0.5], 'line');
  while (st().undoDepth > 0) st().undo();
  other();
  b.tick(5000);
  st().setModule('air', 0.3, [10, 0, 20, 0.5]);
  other();
  assert.deepEqual([st().macros.air, st().rides.air, row()], [0, [10, 0, 20, 0.5], 'as you have it']);
  st().undo();
  other();
  assert.deepEqual([st().rides, row()], [{}, [ALL, true]]);
  other();
  st().setModule('air', 0.9, undefined);
  other();
  assert.deepEqual(row(), [ALL, true], 'the slider alone is B’s');
});

test('a project knows what was done in which of the two', async () => {
  await begin();
  await scanned();
  other();
  st().setMacro('density', 0.4);
  await reopened();
  assert.deepEqual([st().activeSlot, st().macros.density, row()], ['B', 0.4, 'as you have it']);
  other();
  assert.deepEqual([st().macros.density, row()], [0, [ALL, true]]);
  assert.equal(await mastered(), ALL);
  // A project from before 3.4 says nothing of it: as it was left, in both.
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  const proj = JSON.parse(saved);
  for (const work of [undefined, 7, { song: 'no', A: 'never' }]) {
    proj.track.work = work;
    b.next.source = BAD;
    await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
    assert.deepEqual([st().work, row()], [{ song: true, A: 'yes', B: 'yes' }, 'as you have it']);
    other();
    assert.equal(row(), 'as you have it');
  }
});

test('nor does it lose that while its song can’t be found, and it is not second-guessed', async () => {
  await begin();
  await scanned();
  other();
  st().setMacro('density', 0.4);
  other();
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  const work = { song: false, A: 'no', B: 'yes' }, text = new TextEncoder().encode(saved).buffer;
  assert.deepEqual(JSON.parse(saved).track.work, work);
  // Nothing is fixed on opening, though that is asked for by now: it comes as it was left.
  st().setAutoFix(true);
  b.useStore.setState({ toasts: [] });
  b.next.source = BAD;
  await st().loadFile(text, 'p.jmaster', null);
  assert.deepEqual([st().work, st().bassMono, st().undoDepth, b.toasts()], [work, false, 0, ['[run] Project opened']]);
  b.files.delete(OPEN);
  b.useStore.setState({ loaded: false, source: null, trackPath: null });
  await st().loadFile(text, 'p.jmaster', null);
  await st().saveProject();
  assert.deepEqual([JSON.parse(saved).track.name, JSON.parse(saved).track.work], ['open.wav', work], 'saved while it waits');
  b.next.source = BAD;
  await st().loadFile(new ArrayBuffer(8), 'open.wav', 'D:\\moved\\open.wav');
  assert.deepEqual([st().work, st().bassMono, st().undoDepth], [work, false, 0]);
  st().setAutoFix(false);
});

test('other settings first looked at while it waits for its song are as worked on as its own', async () => {
  for (const copy of [() => undefined, () => st().copyToOtherSlot()]) {
    await begin();
    await scanned();
    st().setMacro('density', 0.4);
    let saved = '';
    b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
    await st().saveProject();
    b.files.delete(OPEN);
    b.useStore.setState({ loaded: false, source: null, trackPath: null });
    await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', null);
    copy();
    other();
    await st().saveProject();
    const work = { song: false, A: 'yes', B: 'yes' };
    assert.deepEqual(JSON.parse(saved).track.work, work);
    b.next.source = BAD;
    await st().loadFile(new ArrayBuffer(8), 'open.wav', 'D:\\moved\\open.wav');
    assert.deepEqual([st().activeSlot, st().macros.density, st().work], ['B', 0.4, work]);
  }
});

test('a project whose song isn’t found leaves nothing done to the one that is open', async () => {
  await begin();
  await scanned();
  st().setMacro('density', 0.4);
  st().fixIssue('bassmono');
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  const proj = JSON.parse(saved);
  Object.assign(proj.track, { name: 'gone.wav', path: 'C:\\q\\gone.wav' });
  await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
  await scanned();
  // Its fixes went, and its settings are the project’s now.
  assert.deepEqual([st().source.name, st().bassMono, st().undoDepth, row()], ['open.wav', false, 0, [ALL, true]]);
});

test('a row counts only what the list puts right', async () => {
  await begin();
  await list('cut.wav');
  await scanned();
  assert.deepEqual(st().batchItems[2].fixes.map((f: any) => f.id), ['fadeout']);
  assert.deepEqual(row(2), ['', true], 'an ending is for you to decide');
  await st().startBatch();
  assert.equal(b.renders[2].params.fadeOutSec, 0);
});

test('a song that couldn’t be read is listened to when it can, before it is mastered', async () => {
  // Its drive was away when it was added, …
  await begin();
  await list('bassy.wav');
  b.files.delete('C:\\q\\bassy.wav');
  await scanned();
  assert.equal(st().batchItems[2].error, 'Can’t read this file');
  const view = () => b.mod.albumView(st());
  assert.deepEqual([view().waiting, view().rows.map((r: any) => r.unreadable)], [0, [false, false, true]], 'the album says so instead of measuring for ever');
  await st().startBatch();
  assert.deepEqual(st().batchItems.map((it: any) => it.status), ['done', 'done', 'failed']);
  // … and is back now.
  there('bassy.wav');
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 1);
  assert.equal(b.renders[0].params.bassMono, true, 'put right like the others');
  assert.deepEqual([st().batchItems[2].status, st().batchItems[2].error], ['done', undefined]);
  assert.deepEqual([view().waiting, view().rows[2].unreadable, view().rows[2].keptSec], [0, false, 100]);
});

test('nor is it said of a song that has just been mastered', async () => {
  // Its drive was away when the list was looked through, and is back when it is opened and worked on.
  await begin({}, ['harsh.wav', 'bassy.wav']);
  b.files.delete('C:\\q\\bassy.wav');
  await scanned();
  there('bassy.wav');
  await st().loadFile(new Uint8Array([2]).buffer, 'bassy.wav', 'C:\\q\\bassy.wav');
  st().setMacro('density', 0.4);
  assert.equal(row(1), 'as you have it');
  await st().startBatch();
  assert.deepEqual([st().batchItems[1].status, st().batchItems[1].error], ['done', undefined]);
  await st().loadFile(new Uint8Array([1]).buffer, 'harsh.wav', 'C:\\q\\harsh.wav');
  const seen = b.mod.albumView(st()).rows[1];
  assert.deepEqual([seen.unreadable, seen.keptSec, row(1)], [false, 100, ['bassmono', true]]);
});

test('and so it is on a CD image', async () => {
  await begin();
  await list('bassy.wav');
  b.files.delete('C:\\q\\bassy.wav');
  await scanned();
  const { writeFileNew, appendFile, patchFile, commitFile } = b.bridge;
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string) => `${dir}\\${name}`, appendFile: async () => undefined, patchFile: async () => undefined,
    commitFile: async (p: string) => p,
  });
  there('bassy.wav');
  await st().assembleAlbum();
  assert.equal(b.renders.length, 3, b.toasts().join(' | '));
  assert.equal(b.renders[2].params.bassMono, true);
  assert.deepEqual([st().batchItems[2].error, st().batchItems[2].phase], [undefined, '']);
  Object.assign(b.bridge, { writeFileNew, appendFile, patchFile, commitFile });
});

test('a CD image goes by the console as it is once its folder has been picked', async () => {
  await begin();
  await scanned();
  b.useStore.setState({ batchDir: null });
  const { writeFileNew, appendFile, patchFile, commitFile, chooseDirectory } = b.bridge;
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string) => `${dir}\\${name}`, appendFile: async () => undefined, patchFile: async () => undefined,
    commitFile: async (p: string) => p,
    // The song is still being worked on behind the window that asks for it.
    chooseDirectory: async () => { st().setMacro('density', 0.7); st().setTrim('start', 7); return 'C:\\picked'; },
  });
  await st().assembleAlbum();
  const out = b.renders.map((r) => r.params);
  assert.deepEqual([out[0].density, out[0].trimStartSec, st().albumResult?.imagePath?.startsWith('C:\\picked')], [0.7, 7, true], b.toasts().join(' | '));
  // Nothing picked, nothing made.
  b.useStore.setState({ batchDir: null });
  b.bridge.chooseDirectory = async () => null;
  b.renders.length = 0;
  await st().assembleAlbum();
  assert.equal(b.renders.length, 0);
  Object.assign(b.bridge, { writeFileNew, appendFile, patchFile, commitFile, chooseDirectory });
});

test('nothing goes out while the open song is about to change', async () => {
  await begin();
  await scanned();
  const { startExport } = b.engine, { writeFileNew, appendFile, patchFile } = b.bridge;
  let exports = 0;
  b.engine.startExport = () => { exports++; };
  Object.assign(b.bridge, { writeFileNew: async () => '', appendFile: async () => undefined, patchFile: async () => undefined });
  const held = async (what: string) => {
    b.useStore.setState({ toasts: [] });
    st().startExport('m.wav', 'm');
    await st().startBatch();
    await st().assembleAlbum();
    assert.deepEqual(b.toasts(), Array(3).fill(`[warn] ${what}. Try again when that is done.`));
  };
  // Another song on its way in: the one that is open, worked on or not, is about to go.
  let read!: (bytes: ArrayBuffer) => void;
  const opening = st().loadFile(new Promise<ArrayBuffer>((done) => { read = done; }), 'next.wav', 'C:\\q\\next.wav');
  await held('A song is still being opened');
  read(new ArrayBuffer(8));
  await opening;
  // “Master it for me” listens first: what it sets is the sound a whole list gets.
  const listening = st().masterIt();
  await held('The open song is still being listened to');
  await listening;
  assert.deepEqual([b.renders.length, exports], [0, 0]);
  st().startExport('m.wav', 'm');
  assert.equal(exports, 1, 'and then it does');
  b.useStore.setState({ exporting: null });
  b.engine.startExport = startExport;
  Object.assign(b.bridge, { writeFileNew, appendFile, patchFile });
});

test('a list waits for “Master it for me”: the sound it is about to set is the sound they all get', async () => {
  await begin();
  await scanned();
  st().setBatchSuits(false);
  const busy = st().masterIt();
  await st().startBatch();
  assert.equal(b.renders.length, 0);
  await busy;
  await st().startBatch();
  assert.deepEqual([...new Set(b.renders.map((r) => r.params.density))], [st().macros.density]);
  assert.ok(st().macros.density > 0);
});

test('a run that was quicker than the scan leaves nothing unmeasured', async () => {
  // Pressed at once: also the song that goes out as you have it is listened to on the way.
  await begin({}, ['harsh.wav', 'open.wav']);
  st().setMacro('density', 0.4);
  st().setBatchSuits(true);
  assert.deepEqual(st().batchItems.map((it: any) => b.mod.getsSuited(st(), it)), [true, false], 'nothing to wait for in its row');
  let early: boolean | undefined;
  const { renderBuffers } = b.engine;
  b.engine.renderBuffers = async (...a: unknown[]) => { const out = await renderBuffers(...a); early = st().batchItems[1].scanned; return out; };
  await st().startBatch();
  b.engine.renderBuffers = renderBuffers;
  assert.equal(early, true, 'its file is read only once');
  const open = st().batchItems[1];
  assert.deepEqual([open.status, open.phase, open.error, open.durationSec], ['done', 'Done', undefined, 100]);
  const view = b.mod.albumView(st());
  assert.deepEqual([view.waiting, view.rows[1].keptSec], [0, 100]);
  st().suggestAlbumOrder();
  assert.equal(st().albumOrder?.length, 2);
});
