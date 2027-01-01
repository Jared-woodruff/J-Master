// The console's state: what a load resets, what A/B and undo carry, what a
// project brings back, and what the batch renders each track with.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, CLEAN_CHECKS, CLEAN_DIAG, type Booted } from './lib/store-harness';
import { PRESETS } from '../src/audio/dsp/params';
import { styleChanged } from '../src/state/changes';
import { stepStatus } from '../src/lib/step-status';

let b: Booted;
before(async () => { b = await boot(); });
const st = () => b.useStore.getState();

async function load(name: string, over: Record<string, unknown> = {}, path: string | null = null): Promise<void> {
  b.next.source = over;
  await st().loadFile(new ArrayBuffer(8), name, path);
  await sleep(0);
}

/** A console with nothing dialled in, on a fresh track. */
async function fresh(name = 'fresh.wav'): Promise<void> {
  b.useStore.setState({
    batchRunning: false, albumAssembling: null, exporting: null, batchOpen: false, place: 'start',
    autoFix: false, matchRef: null, snapshots: { A: null, B: null }, activeSlot: 'A', presetAmount: 1,
    clipMode: 'off', toasts: [],
  });
  st().applyPreset('flat');
  await load(name);
  b.tick(5000);
}

test('a new track keeps the sound and starts with no corrections', async () => {
  await fresh('one.wav');
  st().setMacro('tone', 0.4);
  st().setClipMode('soft');
  st().setBalance(1.5);
  st().setFade('in', 2);
  st().setTrim('start', 5);
  st().setAirRestore(0.5);
  assert.ok(st().undoDepth > 0);
  await load('two.wav');
  const s = st();
  assert.equal(s.macros.tone, 0.4);
  assert.equal(s.clipMode, 'soft');
  assert.equal(s.balanceDb, 0);
  assert.equal(s.fadeInSec, 0);
  assert.equal(s.trimStartSec, 0);
  assert.equal(s.airRestore, 0);
  // Undo belongs to the track it was made on.
  assert.equal(s.undoDepth, 0);
});

test('A/B slots carry the sound, never the track corrections', async () => {
  await fresh();
  st().setMacro('air', 0.5);
  st().setBalance(2);
  st().switchSlot('B');
  assert.equal(st().macros.air, 0.5, 'an empty slot starts from what is on the console');
  st().setMacro('air', 0.1);
  st().setAdvBand(2, { gainDb: 3 });
  st().switchSlot('A');
  assert.equal(st().macros.air, 0.5);
  assert.equal(st().advEq[2].gainDb, 0);
  assert.equal(st().balanceDb, 2, 'the balance fix stays with the track');
  st().switchSlot('B');
  assert.equal(st().macros.air, 0.1);
  assert.equal(st().advEq[2].gainDb, 3);
  assert.equal(st().balanceDb, 2);
  for (const slot of ['A', 'B'] as const) {
    const snap = st().snapshots[slot];
    if (snap) for (const k of ['balanceDb', 'bassMono', 'matchEqGains', 'fadeInSec', 'trimStartSec']) assert.ok(!(k in snap), `${slot} holds ${k}`);
  }
});

test('undo returns to the slot the step was made in', async () => {
  await fresh();
  st().setMacro('tone', 0.3);
  b.tick(1000);
  st().switchSlot('B');
  st().setMacro('tone', -0.5);
  b.tick(1000);
  st().switchSlot('A');
  assert.equal(st().macros.tone, 0.3);
  st().undo();
  assert.equal(st().activeSlot, 'B');
  assert.equal(st().macros.tone, 0.3, 'B is back to where it started');
  st().undo();
  assert.equal(st().activeSlot, 'A');
  assert.equal(st().macros.tone, 0);
  st().switchSlot('B');
  assert.equal(st().macros.tone, 0.3, 'undoing A left B alone');
});

test('a knob moved in A then in B is two steps, however fast', async () => {
  await fresh();
  st().setMacro('tone', 0.2);
  st().switchSlot('B');
  st().setMacro('tone', 0.6);
  assert.equal(st().undoDepth, 2);
});

test('actions that change nothing leave the history alone', async () => {
  await fresh();
  const depth = () => st().undoDepth;
  st().setMacro('tone', 0);
  st().setMacro('width', 1);
  st().setStem('bass', 0);
  st().setFade('out', 0);
  st().setClipMode('off');
  st().setBalance(0);
  st().clearTrim();
  st().clearMatch();
  st().setFadeCurve('in', st().fadeInCurve);
  assert.equal(depth(), 0);
  st().applyPlatform('spotify');
  assert.equal(depth(), 1);
  b.tick(1000);
  st().applyPlatform('spotify');
  assert.equal(depth(), 1);
  b.useStore.setState({ targetLufs: -6, ceilingDb: -0.1 });
  st().nudgeTarget(1);
  st().nudgeCeiling(0.1);
  assert.equal(depth(), 1);
});

test('an edit right after a redo is its own step and ends the redo', async () => {
  await fresh();
  st().setMacro('tone', 0.2);
  b.tick(1000);
  st().undo();
  st().redo();
  assert.equal(st().macros.tone, 0.2);
  st().setMacro('tone', 0.5);
  assert.equal(st().undoDepth, 2);
  assert.equal(st().redoDepth, 0);
  st().undo();
  assert.equal(st().macros.tone, 0.2);
});

test('a gesture that carries on after an undo clears what could be redone', async () => {
  await fresh();
  st().setMacro('air', 0.2);
  st().setMacro('tone', 0.1);
  st().undo();
  assert.equal(st().redoDepth, 1);
  st().setMacro('air', 0.3);
  assert.equal(st().redoDepth, 0);
  assert.equal(st().undoDepth, 1);
});

test('Remove the curve keeps the reference song, so undo brings the curve back with it', async () => {
  await fresh();
  const gains = [1, 0, -1, 0, 2, 0, 0, -2, 0, 1];
  b.useStore.setState({
    matchRef: { name: 'ref.wav', lufs: -9, sideRatioDb: -8, bands: new Array(30).fill(0), deltaGains: gains, suggestedWidth: 1.1 },
  });
  st().applyMatch();
  assert.deepEqual(st().matchEqGains, gains);
  b.tick(1000);
  st().clearMatch();
  assert.deepEqual(st().matchEqGains, []);
  assert.equal(st().matchRef.name, 'ref.wav');
  st().undo();
  assert.deepEqual(st().matchEqGains, gains);
  assert.equal(st().matchRef.name, 'ref.wav');
});

test('the preset to revert to follows undo', async () => {
  await fresh();
  st().applyPreset('rock');
  b.tick(1000);
  st().applyPreset('pop');
  assert.equal(st().lastPresetId, 'pop');
  st().undo();
  assert.equal(st().presetId, 'rock');
  assert.equal(st().lastPresetId, 'rock');
  // The genre tag a preset set goes back with it.
  assert.equal(st().meta.genre, 'Rock');
});

test('how much of a style goes in: from none of it to past it', async () => {
  await fresh();
  const rock = PRESETS.find((p) => p.id === 'rock')!;
  st().applyPreset('rock');
  b.tick(1000);
  st().setPresetAmount(0.5);
  let s = st();
  assert.equal(s.presetId, 'rock');
  assert.ok(Math.abs(s.macros.density - rock.macros.density * 0.5) < 1e-3);
  assert.ok(Math.abs(s.macros.width - (1 + (rock.macros.width - 1) * 0.5)) < 1e-3);
  assert.equal(s.targetLufs, rock.targetLufs, 'the delivery spec is not scaled');
  assert.ok(!styleChanged(s), 'less of a style is still that style');
  st().setPresetAmount(0);
  s = st();
  assert.equal(s.macros.density, 0);
  assert.equal(s.macros.width, 1);
  st().setPresetAmount(9);
  assert.equal(st().presetAmount, 1.5);
  b.tick(1000);
  st().undo();
  assert.equal(st().presetAmount, 1, 'one gesture, one step back to the preset as written');
  assert.ok(Math.abs(st().macros.density - rock.macros.density) < 1e-3);
});

test('trim keeps a second at least, and the fades stay inside what is kept', async () => {
  await fresh();   // 200 s
  st().setTrim('start', 10);
  st().setTrim('end', 100);
  st().setFade('in', 80);
  assert.equal(st().fadeInSec, 45);
  st().setFade('out', 30);
  st().setTrim('end', 30);
  assert.equal(st().fadeInSec, 10);
  assert.equal(st().fadeOutSec, 10);
  st().setTrim('end', 200);
  assert.equal(st().trimEndSec, 0, 'an end at the very end is no trim');
  st().setTrim('start', 500);
  assert.equal(st().trimStartSec, 199);
  st().setTrim('end', 50);
  assert.equal(st().trimEndSec, 0, 'the end cannot come before the start');
  st().clearTrim();
  assert.equal(st().trimStartSec, 0);
});

test('Fix all puts in what is recommended, once, as one undo step', async () => {
  await fresh();
  await load('flagged.wav', {
    diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6 },
    checks: { ...CLEAN_CHECKS, headSilenceSec: 2, abruptEnd: true, endLevelDb: -12, cutoffHz: 16000, cutoffDropDb: 40 },
  });
  const ids = st().diagIssues.map((i: any) => i.id);
  assert.deepEqual(ids, ['bassmono', 'air', 'trim', 'fadeout']);
  assert.equal(st().diagIssues.find((i: any) => i.id === 'fadeout').recommended, false, 'a fade-out is offered, never assumed');
  assert.deepEqual(st().applyDiagFixes(), ['Centre the bass', 'Rebuild the top end', 'Cut the silence'], 'it names what it did');
  let s = st();
  assert.equal(s.bassMono, true);
  assert.equal(s.trimStartSec, 1.95);
  assert.equal(s.airRestore, 0.4);
  assert.equal(s.airRestoreHz, 16000);
  assert.equal(s.fadeOutSec, 0);
  assert.equal(s.undoDepth, 1);
  // Again: everything recommended is already in.
  assert.deepEqual(st().applyDiagFixes(), []);
  assert.equal(st().undoDepth, 1);
  st().undo();
  s = st();
  assert.equal(s.bassMono, false);
  assert.equal(s.trimStartSec, 0);
  assert.equal(s.airRestore, 0);
});

test('one fix goes in and comes out by itself, each as its own step', async () => {
  await fresh();
  await load('flagged.wav', {
    diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6 },
    checks: { ...CLEAN_CHECKS, abruptEnd: true, endLevelDb: -12 },
  });
  st().fixIssue('fadeout');
  assert.deepEqual([st().fadeOutSec, st().bassMono], [3, false], 'only the one that was asked for');
  st().fixIssue('fadeout');
  assert.equal(st().undoDepth, 1, 'in already');
  st().fixIssue('bassmono');
  st().unfixIssue('fadeout');
  assert.deepEqual([st().fadeOutSec, st().bassMono, st().undoDepth], [0, true, 3]);
  st().undo();
  assert.deepEqual([st().fadeOutSec, st().bassMono], [3, true]);
});

test('a song with problems opens nothing by itself, over a sheet or anywhere else: it is met on the overview', async () => {
  const { anySheetOpen } = await import('../src/lib/sheets');
  await fresh();
  st().go('eq');
  await load('flagged.wav', { diagnostics: { ...CLEAN_DIAG, harshRelDb: -5 } });
  assert.deepEqual(st().diagIssues.map((i: any) => i.id), ['smooth']);
  assert.equal(st().place, 'start');
  assert.equal(anySheetOpen(st()), false);
  assert.equal(st().macros.smooth, 0, 'and nothing is done to it unasked');
  b.useStore.setState({ batchOpen: true });
  await load('again.wav', { diagnostics: { ...CLEAN_DIAG, harshRelDb: -5 } });
  assert.equal(st().batchOpen, true, 'the sheet that is up stays up');
  b.useStore.setState({ batchOpen: false });
  assert.equal(anySheetOpen(st()), false, 'and nothing waits under it');
});

test('with every new song to be fixed right away, the recommended fixes go in as it opens, and a line says so', async () => {
  await fresh();
  b.useStore.setState({ autoFix: true });
  await load('harsh.wav', {
    diagnostics: { ...CLEAN_DIAG, harshRelDb: -5 },
    checks: { ...CLEAN_CHECKS, abruptEnd: true, endLevelDb: -12 },
  });
  assert.equal(st().place, 'start');
  assert.equal(st().macros.smooth, 0.5);
  assert.equal(st().fadeOutSec, 0, 'not the one that changes the music');
  assert.ok(b.toasts().includes('[run] 1 problem fixed on opening. Clean up shows it.'), b.toasts().join(' | '));
  b.useStore.setState({ autoFix: false });
  st().setMacro('smooth', 0);
});

test('a song is worked on once somebody changes something, not by what it gets on opening', async () => {
  const { workedOn } = await import('../src/lib/step-status');
  const { advEq, stems } = b.useStore.getInitialState();
  b.useStore.setState({ advEq, stems });
  await fresh('one.wav');
  assert.deepEqual([b.mod.worked(st()), workedOn(st())], ['no', false]);
  st().nudgeTarget(2);
  assert.deepEqual([b.mod.worked(st()), workedOn(st())], ['loudness', true], 'the loudness alone will do');
  st().undo();
  assert.deepEqual([b.mod.worked(st()), workedOn(st())], ['no', false], 'taken back, there is nothing to speak of');
  st().redo();
  assert.equal(b.mod.worked(st()), 'loudness');
  st().setMacro('tone', 0.4);
  assert.deepEqual([b.mod.worked(st()), workedOn(st())], ['yes', true]);
  // The next song starts with the same sound, and nobody has touched it.
  await load('two.wav');
  assert.deepEqual([st().macros.tone, b.mod.worked(st()), workedOn(st())], [0.4, 'no', false]);
  // Nor once it is as they left it again.
  st().setMacro('tone', 0.1);
  st().undo();
  assert.deepEqual([st().macros.tone, b.mod.worked(st()), workedOn(st())], [0.4, 'no', false]);
  // Fixed as it opened, because every song is.
  b.useStore.setState({ autoFix: true });
  await load('bass.wav', { diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6 } });
  b.useStore.setState({ autoFix: false });
  assert.deepEqual([st().bassMono, st().undoDepth, b.mod.worked(st()), workedOn(st())], [true, 1, 'no', false]);
  st().undo();
  assert.deepEqual([st().bassMono, b.mod.worked(st())], [false, 'yes'], 'taken off again is somebody’s doing');
  st().redo();
  assert.deepEqual([st().bassMono, b.mod.worked(st())], [true, 'no']);
  st().unfixIssue('bassmono');
  st().fixIssue('bassmono');
  assert.equal(workedOn(st()), true, 'by hand it counts');
  st().setMacro('tone', 0);
});

test('nothing loads under a running batch, project files included', async () => {
  await fresh('keep.wav');
  b.useStore.setState({ batchRunning: true });
  await load('other.wav');
  assert.equal(st().source.name, 'keep.wav');
  await st().loadFile(new TextEncoder().encode('{"app":"J-Master"}').buffer, 'x.jmaster', null);
  assert.equal(st().source.name, 'keep.wav');
  assert.equal(b.toasts().filter((t) => t === '[warn] The list of songs is still being mastered. Open the file when it is done.').length, 2);
  b.useStore.setState({ batchRunning: false });
});

test('the last file asked for is the one that loads', async () => {
  await fresh();
  const first = st().loadFile(new ArrayBuffer(8), 'slow.wav', null);
  const second = st().loadFile(new ArrayBuffer(8), 'quick.wav', null);
  await Promise.all([first, second]);
  assert.equal(st().source.name, 'quick.wav');
  assert.equal(st().loading, false);
  // Even when the first file's bytes arrive after the second's.
  const late = new Promise<ArrayBuffer>((r) => setTimeout(() => r(new ArrayBuffer(8)), 30));
  const a = st().loadFile(late, 'big.wav', null);
  const c = st().loadFile(new ArrayBuffer(8), 'small.wav', null);
  await Promise.all([a, c]);
  assert.equal(st().source.name, 'small.wav');
});

test('Master it for me applies nothing when another song loaded while it was thinking', async () => {
  await fresh('a.wav');
  const slowProfile = b.engine.requestSourceProfile;
  b.engine.requestSourceProfile = async () => { await sleep(30); return slowProfile(); };
  const auto = st().masterIt();
  await load('b.wav');
  await auto;
  b.engine.requestSourceProfile = slowProfile;
  assert.equal(st().presetId, 'flat');
  assert.equal(st().masterItReport, null);
  assert.equal(st().masterItBusy, false);
});

test('Master it for me is one undo step, genre tag and all', async () => {
  await fresh('auto.wav');
  b.useStore.setState((s: any) => ({ meta: { ...s.meta, genre: 'Mine' } }));
  st().go('loudness');
  await st().masterIt();
  assert.equal(st().place, 'start', 'wherever it was asked from, the overview says what it did');
  const report = st().masterItReport;
  assert.ok(report);
  assert.notEqual(st().presetId, 'flat');
  assert.equal(st().undoDepth, 1);
  st().undoMasterIt();
  assert.equal(st().presetId, 'flat');
  assert.equal(st().meta.genre, 'Mine');
  assert.equal(st().masterItReport, null);
  // Ctrl+Z does the same, and an edit made since is undone before it.
  await st().masterIt();
  b.tick(1000);
  st().setBalance(1);
  st().undo();
  assert.ok(st().masterItReport, 'only the balance came back');
  st().undo();
  assert.deepEqual([st().presetId, st().masterItReport], ['flat', null]);
});

test('Master it for me goes easier on a song that is already dense', async () => {
  await fresh();
  await load('dense.wav', { lufs: -7, truePeakDb: -0.2 });   // 6.8 dB peak to loudness
  await st().masterIt();
  assert.equal(st().presetAmount, 0.6);
  assert.match(st().masterItReport.eased, /60%/, 'and says so');
  b.tick(1000);
  st().undo();
  assert.equal(st().presetAmount, 1);
});

// ── projects ──────────────────────────────────────────────────────────
function project(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    app: 'J-Master', fileVersion: 2, savedAt: '2026-01-01T00:00:00Z', track: null,
    console: {
      macros: { tone: 0.25, shape: 0, air: 0.3, smooth: 0, character: 0, density: 0.2, impact: 0, width: 1.1 },
      targetLufs: -11, ceilingDb: -0.8, presetId: null, lastPresetId: 'rock', platformId: null, clipMode: 'soft',
      balanceDb: 2, bassMono: true, fadeInSec: 1, fadeOutSec: 4, trimStartSec: 3, trimEndSec: 150,
      matchEqGains: [], fadeInCurve: 'exp', fadeOutCurve: 'log',
    },
    snapshots: { A: null, B: null }, activeSlot: 'A',
    meta: { artist: 'Someone' },
    export: { format: 'flac', bitDepth: 16, mp3Kbps: 320, opusKbps: 192, rate: 44100, dither: 'shaped' },
    batch: { dir: null, items: [] },
    ...over,
  });
}
const openText = (text: string) => st().loadFile(new TextEncoder().encode(text).buffer, 'p.jmaster', null);

test('a project with no track of its own brings its sound and holds its corrections', async () => {
  await fresh('here.wav');
  st().setMacro('tone', -0.3);
  await openText(project({ track: { name: 'song.wav', path: null } }));
  let s = st();
  assert.equal(s.macros.tone, 0.25);
  assert.equal(s.clipMode, 'soft');
  assert.equal(s.lastPresetId, 'rock');
  assert.equal(s.exportFormat, 'flac');
  assert.equal(s.exportRate, 44100);
  assert.equal(s.exportDither, 'shaped');
  assert.equal(s.meta.artist, 'Someone');
  assert.equal(s.balanceDb, 0, 'the corrections are for song.wav, not for what is loaded');
  assert.equal(s.trimStartSec, 0);
  assert.equal(s.undoDepth, 0, 'a project starts its own history');

  // Its own track arrives: the corrections return, and nothing is fixed on
  // top of them, though every other new song would be.
  b.useStore.setState({ autoFix: true });
  await load('song.wav', { diagnostics: { ...CLEAN_DIAG, harshRelDb: -5 } });
  b.useStore.setState({ autoFix: false });
  s = st();
  assert.equal(s.balanceDb, 2);
  assert.equal(s.bassMono, true);
  assert.equal(s.trimStartSec, 3);
  assert.equal(s.trimEndSec, 150);
  assert.equal(s.fadeOutSec, 4);
  assert.equal(s.fadeOutCurve, 'log');
  assert.deepEqual([s.diagIssues.length, s.macros.smooth], [1, 0]);
  assert.equal(b.mod.worked(s), 'yes', 'it was worked on before it was saved');
});

test('a project waiting for its track gives nothing to another one', async () => {
  await fresh();
  await openText(project({ track: { name: 'song.wav', path: null } }));
  await load('stranger.wav');
  assert.equal(st().balanceDb, 0);
  await load('song.wav');
  assert.equal(st().balanceDb, 0, 'the wait ended with the first load');
  // Nor to the project that is opened next, be its song called the same.
  const waiting = project({ track: { name: 'song.wav', path: null, tempoScale: 2 } });
  await openText(waiting);
  await openText(project());
  await load('song.wav');
  assert.equal(st().balanceDb, 0, 'the wait ended with that project');
  await openText(waiting);
  b.files.set('C:\\music\\song.wav', new ArrayBuffer(8));
  await openText(project({ track: { name: 'song.wav', path: 'C:\\music\\song.wav' } }));
  assert.deepEqual([st().trackPath, st().balanceDb, b.engine.tempoScale], ['C:\\music\\song.wav', 2, 1]);
});

test('a slider that a fix has moved is where the project left it once its song is found', async () => {
  await fresh();
  const proj = JSON.parse(project({ track: { name: 'song.wav', path: null } }));
  Object.assign(proj.console, { macros: { ...proj.console.macros, smooth: 0.5 }, sliderFixes: { smooth: 0.5 } });
  await openText(JSON.stringify(proj));
  await load('song.wav');
  assert.deepEqual([st().macros.smooth, st().sliderFixes], [0.5, { smooth: 0.5 }]);
  // It was that song's: for the next one the slider goes back to where the style has it.
  await load('next.wav');
  assert.deepEqual([st().macros.smooth, st().sliderFixes], [PRESETS.find((p) => p.id === 'rock')!.macros.smooth, {}]);
});

test('a project loads its audio by path and fits the trim to the file', async () => {
  await fresh();
  b.files.set('C:\\music\\song.wav', new ArrayBuffer(8));
  b.next.source = { durationSec: 120 };
  await openText(project({ track: { name: 'song.wav', path: 'C:\\music\\song.wav' } }));
  const s = st();
  assert.equal(s.source.name, 'song.wav');
  assert.equal(s.trackPath, 'C:\\music\\song.wav');
  assert.equal(s.balanceDb, 2);
  assert.equal(s.trimStartSec, 3);
  assert.equal(s.trimEndSec, 0, 'an end past the file is no trim');
  assert.equal(s.place, 'start');
  assert.ok(b.toasts().includes('[run] Project opened'));
});

/** A project whose song takes its time: `read` hands the file over, or says that it isn't there. */
function slowProject(name = 'song.wav'): { text: string; read: (there?: boolean) => void; done: () => void } {
  const path = `C:\\music\\${name}`, { readFileByPath } = b.bridge;
  let read!: (there?: boolean) => void;
  const bytes = new Promise<ArrayBuffer>((ok, no) => { read = (there = true) => { if (there) ok(new ArrayBuffer(8)); else no(new Error('ENOENT')); }; });
  b.bridge.readFileByPath = (p: string) => (p === path ? bytes : readFileByPath(p));
  return {
    text: project({
      track: { name, path }, presets: [{ id: 'u-slow', name: 'Slow', macros: {}, targetLufs: -12, ceilingDb: -1 }],
      batch: { dir: null, items: [{ path: 'C:\\music\\listed.wav', name: 'listed.wav' }] },
    }),
    read, done: () => { b.bridge.readFileByPath = readFileByPath; },
  };
}
/** What a project would change. */
const desk = () => [st().source.name, st().macros.tone, st().targetLufs, st().meta.artist, st().batchItems.length, st().userPresets.length, st().undoDepth, st().activeSlot];

test('nothing goes out while a project’s song is being read, and until then nothing is the project’s', async () => {
  await fresh('here.wav');
  b.useStore.setState({ meta: { ...st().meta, artist: '' }, batchDir: 'C:\\out' });
  st().setMacro('tone', -0.3);
  const was = desk();
  const { text, read, done } = slowProject();
  const opening = openText(text);
  await sleep(3);
  assert.deepEqual([st().loading, st().loadingName], [true, 'song.wav']);
  assert.deepEqual(desk(), was);
  b.useStore.setState({ toasts: [], batchItems: [{ id: 990, name: 'x.wav', status: 'pending', pct: 0, phase: '', presetId: null, scanned: true }] });
  st().startExport('m.wav', 'm');
  await st().startBatch();
  await st().masterIt();
  assert.deepEqual([st().exporting, st().batchRunning, st().masterItReport], [null, false, null]);
  assert.deepEqual(b.toasts(), Array(2).fill('[warn] A song is still being opened. Try again when that is done.'));
  b.useStore.setState({ batchItems: [] });
  read();
  await opening;
  done();
  assert.equal(st().loading, false);
  assert.deepEqual(desk(), ['song.wav', 0.25, -11, 'Someone', 1, was[5] as number + 1, 0, 'A']);
  assert.equal(st().trimStartSec, 3);
  st().clearBatch();
  st().deleteUserPreset('u-slow');
});

test('what is opened after a project wins, and nothing of the project is left', async () => {
  const problems = { diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6 } };
  for (const when of ['its song is read', 'its song isn’t there', 'its song is decoded', 'another project', 'a project without a song']) {
    await fresh('here.wav');
    b.useStore.setState({ meta: { ...st().meta, artist: '' }, autoFix: true });
    st().setMacro('tone', -0.3);
    b.useStore.setState({ matchRef: { name: 'ref.wav', lufs: -9, sideRatioDb: -8, bands: [], deltaGains: [], suggestedWidth: 1 } });
    const was = desk();
    const { text, read, done } = slowProject(when === 'its song is decoded' ? 'slow.wav' : 'song.wav');
    const opening = openText(text);
    await sleep(3);
    if (when === 'its song is decoded') { read(); await sleep(3); }
    if (when === 'another project') {
      b.files.set('C:\\music\\second.wav', new ArrayBuffer(8));
      await openText(project({ track: { name: 'second.wav', path: 'C:\\music\\second.wav' }, meta: { artist: 'Second' } }));
    } else if (when === 'a project without a song') await openText(project({ meta: { artist: 'Second' } }));
    else await load('other.wav', problems);
    read(when !== 'its song isn’t there');
    await opening;
    await sleep(50);
    done();
    assert.equal(st().loading, false, when);
    if (/project/.test(when)) {
      const [name, start] = when === 'another project' ? ['second.wav', 3] : ['here.wav', 0];
      assert.deepEqual([st().source.name, st().meta.artist, st().trimStartSec, st().batchItems.length, st().matchRef], [name, 'Second', start, 0, null], when);
      assert.equal(b.toasts().filter((t) => t === '[run] Project opened').length, 1);
      continue;
    }
    // (Its own problem is fixed on opening, as asked for: it is no song of a project’s.)
    assert.deepEqual([desk(), st().bassMono, st().trimStartSec], [['other.wav', ...was.slice(1, 6), 1, 'A'], true, 0], when);
    assert.deepEqual([b.toasts().filter((t) => /project/i.test(t)), st().matchRef?.name], [[], 'ref.wav'], when);
    // Nor does the project wait for its song any longer.
    await load(when === 'its song is decoded' ? 'slow.wav' : 'song.wav');
    assert.deepEqual([st().trimStartSec, st().bassMono], [0, false], when);
  }
  b.useStore.setState({ autoFix: false });
});

test('a project file that takes its time is being opened as well', async () => {
  await fresh('here.wav');
  let arrive!: (bytes: ArrayBuffer) => void;
  const opening = st().loadFile(new Promise<ArrayBuffer>((ok) => { arrive = ok; }), 'p.jmaster', null);
  assert.deepEqual([st().loading, st().loadingName], [true, 'p.jmaster']);
  st().startExport('m.wav', 'm');
  assert.deepEqual([st().exporting, b.toasts()], [null, ['[warn] A song is still being opened. Try again when that is done.']]);
  b.useStore.setState({ toasts: [] });
  await load('other.wav');
  st().setMacro('tone', 0.6);
  const was = desk();
  arrive(new TextEncoder().encode(project()).buffer);
  await opening;
  assert.deepEqual([desk(), st().loading, b.toasts()], [was, false, []]);
  // One that can’t be read holds nothing up.
  await st().loadFile(Promise.reject(new Error('EBUSY: resource busy or locked')), 'p.jmaster', null);
  assert.deepEqual([desk(), st().loading, b.toasts()], [was, false, ['[fault] Can’t open p.jmaster: the file is open in another program.']]);
});

test('a project that is overtaken leaves an earlier one waiting for its song', async () => {
  await fresh('here.wav');
  await openText(project({ track: { name: 'moved.wav', path: null } }));
  const { text, read, done } = slowProject('slow.wav');
  const opening = openText(text);
  read();
  await sleep(5);
  await load('moved.wav');
  await opening;
  done();
  assert.deepEqual([st().source.name, st().trimStartSec, st().balanceDb, st().batchItems.length], ['moved.wav', 3, 2, 0]);
});

test('a project whose song isn’t there says so, and waits for it', async () => {
  await fresh('here.wav');
  await st().masterIt();
  assert.ok(st().masterItReport);
  b.useStore.setState({ toasts: [] });
  const { text, read, done } = slowProject();
  const opening = openText(text);
  read(false);
  await opening;
  done();
  assert.equal(st().masterItReport, null, 'the sound is the project’s now, not what was set for the song');
  assert.deepEqual([st().loading, st().loadingName, st().source.name, st().trimStartSec], [false, null, 'here.wav', 0]);
  assert.deepEqual(b.toasts(), [
    '[fault] Can’t find this project’s song, song.wav. Open it from where it is now.', '[run] Project opened',
  ]);
  await load('song.wav');
  assert.deepEqual([st().trimStartSec, st().bassMono], [3, true]);
  st().clearBatch();
  st().deleteUserPreset('u-slow');
});

test('a project that names a project as its audio does not open itself', async () => {
  await fresh('safe.wav');
  let reads = 0;
  const read = b.bridge.readFileByPath;
  b.bridge.readFileByPath = async (p: string) => { reads++; return read(p); };
  await openText(project({ track: { name: 'loop.jmaster', path: 'C:\\loop.jmaster' } }));
  b.bridge.readFileByPath = read;
  assert.equal(reads, 0);
  assert.equal(st().source.name, 'safe.wav');
});

test('a damaged cover costs the cover, not the project', async () => {
  await fresh();
  await openText(project({ cover: { mime: 'image/jpeg', name: 'c.jpg', width: 10, height: 10, b64: '!!not base64!!' } }));
  assert.equal(st().coverArt, null);
  assert.equal(st().macros.tone, 0.25);
  await openText(project({ cover: { mime: 'text/html', name: 'c.html', width: 10, height: 10, b64: 'QUJD' } }));
  assert.equal(st().coverArt, null);
  await openText(project({ cover: { mime: 'image/png', name: 'c.png', width: 10, height: 10, b64: 'QUJD' } }));
  assert.equal(st().coverArt.data.length, 3);
});

test('values from a project file are clamped before they reach the chain', async () => {
  await fresh();
  await openText(project({
    console: {
      macros: { tone: 99, shape: 'x', air: -4, width: null }, targetLufs: 40, ceilingDb: 'loud',
      presetId: 42, clipMode: 'smash', balanceDb: 50, fadeInSec: -1, advEq: 'nope', stems: { bass: 99 },
    },
    snapshots: { A: { macros: { tone: 0.1 }, targetLufs: -14, ceilingDb: -1, presetId: null, platformId: null, balanceDb: 3, bassMono: true }, B: 7 },
    export: { format: 'aiff', bitDepth: 12, mp3Kbps: 64, opusKbps: 1, rate: 96000, dither: 'loud' },
  }));
  const s = st();
  assert.equal(s.macros.tone, 1);
  assert.equal(s.macros.air, 0);
  assert.equal(s.targetLufs, -6);
  assert.equal(s.clipMode, 'off');
  assert.equal(s.stems.bass, 3);
  assert.equal(s.advEq.length, 6);
  assert.equal(s.exportFormat, 'wav');
  assert.equal(s.exportBitDepth, 24);
  assert.equal(s.exportMp3Kbps, 320);
  assert.equal(s.exportDither, 'tpdf');
  assert.ok(!('balanceDb' in s.snapshots.A), 'an older file\'s slot corrections are left behind');
  assert.equal(s.snapshots.B, null);
});

test('not a project: nothing changes', async () => {
  await fresh('still.wav');
  st().setMacro('tone', 0.7);
  await openText('{"app":"Something else"}');
  await openText('not json at all');
  assert.deepEqual([st().macros.tone, st().source.name, st().loading, st().loadingName], [0.7, 'still.wav', false, null]);
  assert.equal(b.toasts().filter((t) => t.startsWith('[fault] Can’t read this project.')).length, 2);
});

test('a project round-trips: what was saved is what opens', async () => {
  await fresh();
  await load('round.wav', {}, 'C:\\music\\round.wav');
  b.files.set('C:\\music\\round.wav', new ArrayBuffer(8));
  st().applyPreset('house');
  b.tick(1000);
  st().setPresetAmount(0.75);
  st().setClipMode('hard');
  st().setAdvBand(1, { gainDb: -2.5, ch: 'side' });
  st().setStem('vocal', 1.5);
  st().setTrim('start', 2);
  st().setFade('out', 6);
  st().setBalance(-1.2);
  st().setAlbumUpc('012345678905');
  st().saveUserPreset('mine');
  const mine = st().presetId;
  let saved = '';
  b.bridge.saveProjectFile = async (_name: string, json: string) => { saved = json; return 'C:\\music\\round.jmaster'; };
  await st().saveProject();
  assert.ok(saved.length > 0);
  const before = st();
  // Something else entirely, then the project again.
  await fresh('elsewhere.wav');
  b.useStore.setState({ userPresets: [], albumUpc: '' });
  await openText(saved);
  const s = st();
  assert.equal(s.source.name, 'round.wav');
  assert.deepEqual(s.macros, before.macros);
  assert.equal(s.presetAmount, before.presetAmount);
  assert.equal(s.clipMode, 'hard');
  assert.deepEqual(s.advEq[1], before.advEq[1]);
  assert.equal(s.stems.vocal, 1.5);
  assert.equal(s.trimStartSec, 2);
  assert.equal(s.fadeOutSec, 6);
  assert.equal(s.balanceDb, -1.2);
  assert.equal(s.albumUpc, '012345678905');
  assert.equal(s.presetId, mine);
  assert.ok(s.userPresets.some((p: any) => p.id === mine), 'the preset it leans on came with it');
  delete b.bridge.saveProjectFile;
});

// ── tempo ─────────────────────────────────────────────────────────────
test('double and half time re-read the tempo without losing the analysis', async () => {
  await fresh();
  const beats = Array.from({ length: 16 }, (_, i) => 0.5 + i * 0.5);
  const t = {
    bpm: 120, firstBeatSec: 0.5, firstBarSec: 0.5, confidence: 0.9, sections: [], curve: null, beats, downbeat: 0, drift: null,
  };
  b.engine.tempoRaw = t;
  b.engine.tempo = t;
  b.engine.tempoScale = 1;
  b.useStore.setState({ tempo: t });
  st().rescaleTempo(2);
  assert.equal(st().tempo.bpm, 240);
  assert.equal(st().tempo.beats.length, 31);
  st().rescaleTempo(2);
  assert.equal(st().tempo.bpm, 240, '480 BPM is not a reading anyone wants');
  st().rescaleTempo(0.5);
  assert.deepEqual(st().tempo.beats, beats, 'back to the analysis itself, not a copy of a copy');
  st().rescaleTempo(0.5);
  assert.equal(st().tempo.bpm, 60);
  assert.equal(st().tempo.beats.length, 8);
  assert.equal(b.engine.tempoScale, 0.5);
});

// ── presets ───────────────────────────────────────────────────────────
test('deleting a preset lets go of everything that pointed at it', async () => {
  await fresh();
  st().setMacro('tone', 0.33);
  st().saveUserPreset('  keeper  ');
  const id = st().presetId;
  assert.match(id, /^u-/);
  assert.equal(st().userPresets[0].name, 'keeper', 'the name as it was typed');
  b.useStore.setState({ batchItems: [{ id: 901, name: 'x.wav', status: 'pending', pct: 0, phase: '', presetId: id }] });
  st().toggleFavourite(id);
  assert.equal(st().userPresets[0].favourite, true);
  st().toggleFavourite('rock');
  assert.deepEqual(st().favourites, ['rock']);
  st().deleteUserPreset(id);
  assert.equal(st().presetId, null);
  assert.equal(st().lastPresetId, null);
  assert.equal(st().batchItems[0].presetId, null);
  b.useStore.setState({ batchItems: [], favourites: [] });
});

// ── batch ─────────────────────────────────────────────────────────────
function queue(...names: string[]): void {
  b.bridge.pickFiles = async () => names.map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  for (const n of names) {
    const bytes = new Uint8Array(8);
    bytes[0] = /harsh/.test(n) ? 1 : /bassy/.test(n) ? 2 : 0;
    b.files.set(`C:\\q\\${n}`, bytes.buffer);
  }
}
async function settled(pred: () => boolean, ms = 2000): Promise<void> {
  const until = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > until) throw new Error('timed out waiting');
    await sleep(5);
  }
}

test('queued tracks are scanned, and the same file is not queued twice', async () => {
  await fresh();
  st().clearBatch();
  queue('clean.wav', 'harsh.wav');
  await st().addBatchFiles();
  await st().addBatchFiles();
  assert.equal(st().batchItems.length, 2);
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  const [clean, harsh] = st().batchItems;
  assert.equal(clean.fixes.length, 0);
  assert.equal(harsh.fixes[0].id, 'smooth');
  assert.deepEqual([b.mod.itemFixes(harsh).map((f: any) => f.id), harsh.fixesEnabled ?? true], [['smooth'], true]);
});

test('each batch track renders with the sound and only its own fixes', async () => {
  await fresh();
  st().clearBatch();
  await load('loaded.wav', {}, 'C:\\q\\loaded.wav');
  // The loaded track's own corrections.
  b.useStore.setState({ bassMono: true, balanceDb: 1.5, fadeOutSec: 5, trimStartSec: 2, batchDir: 'C:\\out' });
  st().setMacro('density', 0.4);
  queue('loaded.wav', 'harsh.wav', 'bassy.wav');
  await st().addBatchFiles();
  st().setBatchItemPreset(st().batchItems[2].id, 'rock');
  b.renders.length = 0;
  // Pressed at once: the scan has not reached anything yet.
  await st().startBatch();
  assert.equal(b.renders.length, 3);
  const [loaded, harsh, bassy] = b.renders.map((r) => r.params);
  assert.equal(loaded.bassMono, true);
  assert.equal(loaded.balanceDb, 1.5);
  assert.equal(loaded.fadeOutSec, 5);
  assert.equal(loaded.density, 0.4);

  assert.equal(harsh.density, 0.4, 'the sound carries over');
  assert.equal(harsh.bassMono, false, 'another track\'s fix does not');
  assert.equal(harsh.balanceDb, 0);
  assert.equal(harsh.fadeOutSec, 0);
  assert.equal(harsh.trimStartSec, 0);
  assert.equal(harsh.smooth, 0.5, 'its own fix does, scanned or not');

  const rock = PRESETS.find((p) => p.id === 'rock')!;
  assert.equal(bassy.density, rock.macros.density);
  assert.equal(bassy.targetLufs, rock.targetLufs);
  assert.equal(bassy.bassMono, true);
  assert.ok(st().batchItems.every((it: any) => it.status === 'done'));
  assert.equal(b.renders[2].encode.tags.genre, 'Rock');
  assert.equal(b.renders[1].encode.tags.trackNumber, 2);
});

test('a mastered song given another style is not done any more: the next run takes that one', async () => {
  await fresh();
  st().clearBatch();
  b.useStore.setState({ batchDir: 'C:\\out' });
  queue('clean.wav', 'harsh.wav');
  await st().addBatchFiles();
  await st().startBatch();
  assert.deepEqual(st().batchItems.map((it: any) => it.status), ['done', 'done']);
  st().setBatchItemPreset(st().batchItems[1].id, 'rock');
  const again = st().batchItems[1];
  assert.deepEqual([again.status, again.presetId, again.outLufs, again.outPath], ['pending', 'rock', undefined, undefined]);
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 1, 'the other one stays as it is');
  assert.equal(b.renders[0].params.density, PRESETS.find((p) => p.id === 'rock')!.macros.density);
});

test('a message is only for what the screen does not show', async () => {
  await fresh();
  b.useStore.setState({ toasts: [] });
  await load('left.wav', { balanceOffsetDb: -1.4 });
  st().toggleLoop();
  st().toggleLoop();
  st().go('problems');
  st().autoCenter();
  assert.deepEqual(b.toasts(), [], 'the song, the loop and the fix are in plain sight');
  st().undo();
  st().go('eq');
  st().autoCenter();
  assert.deepEqual(b.toasts(), ['[run] Centred. The left was 1.4 dB louder.']);
});

test('a track that failed is tried again with its old failure cleared', async () => {
  await fresh();
  st().clearBatch();
  b.useStore.setState({ batchDir: 'C:\\out' });
  queue('clean.wav', 'gone.wav');
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  const bytes = b.files.get('C:\\q\\gone.wav')!;
  b.files.delete('C:\\q\\gone.wav');
  await st().startBatch();
  assert.equal(st().batchItems[1].status, 'failed');
  assert.ok(st().batchItems[1].error, 'it says why');

  b.files.set('C:\\q\\gone.wav', bytes);
  b.renders.length = 0;
  const working: unknown[] = [];
  const stop = b.useStore.subscribe((s: any) => {
    if (s.batchItems[1]?.status === 'working') working.push(s.batchItems[1].error);
  });
  await st().startBatch();
  stop();
  assert.equal(b.renders.length, 1, 'only the one that failed runs again');
  assert.ok(working.length > 0);
  assert.ok(working.every((e) => e === undefined), 'no old reason beside a running bar');
  assert.equal(st().batchItems[1].status, 'done');
});

test('a song that came out quieter than asked is marked as one, until it is mastered again', async () => {
  await fresh();
  st().clearBatch();
  b.useStore.setState({ batchDir: 'C:\\out' });
  queue('full.wav', 'spiky.wav');
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  const render = b.engine.renderBuffers;
  b.engine.renderBuffers = async (...a: any[]) => {
    const r = await render(...a);
    return b.renders.length === 2 ? { ...r, stats: { ...r.stats, targetReached: false, integratedLufs: -10.1 } } : r;
  };
  b.renders.length = 0;
  await st().startBatch();
  b.engine.renderBuffers = render;
  assert.deepEqual(st().batchItems.map((it: any) => [it.status, it.phase, it.short]), [['done', 'Done', false], ['done', 'Done', true]]);
  // All of them done: all of them again.
  await st().startBatch();
  assert.deepEqual(st().batchItems.map((it: any) => it.short), [false, false]);
});

test('a track added while the batch runs is scanned when it ends', async () => {
  await fresh();
  st().clearBatch();
  b.useStore.setState({ batchDir: 'C:\\out' });
  queue('one.wav');
  await st().addBatchFiles();
  const run = st().startBatch();
  queue('late-harsh.wav');
  await st().addBatchFiles();
  await run;
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  const late = st().batchItems.find((it: any) => it.name === 'late-harsh.wav');
  assert.equal(late.status, 'pending');
  assert.equal(late.fixes[0].id, 'smooth');
});

test('a track can leave the queue, but not while it is being rendered', async () => {
  await fresh();
  st().clearBatch();
  queue('a.wav', 'b.wav');
  await st().addBatchFiles();
  const [a, bItem] = st().batchItems;
  b.useStore.setState({ batchRunning: true });
  st().removeBatchItem(a.id);
  st().clearBatch();
  assert.equal(st().batchItems.length, 2);
  b.useStore.setState({ batchRunning: false });
  st().removeBatchItem(a.id);
  assert.deepEqual(st().batchItems.map((it: any) => it.id), [bItem.id]);
  // And can come back.
  await st().addBatchFiles();
  assert.equal(st().batchItems.length, 2);
  await settled(() => st().batchItems.every((it: any) => it.scanned));
});

test('a CD image is mastered at 44.1 kHz / 16-bit, one frame-exact track after another', async () => {
  await fresh();
  st().clearBatch();
  queue('t1.wav', 't2.wav');
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  const written: { name: string; bytes: number }[] = [];
  const appended: number[] = [];
  const patches: [number, number][] = [];
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string, data: ArrayBuffer) => { written.push({ name, bytes: data.byteLength }); return `${dir}\\${name}`; },
    appendFile: async (_p: string, data: ArrayBuffer) => { appended.push(data.byteLength); },
    patchFile: async (_p: string, off: number, data: ArrayBuffer) => { patches.push([off, new DataView(data).getUint32(0, true)]); },
    commitFile: async (p: string) => p.replace(/\.partial$/, ''),
    discardFile: async () => undefined,
  });
  b.useStore.setState({ batchDir: 'C:\\out', albumGapSec: 2 });
  b.useStore.setState((s: any) => ({ meta: { ...s.meta, album: 'Délà — Vu', artist: 'Me' } }));
  st().setItemIsrc(st().batchItems[0].id, 'au-jmw-26-00001');
  b.renders.length = 0;
  await st().assembleAlbum();
  assert.ok(st().albumResult, b.toasts().join(' | '));
  assert.equal(b.renders.length, 2);
  for (const r of b.renders) {
    assert.equal(r.encode.sampleRate, 44100);
    assert.equal(r.encode.bitDepth, 16);
    assert.equal(r.encode.format, 'wav');
  }
  // Two one-frame tracks and a two-second gap between them.
  const frame = 588 * 4;
  assert.deepEqual(appended, [frame, 150 * frame, frame]);
  assert.deepEqual(patches, [[4, 36 + 152 * frame], [40, 152 * frame]]);
  assert.deepEqual(written.map((w) => w.name), [
    'Dela - Vu - CD Image.wav.partial', 'Dela - Vu.cue', 'Dela - Vu - manifest.txt',
  ]);
  assert.equal(st().albumResult.imagePath, 'C:\\out\\Dela - Vu - CD Image.wav');
  for (const k of ['writeFileNew', 'appendFile', 'patchFile', 'commitFile', 'discardFile']) delete b.bridge[k];
});

test('a disc that cannot be burned is refused before anything renders', async () => {
  await fresh();
  st().clearBatch();
  Object.assign(b.bridge, { writeFileNew: async () => 'x', appendFile: async () => undefined, patchFile: async () => undefined });
  b.useStore.setState({
    batchDir: 'C:\\out',
    batchItems: [{ id: 950, name: 'blip.wav', status: 'pending', pct: 0, phase: '', scanned: true, durationSec: 2 }],
  });
  b.renders.length = 0;
  await st().assembleAlbum();
  assert.equal(b.renders.length, 0);
  assert.ok(b.toasts().includes('[fault] A CD track lasts 4 s at least, and 1 song is shorter.'), b.toasts().join(' | '));
  b.useStore.setState({ batchItems: [] });
  for (const k of ['writeFileNew', 'appendFile', 'patchFile']) delete b.bridge[k];
});

test('album lengths count what a trim keeps', async () => {
  await fresh();
  await load('long.wav', { durationSec: 80 * 60 }, 'C:\\q\\long.wav');
  st().clearBatch();
  queue('long.wav');
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  b.useStore.setState((s: any) => ({ batchItems: s.batchItems.map((it: any) => ({ ...it, durationSec: 80 * 60 })), albumGapSec: 2 }));
  assert.equal(b.mod.albumRuntimeSec(st()), 80 * 60);
  st().setTrim('start', 60);
  assert.equal(b.mod.albumRuntimeSec(st()), 79 * 60, 'a minute shorter, and it fits');
  // A trim fix a queued track will take counts as well.
  b.useStore.setState({
    trackPath: null,
    batchItems: [{ ...st().batchItems[0], fixesEnabled: true, fixes: [{ id: 'trim', recommended: true, label: '', why: '', spec: '', fixLabel: '', action: { type: 'trim', startSec: 10, endSec: 0 } }] }],
  });
  assert.equal(b.mod.albumRuntimeSec(st()), 80 * 60 - 10);
  st().clearBatch();
});

test('changing what goes on the disc takes back that its image is made', async () => {
  await fresh();
  queue('t1.wav');
  await st().addBatchFiles();
  const done = { imagePath: 'C:\\out\\a.wav', cuePath: 'C:\\out\\a.cue', totalMin: 3 };
  for (const change of [
    () => st().setItemIsrc(st().batchItems[0].id, 'AUJMW2600002'),
    () => st().setAlbumUpc('036000291452'),
    () => st().setAlbumGap(1),
    () => st().nudgeTarget(-1),
    () => st().setMeta('album', 'Another name'),
    () => st().setMeta('artist', 'Somebody else'),
  ]) {
    b.useStore.setState({ albumResult: done });
    change();
    assert.equal(st().albumResult, null);
  }
  st().clearBatch();
});

// ── what the master measures ──────────────────────────────────────────
function solved(over: Record<string, unknown> | null, pending = false, failed = false): void {
  b.engine.masterEstimate = over && { lufs: -9, reached: true, measured: true, truePeakDb: -1, limiterMaxGrDb: 1, clipMaxGrDb: 0, lra: 5, appliedGainDb: 0, ...over };
  b.engine.previewPending = pending;
  b.engine.previewFailed = failed;
  b.engine.onPreviewUpdate();
}

test('the platform preview turns down by what the master measures, not by the target', async () => {
  await fresh();
  b.useStore.setState({ targetLufs: -8 });
  st().setNormPreview('spotify');
  assert.equal(b.engine.__params.monitorGainDb, -6, 'the target, until the solve says otherwise');
  solved({ lufs: -10.2, reached: false });
  assert.ok(Math.abs(b.engine.__params.monitorGainDb + 3.8) < 1e-9, `${b.engine.__params.monitorGainDb} dB`);
  // The next solve is out: the level holds instead of jumping there and back.
  solved(null, true);
  assert.ok(Math.abs(b.mod.normPreviewGainDb(st()) + 3.8) < 1e-9);
  // A target it can reach is the target again.
  b.useStore.setState({ targetLufs: -12 });
  assert.equal(b.mod.normPreviewGainDb(st()), -2);
  solved({ lufs: -12, reached: true });
  assert.equal(st().landedShort, null);
  await load('next.wav');
  assert.equal(st().landedShort, null);
  st().setNormPreview(null);
});

test('a failed solve reaches the console', async () => {
  await fresh();
  solved(null, false, true);
  assert.equal(st().previewFailed, true);
  solved(null, true);
  assert.equal(st().previewFailed, false);
  solved({ lufs: -9 });
});

test('the bass brought to the centre comes off by itself, and undo brings it back', async () => {
  await fresh();
  st().setBassMono(true);
  b.tick(1000);
  st().setBassMono(false);
  assert.equal(st().bassMono, false);
  assert.equal(b.engine.__params.bassMono, false);
  st().undo();
  assert.equal(st().bassMono, true);
  st().setBassMono(false);
});

test('a frame from before the last move changes the levels, not the transport', () => {
  const frame = (over: Record<string, unknown>) => ({ playing: false, playhead: 0, momentary: -20, ...over });
  b.useStore.setState({ playing: true, playheadSec: 3 });
  for (const fn of b.engine.meterListeners) fn(frame({ stale: true, momentary: -11 }));
  assert.equal(st().playing, true);
  assert.equal(st().playheadSec, 3);
  assert.equal(st().meters.momentary, -11);
  for (const fn of b.engine.meterListeners) fn(frame({ stale: false, playing: true, playhead: 48000 * 4 }));
  assert.equal(st().playheadSec, 4);
  for (const fn of b.engine.meterListeners) fn(frame({}));
  assert.equal(st().playing, false);
});

// ── the sheets ────────────────────────────────────────────────────────
test('a track that arrives closes every sheet that only shows something', async () => {
  await fresh();
  const { anySheetOpen, closeReadOnlySheets, closeAllSheets } = await import('../src/lib/sheets');
  b.useStore.setState({ aboutOpen: true, repairOpen: true, keysOpen: true, paletteOpen: true });
  closeReadOnlySheets();
  assert.equal(anySheetOpen(st()), false);
  // From outside the window: the ones that take work in, too, unless one is rendering.
  b.useStore.setState({ albumOpen: true, batchOpen: true, takesOpen: true, aboutOpen: true });
  closeAllSheets();
  assert.equal(anySheetOpen(st()), false);
  b.useStore.setState({ batchOpen: true, batchRunning: true, aboutOpen: true });
  closeAllSheets();
  assert.deepEqual([st().batchOpen, st().aboutOpen], [true, false], 'a render keeps its sheet');
  b.useStore.setState({ batchOpen: false, batchRunning: false });
  b.useStore.setState({ albumOpen: true, albumAssembling: { phase: 'Finishing the image', pct: 0.98 } });
  closeAllSheets();
  assert.equal(st().albumOpen, true, 'and so does the CD image');
  b.useStore.setState({ albumOpen: false, albumAssembling: null });
});

test('an export keeps its tab: nothing else is in reach until it lands', async () => {
  await fresh();
  st().go('export');
  assert.equal(st().place, 'export');
  b.useStore.setState({ exporting: { phase: 'Working out the loudness', pct: 0.5 } });
  st().go('style');
  st().goStep('clean');
  assert.equal(st().place, 'export');
  b.useStore.setState({ exporting: null });
  st().goStep('clean');
  assert.equal(st().place, 'problems');
});

test('a save that was cancelled has saved nothing, and says so everywhere', async () => {
  await fresh();
  st().go('export');
  const { startExport } = b.engine;
  let answer: string | null = null;
  b.bridge.saveFile = async () => answer;
  b.engine.startExport = (_p: any, _to: any, _phase: any, done: (r: any) => void) => done({
    data: new ArrayBuffer(8), mime: 'audio/wav', extras: [],
    stats: {
      integratedLufs: -14, truePeakDb: -1, samplePeakDb: -1.2, appliedGainDb: 1, limiterMaxGrDb: 0.5, durationSec: 200,
      sampleRate: 48000, bitDepth: 24, format: 'wav', bytes: 8, targetReached: true,
    },
  });
  const save = async () => { st().startExport('a.wav', 'a'); await settled(() => st().exporting === null); };
  try {
    await save();
    assert.deepEqual([st().exportStats, st().exportSavedTo, st().lastExport], [null, null, null]);
    assert.notEqual(stepStatus('export', st()).text, 'Saved');
    assert.deepEqual(b.toasts(), ['[info] Export cancelled. Nothing was saved.']);
    answer = 'C:\\out\\a.wav';
    await save();
    assert.equal(stepStatus('export', st()).text, 'Saved');
    assert.equal(st().exportSavedTo, answer);
  } finally {
    b.engine.startExport = startExport;
    delete b.bridge.saveFile;
    st().clearExport();
  }
});

test('the names typed for a song are kept while something else is on screen, and only for that song', async () => {
  const { exportNames, typeName, useTyped } = await import('../src/lib/export-names');
  const names = () => { const { file, title } = exportNames(st(), useTyped.getState()); return [file, title]; };
  const { exportFormat, exportBitDepth, exportRate } = b.useStore.getInitialState() as any;
  b.useStore.setState({ exportFormat, exportBitDepth, exportRate });
  await load('one.wav', {}, 'C:\\m\\one.wav');
  assert.deepEqual(names(), ['one - Master.wav', 'one']);
  typeName({ file: 'Mine' });
  st().go('loudness');
  st().go('export');
  assert.deepEqual(names(), ['Mine', 'one']);

  // Another format changes how it ends, and nothing else.
  st().setExportFormat('flac');
  assert.deepEqual(names(), ['Mine.flac', 'one']);
  typeName({ title: 'My song' });
  assert.deepEqual(names(), ['Mine.flac', 'My song']);
  st().setExportFormat('wav');
  assert.deepEqual(names(), ['Mine.wav', 'My song']);

  // Emptied, it is empty until the field is left.
  typeName({ file: '' });
  assert.deepEqual(names(), ['', 'My song']);
  typeName({ file: null });
  assert.deepEqual(names(), ['one - Master.wav', 'My song']);

  // Another song starts over, also one of the same name from another folder.
  typeName({ file: 'Mine.wav' });
  await load('one.wav', {}, 'C:\\other\\one.wav');
  assert.deepEqual(names(), ['one - Master.wav', 'one']);
});

// ── export settings ───────────────────────────────────────────────────
test('float is a WAV depth: another format falls back to 24-bit', () => {
  st().setExportFormat('wav');
  st().setExportBitDepth(32);
  assert.equal(st().exportBitDepth, 32);
  st().setExportFormat('flac');
  assert.equal(st().exportBitDepth, 24);
  st().setExportBitDepth(32);
  assert.equal(st().exportBitDepth, 24);
  st().setExportFormat('wav');
  const o = b.mod.encodeOptionsFrom({ ...st(), exportRate: 44100, exportDither: 'shaped', exportBitDepth: 16 });
  assert.deepEqual([o.sampleRate, o.dither, o.bitDepth], [44100, 'shaped', 16]);
});

test('the chain gets every correction and the clip mode', async () => {
  await fresh();
  st().setClipMode('soft');
  st().setTrim('start', 4);
  st().setAirRestore(0.3);
  st().setSourceFix('flip');
  const p = b.mod.chainParamsFrom(st());
  assert.equal(p.clipMode, 'soft');
  assert.equal(p.trimStartSec, 4);
  assert.equal(p.airRestore, 0.3);
  assert.equal(p.sourceFix, 'flip');
  assert.deepEqual(b.engine.__params.sourceFix, 'flip', 'and the engine was told');
});

test('a seek lands inside what the export keeps', async () => {
  await fresh();   // 200 s
  st().setTrim('start', 10);
  st().setTrim('end', 150);
  st().seekSec(3);
  assert.equal(st().playheadSec, 10);
  st().seekSec(190);
  assert.equal(st().playheadSec, 150);
  st().seekSec(60);
  assert.equal(st().playheadSec, 60);
  st().clearTrim();
  st().seekSec(3);
  assert.equal(st().playheadSec, 3);
});

test('a take swap gives the engine the new trim before it puts the playhead back', async () => {
  // The worklet holds a seek inside the trim it has: if the seek went
  // first, the last take's trim would hold it and the playhead would
  // land off the moment it was on.
  await fresh();   // 200 s
  st().setTrim('start', 10);
  st().setTrim('end', 150);
  st().seekSec(40);
  b.useStore.setState({ driftRepair: { targetBpm: 120, fromBpm: 118, toBpm: 123, originalDurationSec: 196 } });
  const calls: string[] = [];
  const { updateParams, seekSec, revertRepair } = b.engine;
  b.engine.updateParams = (p: any) => {
    calls.push(`params ${p.trimStartSec.toFixed(1)}-${p.trimEndSec.toFixed(1)}`);
    updateParams(p);
  };
  b.engine.seekSec = (sec: number) => { calls.push(`seek ${sec.toFixed(1)}`); };
  // The file back again: 2% longer than the repair, every moment mapped onto it.
  b.engine.revertRepair = () => ({ info: { ...st().source, durationSec: 204 }, map: (sec: number) => sec * 1.02 });
  try {
    st().revertRepair();
  } finally {
    Object.assign(b.engine, { updateParams, seekSec, revertRepair });
  }
  const seek = calls.indexOf('seek 40.8');
  assert.ok(seek > 0, calls.join(' | '));
  assert.equal(calls[seek - 1], 'params 10.2-153.0', calls.join(' | '));
  assert.ok(Math.abs(st().playheadSec - 40.8) < 1e-9);
  assert.equal(st().driftRepair, null);
});

test('the master shows from the start, but a long set waits to be asked', async () => {
  await fresh('song.wav');
  assert.equal(st().processedView, true);
  await load('set.wav', { durationSec: 3600 });
  assert.equal(st().processedView, false, 'an hour is not rendered for having been opened');
  await load('next.wav');
  assert.equal(st().processedView, true, 'and the next song shows its master again');
  st().setProcessedView(false);
  await load('after.wav');
  assert.equal(st().processedView, false, 'switched off by hand, it stays off');
  st().setProcessedView(true);
});

test('play takes over from an MP3 preview that is still being made', () => {
  b.useStore.setState({ loaded: true, loading: false, playing: false, audition: { active: false, mode: 'codec', busy: true } });
  st().togglePlay();
  assert.equal(st().audition.busy, false, 'it does not start seconds later, over the song');
  assert.equal(st().playing, true);
  st().togglePlay();
});
