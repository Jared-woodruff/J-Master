// A song whose tempo was steadied: its project (also one from before 3.4),
// and what a list makes of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, CLEAN_CHECKS } from './lib/store-harness';
import { planRepair, type RepairPlan } from '../src/audio/analysis/repair';
import { rideAt } from '../src/audio/dsp/ride';

const b = await boot();
const st = () => b.useStore.getState();
const FS = 48000, SEC = 200, PATH = 'C:\\m\\drift.wav';
b.files.set(PATH, new ArrayBuffer(8));

const close = (got: number, want: number, what: string, tol = 0.002) => assert.ok(Math.abs(got - want) <= tol, `${what}: ${got} instead of ${want}`);
async function settled(pred: () => boolean, ms = 2000): Promise<void> {
  const until = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > until) throw new Error('timed out waiting');
    await sleep(3);
  }
}

/** The song goes from one tempo to another; the analysis takes a moment to say so. */
function goes(from: number, to: number): void {
  const curve = { startSec: 6, stepSec: 2, bpm: Array.from({ length: 95 }, (_, i) => from + ((to - from) * i) / 94) };
  b.tempo.value = { bpm: from, firstBeatSec: 0, firstBarSec: 0, confidence: 1, sections: [], curve, beats: [], downbeat: 0, drift: null, measures: null };
}
b.engine.requestTempo = async () => { await sleep(8); return b.tempo.value; };

// The engine's own arithmetic on a song of silence: only the stretching is left out.
const { loadFile } = b.engine;
b.engine.loadFile = async (...args: unknown[]) => {
  const src = await loadFile(...args);
  if (src) Object.assign(b.engine, { repair: null, original: null, take: { l: { length: src.durationSec * FS } } });
  return src;
};
/** Where a moment of the file is once it is steadied. */
function steadied(plan: RepairPlan, sec: number): number {
  let lo = 0, hi = plan.outLength;
  for (let i = 0; i < 48; i++) if (plan.warp((lo + hi) / 2) < sec * FS) lo = (lo + hi) / 2; else hi = (lo + hi) / 2;
  return lo / FS;
}
b.engine.repairBase = () => null;
b.engine.repairDrift = async (targetBpm: number) => {
  const tempo = await b.engine.requestTempo();
  const plan = planRepair(tempo.curve, targetBpm, FS, SEC * FS);
  await sleep(8);
  const info = { ...b.engine.source, durationSec: plan.outLength / FS };
  Object.assign(b.engine, { repair: { targetBpm, plan, originalDurationSec: SEC }, original: { take: b.engine.take, tempo, tempoRaw: tempo }, source: info });
  return { info, map: (sec: number) => steadied(plan, sec) };
};

const text = (json: string) => new TextEncoder().encode(json).buffer;
async function open(name = 'drift.wav', path: string | null = PATH): Promise<void> {
  b.useStore.setState({ toasts: [] });
  await st().loadFile(new ArrayBuffer(8), name, path);
}
async function save(): Promise<string> {
  let json = '';
  b.bridge.saveProjectFile = async (_n: string, text: string) => { json = text; return 'C:\\m\\p.jmaster'; };
  await st().saveProject();
  return json;
}
const steady = () => settled(() => st().driftRepair !== null && !st().repairing);
/** Cut at both ends, a line over the middle, and the tempo steadied. */
async function made(from: number, to: number): Promise<void> {
  goes(from, to);
  await open();
  st().setTrim('start', 3);
  st().setTrim('end', 196);
  st().drawRide('air', [100, 0, 101, 0.3, 190, 0.3, 191, 0], 'r');
  void st().repairDrift(from);
  await steady();
}
const ends = () => [st().trimStartSec, st().trimEndSec];
function same(was: { ends: number[]; rides: any }, what: string): void {
  close(ends()[0], was.ends[0], `${what}: the start`);
  close(ends()[1], was.ends[1], `${what}: the end`);
  assert.equal(st().rides.air.length, was.rides.air.length, what);
  for (let i = 0; i < was.rides.air.length; i++) close(st().rides.air[i], was.rides.air[i], `${what}: the line`);
}
const now = () => ({ ends: ends(), rides: st().rides });
/** The same project as 3.3 wrote it: its times in the steadied song's seconds, and nothing that says so. */
function older(json: string, was: { ends: number[]; rides: any }): string {
  const proj = JSON.parse(json);
  delete proj.track.repair.times;
  Object.assign(proj.console, { trimStartSec: was.ends[0], trimEndSec: was.ends[1], rides: was.rides });
  return JSON.stringify(proj);
}

for (const [from, to, how] of [[126, 120, 'shorter'], [120, 126, 'longer']] as const) {
  test(`a song that steadying made ${how} has its cuts and lines where they were, however often its project is opened`, async () => {
    await made(from, to);
    const was = now();
    assert.ok(how === 'longer' ? was.ends[1] > SEC : was.ends[1] < 194, `the end moved with the music: ${was.ends[1]}`);
    let json = await save();
    for (let i = 1; i <= 3; i++) {
      await st().loadFile(text(json), 'p.jmaster', null);
      await steady();
      same(was, `opened ${i} times`);
      json = await save();
    }
    // Its tempo put back, everything is where it was drawn.
    b.engine.revertRepair = () => {
      const { repair, original } = b.engine;
      const info = { ...b.engine.source, durationSec: SEC };
      const map = (sec: number) => repair.plan.warp(sec * FS) / FS;
      Object.assign(b.engine, { repair: null, original: null, source: info, take: original.take });
      return { info, map };
    };
    st().revertRepair();
    close(ends()[0], 3, 'the start in the file');
    close(ends()[1], 196, 'the end in the file');
    close(rideAt(st().rides.air, 150), 0.3, 'the line in the file');
  });

  test(`a project from before 3.4 of a song that steadying made ${how} comes back as it was saved`, async () => {
    await made(from, to);
    const was = now(), json = older(await save(), was);
    await st().loadFile(text(json), 'p.jmaster', null);
    // Saved again before its tempo is known: that one opens the same.
    const early = await save();
    await steady();
    same(was, 'opened');
    await st().loadFile(text(early), 'p.jmaster', null);
    await steady();
    same(was, 'saved while it was opening');
  });
}

test('a steadied project whose song has to be found first keeps its cuts and lines as well', async () => {
  await made(126, 120);
  const was = now(), json = await save();
  for (const [what, project] of [['as it is saved now', json], ['as 3.3 saved it', older(json, was)]]) {
    b.useStore.setState({ loaded: false, source: null, trackPath: null, driftRepair: null });
    b.files.delete(PATH);
    await st().loadFile(text(project), 'p.jmaster', null);
    assert.equal(st().driftRepair, null, what);
    // Saved again without its song: still that song's times.
    const waiting = await save();
    b.files.set(PATH, new ArrayBuffer(8));
    await open();
    const early = await save();
    await steady();
    same(was, what);
    for (const [when, again] of [['without its song', waiting], ['as soon as its song was found', early]]) {
      await st().loadFile(text(again), 'p.jmaster', null);
      await steady();
      same(was, `${what}, saved ${when}`);
    }
  }
});

test('an old project whose tempo can’t be steadied again has its cuts on the same moments of the file', async () => {
  await made(126, 120);
  const was = now(), json = older(await save(), was);
  const { repairDrift } = b.engine;
  b.engine.repairDrift = async () => { throw new Error('it stopped'); };
  await st().loadFile(text(json), 'p.jmaster', null);
  await save();
  b.engine.repairDrift = repairDrift;
  assert.equal(st().driftRepair, null);
  close(ends()[0], 3, 'the start in the file');
  close(ends()[1], 196, 'the end in the file');
});

test('what you change in an old project before its tempo is known stays, and the rest still moves', async () => {
  await made(126, 120);
  const was = now(), json = older(await save(), was);
  const { repairDrift } = b.engine;
  b.engine.repairDrift = async () => { throw new Error('left as the file is, to read the figures there'); };
  await st().loadFile(text(json), 'p.jmaster', null);
  st().setTrim('start', 10);
  st().setBalance(0.5);
  await save();
  assert.equal(ends()[0], 10, 'where you put it');
  close(ends()[1], 196, 'the end in the file');
  close(rideAt(st().rides.air, 150), 0.3, 'the line in the file');
  close(rideAt(st().rides.air, 100), 0, 'where it starts');
  // And back past the change: the project's own start, in the file.
  st().undo();
  st().undo();
  close(ends()[0], 3, 'the start in the file');
  close(ends()[1], 196, 'the end is still there');
  b.engine.repairDrift = repairDrift;
});

test('a line drawn while its tempo was being measured is where it was drawn, beside the project’s own', async () => {
  await made(126, 120);
  const was = now(), json = older(await save(), was);
  const { repairDrift } = b.engine;
  b.engine.repairDrift = async () => { throw new Error('left as the file is, to read the figures there'); };
  await st().loadFile(text(json), 'p.jmaster', null);
  const tone = [50, 0, 51, 0.5, 80, 0.5, 81, 0], air = [10, 0, 11, 0.2, 20, 0.2, 21, 0];
  st().drawRide('tone', tone, 'q');
  st().drawRide('air', air, 'r');
  await save();
  assert.deepEqual(st().rides, { tone, air }, 'both as you drew them');
  st().undo();
  assert.deepEqual(st().rides.tone, tone);
  close(rideAt(st().rides.air, 150), 0.3, 'the project’s');
  st().undo();
  assert.equal(st().rides.tone, undefined);
  close(rideAt(st().rides.air, 189.5), 0.3, 'the project’s, in the file');
  close(rideAt(st().rides.air, 191.2), 0, 'to where it ends');
  b.engine.repairDrift = repairDrift;
});

test('asked three times to save while that is going on, it is saved once', async () => {
  await made(126, 120);
  const json = older(await save(), now());
  await st().loadFile(text(json), 'p.jmaster', null);
  let dialogs = 0;
  b.bridge.saveProjectFile = async () => { dialogs++; return 'C:\\m\\p.jmaster'; };
  await Promise.all([st().saveProject(), st().saveProject(), st().saveProject()]);
  assert.equal(dialogs, 1);
  await st().saveProject();
  assert.equal(dialogs, 2, 'and again when asked again');
  // Also when the figures can't be put in place.
  const { momentsOf } = b.engine;
  b.engine.momentsOf = async () => () => { throw new Error('no such moment'); };
  await st().loadFile(text(json), 'p.jmaster', null);
  await st().saveProject();
  assert.equal(dialogs, 3);
  b.engine.momentsOf = momentsOf;
  await steady();
});

test('a save that waits while another such project is opened has that one, its cuts where they are', async () => {
  // The engine gives a song that has gone meanwhile nothing.
  const { repairDrift } = b.engine;
  b.engine.repairDrift = async (bpm: number) => {
    const src = b.engine.source;
    await b.engine.requestTempo();
    return b.engine.source === src ? repairDrift(bpm) : null;
  };
  await made(126, 120);
  const one = older(await save(), now());
  b.tick(5000);
  st().setTrim('start', 40);
  st().setTrim('end', 150);
  const was = now(), two = older(await save(), was);
  const files: string[] = [];
  b.bridge.saveProjectFile = async (_n: string, json: string) => { files.push(json); return 'C:\\m\\p.jmaster'; };
  await st().loadFile(text(one), 'one.jmaster', null);
  const saving = st().saveProject();
  await st().loadFile(text(two), 'two.jmaster', null);
  await saving;
  await steady();
  same(was, 'the second project');
  assert.equal(files.length, 1);
  await st().loadFile(text(files[0]), 'saved.jmaster', null);
  await steady();
  same(was, 'the one that was saved');
  b.engine.repairDrift = repairDrift;
});

test('a steadied song goes out of a list as it stands, and needs its file for nothing', async () => {
  await made(126, 120);
  while (st().undoDepth > 0) st().undo();
  assert.deepEqual([b.mod.worked(st()), ends()], ['no', [0, 0]]);
  st().clearBatch();
  const { currentAudio } = b.engine;
  b.engine.currentAudio = () => ({ l: new Float32Array(4), r: new Float32Array(4), durationSec: st().source.durationSec, lufs: -12 });
  b.files.set('C:\\m\\other.wav', new Uint8Array([1]).buffer);
  b.bridge.pickFiles = async () => ['drift.wav', 'other.wav'].map((n) => ({ name: n, path: `C:\\m\\${n}` }));
  // The record's levels are planned before anything is mastered.
  b.useStore.setState({ batchDir: 'C:\\out', albumLevels: 'record' });
  await st().addBatchFiles();
  assert.ok(b.mod.asItStands(st(), st().batchItems[0]));
  // Its file goes before anybody has measured it.
  b.files.delete(PATH);
  const { writeFileNew, appendFile, patchFile, commitFile } = b.bridge;
  Object.assign(b.bridge, {
    writeFileNew: async (dir: string, name: string) => `${dir}\\${name}`, appendFile: async () => undefined, patchFile: async () => undefined,
    commitFile: async (p: string) => p,
  });
  b.renders.length = 0;
  await st().assembleAlbum();
  assert.equal(b.renders.length, 2, b.toasts().join(' | '));
  assert.equal(b.renders[0].lufs, -12, 'the take that plays');
  const view = b.mod.albumView(st());
  assert.deepEqual([view.waiting, view.rows[0].unreadable], [0, false]);
  close(view.rows[0].keptSec, st().source.durationSec, 'as long as it plays');
  b.files.set(PATH, new ArrayBuffer(8));
  Object.assign(b.bridge, { writeFileNew, appendFile, patchFile, commitFile });
  b.engine.currentAudio = currentAudio;
  b.useStore.setState({ albumLevels: 'target' });
  st().clearBatch();
});

test('a song in a list is measured as its file is, also while it is open with a steadied tempo', async () => {
  await made(126, 120);
  st().clearBatch();
  const lengths: number[] = [];
  const { decodeOnly, analyzeBuffers } = b.engine;
  b.engine.decodeOnly = async (bytes: ArrayBuffer) => ({ ...await decodeOnly(bytes), durationSec: SEC });
  b.engine.analyzeBuffers = async (l: Float32Array) => {
    lengths.push(l.length);
    return { ...await analyzeBuffers(l), checks: { ...CLEAN_CHECKS } };
  };
  b.engine.currentAudio = () => ({ l: new Float32Array(4), r: new Float32Array(4), durationSec: st().source.durationSec, lufs: -12 });
  b.bridge.pickFiles = async () => [{ name: 'drift.wav', path: PATH }];
  b.useStore.setState({ batchDir: 'C:\\out', albumLevels: 'record' });
  await st().addBatchFiles();
  // At once: nobody has listened to it, and keeping the differences needs its measure first.
  await st().startBatch();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  assert.equal(st().batchItems[0].durationSec, SEC, 'the length of its file, for when another song is open');
  assert.ok(lengths.length > 0 && lengths.every((n) => n === 8), 'not the take that plays');
  close(b.mod.albumView(st()).rows[0].keptSec, ends()[1] - ends()[0], 'and the album has it as it plays');
  Object.assign(b.engine, { decodeOnly, analyzeBuffers });
  b.useStore.setState({ albumLevels: 'target' });
  st().clearBatch();
});
