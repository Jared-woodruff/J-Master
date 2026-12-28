// Which style suits a song, and a list where every song gets its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep } from './lib/store-harness';
import { suits, type SongMeasures } from '../src/audio/analysis/suits';
import { PRESETS } from '../src/audio/dsp/params';

const b = await boot();
const st = () => b.useStore.getState();
const N = 60;
/** A flat spectrum with some ranges raised, dB. */
const bands = (...raised: [number, number, number][]): number[] => Array.from({ length: N }, (_, i) => {
  const f = 20 * Math.pow(1000, (i + 0.5) / N);
  return raised.reduce((v, [lo, hi, db]) => (f >= lo && f < hi ? v + db : v), 0);
});
const song = (over: Partial<SongMeasures>): SongMeasures =>
  ({ bands: bands(), bpm: 120, lufs: -14, truePeakDb: -1, lra: 5, cutoffHz: null, ...over });

test('a style is picked from the pace, the bass, the highs and the range', () => {
  const deep = bands([20, 90, 8]), dark = bands([6000, 20000, -14]), bright = bands([6000, 20000, 6]), middle = bands([250, 2000, 5]);
  const cases: [Partial<SongMeasures>, string][] = [
    [{ bpm: 174, bands: deep }, 'dnb'],
    [{ bpm: 126, bands: deep }, 'house'],
    [{ bpm: 105, bands: deep }, 'electronic'],
    [{ bpm: 88, bands: deep }, 'hiphop'],
    [{ bpm: 72, bands: dark }, 'rnb'],
    [{ bpm: 0, lra: 14 }, 'cinematic'],
    [{ bpm: 0, lra: 4 }, 'ambient'],
    [{ bpm: 120, bands: bright }, 'pop'],
    [{ bpm: 150, bands: middle }, 'rock'],
    [{ bpm: 150 }, 'pop'],
    [{ bands: null, bpm: 174 }, 'pop'],
  ];
  for (const [over, id] of cases) assert.equal(suits(song(over)).presetId, id, JSON.stringify({ ...over, bands: undefined }));
  for (const [over] of cases) {
    const { presetId, why } = suits(song(over));
    assert.ok(PRESETS.some((p) => p.id === presetId), presetId);
    assert.match(why, /^[A-Z].*\.$/, 'said as a sentence');
  }
});

test('a song that came squashed gets less of its style', () => {
  assert.equal(suits(song({ lufs: -14, truePeakDb: -1 })).amount, 1);
  assert.equal(suits(song({ lufs: -9.5, truePeakDb: -0.5 })).amount, 0.8);
  assert.equal(suits(song({ lufs: -7, truePeakDb: -0.2 })).amount, 0.6);
  assert.equal(suits(song({ lufs: -80, truePeakDb: -80 })).amount, 1, 'silence is not squashed');
});

test('a song whose highs stop short is judged by the highs it has', () => {
  const cut = bands([10000, 20000, -40], [4000, 10000, 4], [20, 250, -8]);
  assert.match(suits(song({ bpm: 144, bands: cut, cutoffHz: 10000 })).why, /bright/);
  assert.doesNotMatch(suits(song({ bpm: 144, bands: cut })).why, /bright/);
});

// ── a list ────────────────────────────────────────────────────────────

/** Every file's first byte is its pace. */
const BPM: Record<number, number> = { 10: 126, 11: 174 };
b.engine.songOf = async (l: Float32Array) =>
  ({ bpm: BPM[l[0]] ?? 120, firstBarSec: 0, confidence: 1, sections: [], drift: null, measures: null });
b.engine.profileBuffers = async () => ({ bands: new Float32Array(bands([20, 90, 8])), lufs: -13, sideRatioDb: -8 });

async function list(...names: string[]): Promise<void> {
  const code: Record<string, number> = { 'club.wav': 10, 'fast.wav': 11 };
  for (const n of names) b.files.set(`C:\\q\\${n}`, new Uint8Array([code[n] ?? 0]).buffer);
  b.bridge.pickFiles = async () => names.map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  await st().addBatchFiles();
}
const scanned = async () => { for (let i = 0; i < 200 && !st().batchItems.every((it: any) => it.scanned); i++) await sleep(5); };
async function fresh(): Promise<void> {
  st().clearBatch();
  st().resetAll?.();
  b.useStore.setState({ batchDir: 'C:\\out', ...Object.fromEntries(['macros', 'presetId', 'lastPresetId', 'presetAmount', 'targetLufs', 'ceilingDb', 'advEq', 'stems', 'rides', 'matchEqGains', 'houseEvery']
    .map((k) => [k, (b.useStore.getInitialState() as any)[k]])) });
  b.renders.length = 0;
}
const preset = (id: string) => PRESETS.find((p) => p.id === id)!;

test('with no sound set, every song of a list gets the style that suits it, as loud as the list says', async () => {
  await fresh();
  await list('club.wav', 'fast.wav');
  assert.equal(st().batchSuits, true);
  // Pressed at once: nobody has listened to them yet.
  st().nudgeTarget(3);
  await st().startBatch();
  const [club, fast] = b.renders;
  assert.equal(club.params.density, preset('house').macros.density);
  assert.equal(fast.params.density, preset('dnb').macros.density);
  assert.notEqual(preset('house').macros.density, preset('dnb').macros.density);
  assert.deepEqual([club.params.targetLufs, fast.params.targetLufs], [-11, -11], 'not each as loud as its style');
  assert.ok(club.encode.tags.genre && fast.encode.tags.genre && club.encode.tags.genre !== fast.encode.tags.genre, 'and its genre in the file');
});

test('a style picked by hand wins, and brings its loudness', async () => {
  await fresh();
  await list('club.wav', 'fast.wav');
  await scanned();
  st().setBatchItemPreset(st().batchItems[1].id, 'ambient');
  await st().startBatch();
  assert.equal(b.renders[0].params.density, preset('house').macros.density);
  assert.equal(b.renders[1].params.density, preset('ambient').macros.density);
  assert.equal(b.renders[1].params.targetLufs, preset('ambient').targetLufs);
});

test('once there is a sound, a new list gets it, and what suits each is one press away', async () => {
  await fresh();
  st().setMacro('density', 0.33);
  await list('club.wav', 'fast.wav');
  await scanned();
  assert.equal(st().batchSuits, false);
  await st().startBatch();
  assert.deepEqual(b.renders.map((r) => r.params.density), [0.33, 0.33]);
  assert.ok(st().batchItems.every((it: any) => it.status === 'done'));

  st().setBatchSuits(true);
  assert.ok(st().batchItems.every((it: any) => it.status === 'pending' && it.outLufs === undefined), 'mastered in the other sound: to be done again');
  b.renders.length = 0;
  await st().startBatch();
  assert.deepEqual(b.renders.map((r) => r.params.density), [preset('house').macros.density, preset('dnb').macros.density]);

  // Songs added later join the list as it is set.
  await list('late.wav');
  assert.equal(st().batchSuits, true);
});

test('the open song keeps the sound you gave it, and only without one gets what suits it', async () => {
  await fresh();
  await st().loadFile(new ArrayBuffer(8), 'club.wav', 'C:\\q\\club.wav');
  await list('club.wav', 'fast.wav');
  await scanned();
  assert.equal(st().batchSuits, true);
  assert.equal(b.mod.itemStyle(st(), st().batchItems[0]).preset.id, 'house');
  st().setMacro('density', 0.33);
  assert.equal(b.mod.itemStyle(st(), st().batchItems[0]), null, 'yours');
  assert.equal(b.mod.itemStyle(st(), st().batchItems[1]).preset.id, 'dnb');
});

test('the open song of a list comes out the same whether or not it was listened to before the start', async () => {
  const { requestSourceProfile } = b.engine;
  b.engine.requestSourceProfile = b.engine.profileBuffers;
  b.tempo.value = { bpm: 126, firstBeatSec: 0, firstBarSec: 0, confidence: 1, sections: [], curve: null, beats: [], downbeat: 0, drift: null, measures: null };
  const house = preset('house').macros.density;
  const opened = async () => {
    await fresh();
    await st().loadFile(new ArrayBuffer(8), 'club.wav', 'C:\\q\\club.wav');
    // The scan starts with the other one, and stops as soon as something runs.
    await list('fast.wav', 'club.wav');
    assert.equal(st().batchItems[1].suits, undefined);
  };
  await opened();
  await st().startBatch();
  assert.equal(b.renders[1].params.density, house);
  assert.ok(b.renders[1].encode.tags.genre, 'its genre with it');
  assert.equal(st().batchItems[1].suits.presetId, 'house', 'and its row says which');

  // On a CD image as well.
  await opened();
  const { writeFileNew, appendFile, patchFile, commitFile } = b.bridge;
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string) => `${dir}\\${name}`, appendFile: async () => undefined, patchFile: async () => undefined,
    commitFile: async (p: string) => p,
  });
  await st().assembleAlbum();
  assert.equal(b.renders[1].params.density, house, b.toasts?.().join(' | '));

  // With a sound of its own it is asked nothing: it keeps that.
  await opened();
  st().setMacro('density', 0.33);
  st().setBatchSuits(true);
  await st().startBatch();
  assert.equal(b.renders[1].params.density, 0.33);
  Object.assign(b.bridge, { writeFileNew, appendFile, patchFile, commitFile });
  b.engine.requestSourceProfile = requestSourceProfile;
  b.tempo.value = null;
});

test('matched to your own releases, a list keeps to that', async () => {
  await fresh();
  b.useStore.setState({ houseEvery: true });
  await list('club.wav');
  assert.equal(st().batchSuits, false);
  b.useStore.setState({ houseEvery: false });
});

test('a project keeps how its list gets its styles', async () => {
  await fresh();
  await st().loadFile(new ArrayBuffer(8), 'club.wav', 'C:\\q\\club.wav');
  await list('club.wav', 'fast.wav');
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  for (const own of [true, false]) {
    st().setBatchSuits(own);
    await st().saveProject();
    st().setBatchSuits(!own);
    await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\q\\p.jmaster');
    assert.equal(st().batchSuits, own);
  }
  // One from before there was a choice: they all get the same.
  const old = JSON.parse(saved);
  delete old.batch.suits;
  st().setBatchSuits(true);
  await st().loadFile(new TextEncoder().encode(JSON.stringify(old)).buffer, 'p.jmaster', 'C:\\q\\p.jmaster');
  assert.equal(st().batchSuits, false);
  delete b.bridge.saveProjectFile;
});
