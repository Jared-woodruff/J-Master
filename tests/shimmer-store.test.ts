// DE-SHIMMER on the console: offered by the check sheet, a correction like
// the others (its own track's, in undo and projects, never in a slot), and
// what it takes away goes out of every render of the song.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, CLEAN_CHECKS, CLEAN_DIAG, type Booted } from './lib/store-harness';

let b: Booted;
before(async () => { b = await boot(); });
const st = () => b.useStore.getState();
const sent = () => b.engine.__params;
const SHIMMERS = { checks: { ...CLEAN_CHECKS, flicker: 0.82 } };

async function fresh(name = 'one.wav', over: Record<string, unknown> = {}, path: string | null = null): Promise<void> {
  b.useStore.setState({ batchRunning: false, exporting: null, diagOpen: false, autoFix: false, snapshots: { A: null, B: null }, activeSlot: 'A', presetAmount: 1, toasts: [] });
  st().applyPreset('flat');
  b.next.source = over;
  await st().loadFile(new ArrayBuffer(8), name, path);
  await sleep(0);
  b.tick(5000);
}

test('the check sheet offers it where the shimmer is plain; AUTO-FIX and undo treat it like any fix', async () => {
  await fresh('clean.wav', { checks: { ...CLEAN_CHECKS, flicker: 0.4 } });
  assert.equal(st().diagIssues.length, 0);
  assert.ok(st().diagChecks.some((c: any) => c.label === 'SHIMMER' && c.pass));
  await fresh('bad.wav', SHIMMERS);
  assert.deepEqual(st().diagIssues.map((i: any) => i.id), ['shimmer']);
  assert.equal(st().deshimmer, 0, 'nothing is done unasked');
  st().applyDiagFixes();
  assert.equal(st().deshimmer, 1);
  assert.equal(sent().deshimmer, 1);
  assert.ok(b.toasts().some((t) => t.includes('DE-SHIMMER 100%')));
  st().undo();
  assert.equal(st().deshimmer, 0);
  assert.equal(sent().deshimmer, 0);
});

test('it belongs to its track: not to the next one, a slot or a preset; a project keeps it', async () => {
  await fresh('mine.wav', {}, 'C:\\m\\mine.wav');
  st().setDeshimmer(0.6);
  st().switchSlot('B');
  assert.equal(st().deshimmer, 0.6, 'both slots hear the same repaired song');
  st().applyPreset('rock');
  assert.equal(st().deshimmer, 0.6);
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'x'; };
  await st().saveProject();
  await fresh('next.wav');
  assert.equal(st().deshimmer, 0);
  b.files.set('C:\\m\\mine.wav', new ArrayBuffer(8));
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster');
  assert.equal(st().deshimmer, 0.6);
  // A project from before there was one, and one that says nonsense.
  for (const [v, want] of [[undefined, 0], ['loud', 0], [7, 1]] as const) {
    const p = JSON.parse(saved);
    (p.console ?? p).deshimmer = v;
    await st().loadFile(new TextEncoder().encode(JSON.stringify(p)).buffer, 'p.jmaster');
    assert.equal(st().deshimmer, want, String(v));
  }
});

test('HEAR IT is for listening only: it goes with the knob, REF, the drawer and the track', async () => {
  await fresh();
  st().setStemsOpen(true);
  st().setShimmerSolo(true);
  assert.equal(st().shimmerSolo, false, 'nothing is taken, so there is nothing to hear');
  const on = () => { st().setDeshimmer(1); st().setShimmerSolo(true); assert.equal(sent().shimmerSolo, true); };
  on(); st().setDeshimmer(0);
  assert.equal(sent().shimmerSolo, false);
  on(); st().setBypass(true);
  assert.deepEqual([sent().shimmerSolo, sent().bypass], [false, true]);
  st().setBypass(false);
  on(); st().setLimiterDelta(true);
  assert.deepEqual([sent().shimmerSolo, sent().limiterDelta], [false, true]);
  st().setLimiterDelta(false);
  on(); st().setStemsOpen(false);
  assert.equal(sent().shimmerSolo, false);
  on(); st().undo(); st().undo(); st().undo();
  assert.equal(st().deshimmer === 0 && st().shimmerSolo, false, 'never on with the knob at rest');
  on(); await fresh('two.wav');
  assert.equal(sent().shimmerSolo, false);
});

test('how far the find is comes through to the console', () => {
  b.engine.shimmer = 'finding';
  b.engine.shimmerPct = 0.4249;
  b.engine.onPreviewUpdate();
  assert.deepEqual([st().shimmerState, st().shimmerPct], ['finding', 0.42]);
  b.engine.shimmer = 'ready';
  b.engine.shimmerPct = 1;
  b.engine.onPreviewUpdate();
  assert.equal(st().shimmerState, 'ready');
});

test('BATCH: the loaded song goes out as it is heard, a queued one by its own check', async () => {
  await fresh('loaded.wav', {}, 'C:\\q\\loaded.wav');
  st().setDeshimmer(0.7);
  st().clearBatch();
  b.engine.analyzeBuffers = async () => ({ lufs: -13, truePeakDb: -1, balanceOffsetDb: 0, diagnostics: { ...CLEAN_DIAG }, checks: { ...SHIMMERS.checks } });
  for (const n of ['loaded.wav', 'other.wav']) b.files.set(`C:\\q\\${n}`, new ArrayBuffer(8));
  b.bridge.pickFiles = async () => ['loaded.wav', 'other.wav'].map((name) => ({ path: `C:\\q\\${name}`, name }));
  b.useStore.setState({ batchDir: 'C:\\out' });
  await st().addBatchFiles();
  const asked: any[] = [];
  b.engine.inputFor = async (p: any) => { asked.push(p); return { l: new Float32Array(8), r: new Float32Array(8), lufs: -11.5, params: { ...p, deshimmer: 0, mix: null } }; };
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 2);
  assert.deepEqual([asked.length, asked[0].deshimmer], [1, 0.7], 'mixed where the solve mixes it');
  assert.deepEqual([b.renders[0].params.deshimmer, b.renders[0].lufs], [0, -11.5], 'and staged by how loud that is');
  assert.deepEqual([b.renders[1].params.deshimmer, b.renders[1].lufs], [1, -13], 'the other one takes its own fix along');
});
