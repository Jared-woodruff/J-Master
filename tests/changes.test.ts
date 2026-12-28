// "Master it for me" one thing at a time: every fix, the style and the
// loudness has a switch, each is out or in whatever the others are, and
// "Undo everything" goes back to before all of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/audio/dsp/params';
import { rideAt } from '../src/audio/dsp/ride';
import { deriveDiagnosis } from '../src/state/diagnosis';
import { boot, sleep, CLEAN_CHECKS, CLEAN_DIAG } from './lib/store-harness';

const b = await boot();
const st = () => b.useStore.getState();
const { changesOf, changesText, DONE } = await import('../src/lib/what-was-done');
const { styleChanged } = await import('../src/state/changes');
const { workedOn, soundUntouched, stepStatus, problemsOf, strayBass, straySide, inPlay } = await import('../src/lib/step-status');

const HARSH = { ...CLEAN_DIAG, harshRelDb: -5, corrWorst: 0.1 };   // harsh highs, a width that jumps around
async function open(over: Record<string, unknown> = {}): Promise<void> {
  b.useStore.setState({ snapshots: { A: null, B: null }, activeSlot: 'A', platformId: null, masterItReport: null });
  st().applyPreset('flat');
  b.next.source = { lufs: -18, truePeakDb: -1, diagnostics: HARSH, balanceOffsetDb: 2, checks: { ...CLEAN_CHECKS, headSilenceSec: 3 }, ...over };
  await st().loadFile(new ArrayBuffer(8), 'a.wav', null);
  b.useStore.setState((s: any) => ({ presetAmount: 1, meta: { ...s.meta, genre: 'Mine' } }));
  b.tick(5000);
}
/** All of the console that has a sound, and the tag. */
const sound = () => {
  const { macros, targetLufs, ceilingDb, platformId, presetId, lastPresetId, presetAmount, balanceDb, bassMono, trimStartSec, trimEndSec, fadeInSec, rides, advEq, meta } = st();
  return JSON.parse(JSON.stringify({ macros, targetLufs, ceilingDb, platformId, presetId, lastPresetId, presetAmount, balanceDb, bassMono, trimStartSec, trimEndSec, fadeInSec, rides, advEq, genre: meta.genre }));
};
const switches = () => Object.fromEntries(changesOf(st()).map((c: any) => [c.id, c.on]));
const said = (id: string) => changesOf(st()).find((c: any) => c.id === id);

test('it says what it did, one thing at a time', async () => {
  await open();
  assert.deepEqual(changesOf(st()), [], 'nothing yet');
  await st().masterIt();
  const r = st().masterItReport;
  assert.deepEqual(changesOf(st()).map((c: any) => [c.text, c.on]), [
    ['Stereo width steadied', true], ['Song centred', true], ['Harsh highs smoothed', true], ['Silence cut', true],
    [`${r.presetName} style`, true], [`${(st().targetLufs + 18).toFixed(1)} dB louder`, true],
  ]);
  assert.equal(said('style')!.why, r.why);
  assert.ok(!styleChanged(st()), 'what a fix needs of a slider is not a change to the style');
  // The master stops short of its loudness: it says how loud it is.
  b.useStore.setState({ landedShort: st().targetLufs - 1 });
  assert.equal(said('loudness')!.text, `${(st().targetLufs + 17).toFixed(1)} dB louder`);
  b.useStore.setState({ landedShort: null });
});

test('how much of it is in is said in a word, for whoever looks for it later', async () => {
  await open();
  assert.equal(changesText(st()), '', 'nothing yet');
  await st().masterIt();
  assert.equal(changesText(st()), '6 changes');
  const ids = changesOf(st()).map((c: any) => c.id);
  for (const id of ids.slice(1)) st().setChange(id, false);
  assert.equal(changesText(st()), '1 change');
  st().setChange(ids[0], false);
  assert.equal(changesText(st()), 'No changes', 'but still there to be switched in');
  st().undoMasterIt();
  assert.equal(changesText(st()), '');
});

test('every fix it can put in has words of its own', () => {
  const bad = [
    { ...CLEAN_DIAG, harshRelDb: 0, sideBassRelDb: 0, corrWorst: -0.2 }, { ...CLEAN_DIAG, corrMean: -0.9 }, { ...CLEAN_DIAG, deadChannel: 'left' as const },
  ];
  const ids = new Set(bad.flatMap((d) => deriveDiagnosis(d, 3, {
    ...CLEAN_CHECKS, cutoffHz: 16000, cutoffDropDb: 40, headSilenceSec: 4, tailSilenceSec: 9, abruptStart: true, abruptEnd: true, clippedRuns: 900, flicker: 0.9,
  } as any, 200).issues.filter((i) => i.recommended).map((i) => i.id)));
  assert.ok(ids.size >= 9);
  assert.deepEqual([...ids].filter((id) => !DONE[id]), []);
});

test('each one goes out by itself, and comes back as it was', async () => {
  await open();
  await st().masterIt();
  const all = sound(), r = st().masterItReport;
  for (const { id } of changesOf(st())) {
    b.tick(5000);
    const depth = st().undoDepth;
    st().setChange(id, false);
    assert.deepEqual(switches(), { width: true, balance: true, smooth: true, trim: true, style: true, loudness: true, [id]: false }, id);
    assert.equal(st().undoDepth, depth + 1, 'one step');
    const without = sound();
    st().setChange(id, false);
    assert.equal(st().undoDepth, depth + 1, 'out is out');
    st().undo();
    assert.deepEqual(sound(), all, `${id}, undone`);
    st().redo();
    assert.deepEqual(sound(), without, `${id}, done again`);
    st().setChange(id, true);
    assert.deepEqual(sound(), all, `${id}, back in`);
  }
  st().setChange('style', false);
  assert.deepEqual([st().macros.density, st().macros.smooth, st().macros.width, st().meta.genre], [0, 0.5, 0.92, 'Mine'], 'at rest but for the fixes');
  assert.equal(st().targetLufs, r.targetLufs, 'as loud as before');
  assert.equal(said('style')!.text, `${r.presetName} style`, 'and it says what would come back');
  st().setChange('loudness', false);
  assert.equal(st().targetLufs, -18, 'as loud as it came');
  assert.equal(said('loudness')!.text, `${(r.targetLufs + 18).toFixed(1)} dB louder`);
});

test('whatever is switched in whatever order, each stands where it was put', async () => {
  await open();
  await st().masterIt();
  const all = sound();
  const want: Record<string, boolean> = switches(), ids = Object.keys(want);
  let seed = 7;
  const roll = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let i = 0; i < 400; i++) {
    const id = ids[roll(ids.length)];
    want[id] = !want[id];
    st().setChange(id, want[id]);
    assert.deepEqual(switches(), want, `after ${i + 1}, ${id}`);
  }
  for (const id of ids) st().setChange(id, true);
  assert.deepEqual(sound(), all);
});

test('a style that was changed by hand comes back with those changes', async () => {
  await open();
  await st().masterIt();
  b.tick(5000);
  st().setMacro('tone', 0.33);
  assert.ok(styleChanged(st()));
  const mine = sound();
  st().setChange('style', false);
  assert.equal(st().macros.tone, 0);
  st().setChange('style', true);
  assert.deepEqual(sound(), mine);
  // Another one picked since is the one it speaks of.
  st().applyPreset('metal');
  assert.match(said('style')!.text, /^Metal style/);
  st().setChange('style', false);
  st().setChange('style', true);
  assert.equal(st().presetId, 'metal');
});

test('Undo everything goes back to before it, whatever was done since, and one undo brings all of it back', async () => {
  await open();
  const came = sound();
  await st().masterIt();
  b.tick(5000);
  st().setChange('trim', false);
  st().setAdvBand(2, { gainDb: 3 });
  st().setMacro('air', 0.9);
  const then = sound(), ticks = switches();
  st().undoMasterIt();
  assert.deepEqual(sound(), came);
  assert.equal(st().masterItReport, null);
  assert.ok(!workedOn(st()), 'ready to master again');
  st().undo();
  assert.deepEqual(sound(), then);
  assert.deepEqual(switches(), ticks, 'and it says what it did again');
  st().redo();
  assert.deepEqual([sound(), st().masterItReport], [came, null]);
  // Taken back with Ctrl+Z and done again, it says so as well.
  await st().masterIt();
  const mastered = sound();
  st().undo();
  assert.equal(st().masterItReport, null);
  st().redo();
  assert.deepEqual(sound(), mastered);
  assert.equal(Object.keys(switches()).length, 6);
});

test('it goes back in the settings it ran in', async () => {
  await open();
  await st().masterIt();
  b.tick(5000);
  st().switchSlot('B');
  st().applyPreset('metal');
  st().undoMasterIt();
  assert.deepEqual([st().activeSlot, st().presetId], ['A', 'flat']);
});

test('Undo everything goes back to the same moments of the music when the tempo was steadied since', async () => {
  // Steadied, this song runs half as long.
  const steady = async () => {
    const { repairDrift, repairBase, repair } = b.engine;
    const info = { ...st().source, durationSec: st().source.durationSec / 2 };
    b.engine.repairBase = () => null;
    b.engine.repair = { originalDurationSec: st().source.durationSec };
    b.engine.repairDrift = async () => ({ info, map: (sec: number) => sec / 2 });
    try { await st().repairDrift(120); await sleep(5); } finally { Object.assign(b.engine, { repairDrift, repairBase, repair }); }
    assert.equal(st().source, info);
  };
  const begin = async () => {
    await open();   // 200 s
    st().setTrim('end', 180);
    st().drawRide('air', [100, 0, 101, 0.3, 120, 0.3, 121, 0], 'r');
    b.tick(5000);
    await st().masterIt();
    b.tick(5000);
  };
  const back = (what: string) => {
    st().undoMasterIt();
    assert.equal(st().trimEndSec, 90, what);
    assert.ok(Math.abs(rideAt(st().rides.air, 55) - 0.3) < 1e-6, what);
    assert.ok(Math.abs(rideAt(st().rides.air, 100)) < 1e-6, what);
  };
  await begin();
  await steady();
  back('the report that stands');

  // Taken back before the tempo was steadied: what it did is only in the history then.
  await begin();
  st().undoMasterIt();
  await steady();
  st().undo();
  back('the report the history brings back');
});

test('cutting the silence, or putting it back, leaves an end alone that was cut into the music by hand', async () => {
  const silent = { checks: { ...CLEAN_CHECKS, headSilenceSec: 3, tailSilenceSec: 6 } };
  const ends = () => [st().trimStartSec, st().trimEndSec];
  await open(silent);   // 200 s, the music from 3 to 194
  await st().masterIt();
  assert.deepEqual(ends(), [2.95, 194.5]);
  st().setChange('trim', false);
  assert.deepEqual(ends(), [0, 0]);

  await open(silent);
  st().setTrim('end', 150);
  await st().masterIt();
  assert.deepEqual(ends(), [2.95, 150]);
  assert.equal(switches().trim, true);
  st().setChange('trim', false);
  assert.deepEqual([ends(), switches().trim], [[0, 150], false]);
  st().setChange('trim', true);
  assert.deepEqual(ends(), [2.95, 150]);
  st().undoMasterIt();
  assert.deepEqual(ends(), [0, 150]);

  await open(silent);
  st().setTrim('start', 40);
  st().fixIssue('trim');
  assert.deepEqual(ends(), [40, 194.5]);
  st().unfixIssue('trim');
  assert.deepEqual(ends(), [40, 0]);

  // Both by hand: there is nothing else its Undo could mean.
  st().setTrim('end', 150);
  assert.deepEqual(problemsOf(st()).fixed.map((i: any) => i.id).includes('trim'), true);
  st().unfixIssue('trim');
  assert.deepEqual(ends(), [0, 0]);
});

test('the silence comes back at both ends although the steadied song measures them a little differently', async () => {
  // As far apart as slow swells have measured: 0.12 s at the start, 0.52 s at the end.
  for (const [headSilenceSec, tailSilenceSec] of [[4.682, 6], [4.801, 5.477], [4.682, 5.477]]) {
    const quiet = { ...CLEAN_CHECKS, headSilenceSec: 4.801, tailSilenceSec: 6 };
    await open({ checks: quiet });
    st().fixIssue('trim');
    assert.deepEqual([st().trimStartSec, st().trimEndSec], [4.751, 194.5]);
    const { revertRepair } = b.engine;
    b.useStore.setState({ driftRepair: { targetBpm: 110, fromBpm: 110, toBpm: 110, originalDurationSec: 200 } });
    b.engine.revertRepair = () => ({ info: { ...st().source, checks: { ...quiet, headSilenceSec, tailSilenceSec } }, map: (sec: number) => sec });
    try { st().revertRepair(); } finally { b.engine.revertRepair = revertRepair; }
    st().unfixIssue('trim');
    assert.deepEqual([st().trimStartSec, st().trimEndSec], [0, 0], `${headSilenceSec} ${tailSilenceSec}`);
  }
});

test('what is said of the silence holds however much of it is cut', () => {
  const { issues } = deriveDiagnosis(CLEAN_DIAG as any, 0, { ...CLEAN_CHECKS, headSilenceSec: 2.4, tailSilenceSec: 6 } as any, 200);
  assert.equal(issues.find((i) => i.id === 'trim')!.spec, 'The music plays from 0:02 to 3:14');
});

test('a song that is as loud as its style, or too quiet to say, has no switch for loudness', async () => {
  await open({ lufs: -10 });
  b.useStore.setState({ targetLufs: -10 });
  await st().masterIt();
  const own = st().targetLufs;
  await open({ lufs: own + 0.2 });
  await st().masterIt();
  assert.ok(!('loudness' in switches()));
  // Until somebody makes it louder or quieter.
  st().nudgeTarget(-3);
  assert.equal(said('loudness')!.text, '3.2 dB quieter');
  st().setChange('loudness', false);
  assert.equal(st().targetLufs, +(own + 0.2).toFixed(1));
  await open({ lufs: -70 });
  await st().masterIt();
  assert.ok(!('loudness' in switches()));
});

// ── styles, fixes and loudness keep out of each other's way ───────────

test('a fix stays in whichever style is picked, and no style depends on the ones tried before it', async () => {
  await open();
  st().fixIssue('smooth');
  st().fixIssue('width');
  for (const p of PRESETS) {
    st().applyPreset(p.id);
    assert.ok(st().macros.smooth >= 0.5 && st().macros.width <= 0.92, p.id);
    assert.ok(!styleChanged(st()), p.id);
  }
  st().setPresetAmount(0.4);
  assert.ok(st().macros.smooth >= 0.5);
  // Not asked for: what one style does to the highs goes with that style.
  await open();
  st().applyPreset('pop');
  const plain = sound().macros;
  await open();
  for (const p of PRESETS) st().applyPreset(p.id);
  st().applyPreset('pop');
  assert.deepEqual(sound().macros, plain);
});

test('where the song will be played is chosen once: trying styles leaves it alone', async () => {
  await open();
  st().applyPreset('metal');
  assert.notEqual(st().targetLufs, -14, 'a style brings the loudness its kind of music has');
  st().applyPlatform('spotify');
  st().applyPreset('hyperpop');
  assert.deepEqual([st().targetLufs, st().ceilingDb, st().platformId], [-14, -1, 'spotify']);
  await st().masterIt();
  assert.deepEqual([st().targetLufs, st().platformId], [-14, 'spotify']);
});

test('taking back your changes to a style moves its sliders and nothing else', async () => {
  await open();
  st().applyPreset('rock');
  const depth = st().undoDepth;
  st().revertPreset();
  assert.equal(st().undoDepth, depth, 'nothing to take back');
  st().nudgeTarget(-2);
  assert.ok(!styleChanged(st()), 'louder or quieter is still that style');
  const lufs = st().targetLufs;
  st().setMacro('density', 0.9);
  assert.ok(styleChanged(st()));
  st().revertPreset();
  assert.ok(!styleChanged(st()));
  assert.equal(st().macros.density, PRESETS.find((p) => p.id === 'rock')!.macros.density);
  assert.equal(st().targetLufs, lufs);
});

// ── a fix is the song's ───────────────────────────────────────────────

const styleOfId = (id: string) => PRESETS.find((p) => p.id === id)!.macros;
/** An open song with both fixes that work through a slider put in, in a style that has neither. */
async function fixedIn(style: string, path: string | null = null): Promise<void> {
  await open();
  if (path) b.useStore.setState({ trackPath: path });
  st().applyPreset(style);
  st().applyDiagFixes();
  b.tick(5000);
  assert.deepEqual([st().macros.width, st().macros.smooth, st().sliderFixes], [0.92, 0.5, { width: 0.92, smooth: 0.5 }]);
}

test('the next song gets the style as it is, whichever settings are in force', async () => {
  await fixedIn('electronic');
  st().copyToOtherSlot();
  st().setMacro('density', 0.11);
  await st().loadFile(new ArrayBuffer(8), 'next.wav', null);
  assert.deepEqual(st().macros, { ...styleOfId('electronic'), density: 0.11 }, 'your own hand goes along, the fixes do not');
  assert.deepEqual(st().sliderFixes, {});
  st().switchSlot('B');
  assert.deepEqual(st().macros, styleOfId('electronic'));
  assert.ok(!styleChanged(st()));
});

test('in a list, every other song gets the style as it is, and the open one keeps its fixes in any style', async () => {
  st().clearBatch();
  await fixedIn('electronic', 'C:\\q\\open.wav');
  b.files.set('C:\\q\\open.wav', new ArrayBuffer(8));
  b.files.set('C:\\q\\other.wav', new ArrayBuffer(8));
  b.bridge.pickFiles = async () => ['open.wav', 'other.wav'].map((name) => ({ name, path: `C:\\q\\${name}` }));
  b.useStore.setState({ batchDir: 'C:\\out' });
  await st().addBatchFiles();
  st().setBatchItemPreset(st().batchItems[0].id, 'rock');
  b.renders.length = 0;
  await st().startBatch();
  const [mine, other] = b.renders.map((r) => r.params);
  assert.deepEqual([mine.width, mine.smooth, mine.density], [0.92, 0.5, styleOfId('rock').density]);
  assert.deepEqual([other.width, other.smooth, other.density], [styleOfId('electronic').width, styleOfId('electronic').smooth, styleOfId('electronic').density]);
  st().clearBatch();
});

test('fixes alone are no style: the song still counts as it came', async () => {
  await open();
  st().applyDiagFixes();
  assert.ok(soundUntouched(st()));
  assert.equal(stepStatus('sound', st()).text, 'As it came');
  st().setMacro('width', 0.8);
  assert.ok(!soundUntouched(st()));
});

test('a project comes back with its fixes still fixes', async () => {
  await fixedIn('electronic');
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\p.jmaster'; };
  b.useStore.setState((s: any) => ({ trackPath: 'C:\\m\\a.wav', source: { ...s.source, name: 'a.wav' } }));
  await st().saveProject();
  delete b.bridge.saveProjectFile;
  const openIt = (json: string) => st().loadFile(new TextEncoder().encode(json).buffer, 'p.jmaster', null);
  await open();
  // Its song is not where it was: it is waited for, and its sound with it.
  await openIt(saved);
  assert.deepEqual(st().macros.width, 0.92);
  b.next.source = { diagnostics: HARSH, balanceOffsetDb: 2 };
  await st().loadFile(new ArrayBuffer(8), 'a.wav', null);
  assert.deepEqual([st().macros.width, st().sliderFixes], [0.92, { width: 0.92, smooth: 0.5 }]);
  assert.ok(!styleChanged(st()));
  st().applyPreset('trance');
  assert.deepEqual([st().macros.width, st().macros.smooth], [0.92, 0.5]);
  // Whatever a file says of them is made sense of first.
  const odd = JSON.parse(saved);
  odd.console.sliderFixes = { width: 'wide', smooth: 9, tone: 1 };
  await openIt(JSON.stringify(odd));
  assert.deepEqual(st().sliderFixes, { smooth: 1 });
  delete odd.console.sliderFixes;
  await openIt(JSON.stringify(odd));
  assert.deepEqual([st().sliderFixes, st().macros.width], [{}, 0.92], 'one from before opens as it was saved');
});

test('settings A and B each have their own sliders, and what the fixes made of them', async () => {
  await open();
  st().applyPreset('electronic');
  st().copyToOtherSlot();
  st().applyDiagFixes();
  st().switchSlot('B');
  assert.deepEqual([st().macros, st().sliderFixes], [styleOfId('electronic'), {}]);
  st().unfixIssue('width');
  st().switchSlot('A');
  st().applyPreset('trance');
  assert.equal(st().macros.width, 0.92);
});

test('a style of your own is saved without what was a fix of one song', async () => {
  await fixedIn('electronic');
  st().setMacro('density', 0.77);
  st().saveUserPreset('Mine');
  const mine = st().userPresets.find((p: any) => p.name === 'Mine');
  assert.deepEqual(mine.macros, { ...styleOfId('electronic'), density: 0.77 });
  assert.equal(st().presetId, mine.id);
  assert.ok(!styleChanged(st()));
  st().deleteUserPreset(mine.id);
});

test('moved past by hand, a fix is out until it is asked for, or the hand is taken back', async () => {
  await fixedIn('electronic');
  st().setMacro('width', 1.2);
  assert.ok(problemsOf(st()).open.some((i: any) => i.id === 'width'));
  assert.ok(styleChanged(st()));
  st().revertPreset();
  assert.equal(st().macros.width, 0.92);
  b.tick(5000);
  st().setMacro('width', 1.2);
  st().applyPreset('trance');
  assert.equal(st().macros.width, styleOfId('trance').width);
  st().fixIssue('width');
  assert.equal(st().macros.width, 0.92);
  st().unfixIssue('width');
  assert.equal(st().macros.width, styleOfId('trance').width);
});

test('a style that sees to a problem by itself: fixed or not, the slider is the style’s', async () => {
  await open();
  st().applyPreset('lofi');
  assert.ok(problemsOf(st()).fixed.some((i: any) => i.id === 'width'));
  st().applyPreset('trance');
  assert.ok(problemsOf(st()).open.some((i: any) => i.id === 'width'), 'nobody asked for it to stay fixed');
  st().applyPreset('lofi');
  st().unfixIssue('width');
  assert.equal(st().macros.width, 1);
  st().fixIssue('width');
  assert.equal(st().macros.width, styleOfId('lofi').width);
  // Asked for all of them while the style had seen to one: that one stays, too.
  await open();
  st().applyPreset('lofi');
  st().applyDiagFixes();
  st().applyPreset('trance');
  assert.equal(st().macros.width, 0.92);
});

test('matched to a song, a fix still holds the width', async () => {
  await fixedIn('electronic');
  b.useStore.setState({ matchRef: { name: 'ref.wav', lufs: -9, sideRatioDb: -5, bands: new Array(30).fill(1), deltaGains: new Array(30).fill(0), suggestedWidth: 1.4 } });
  await st().applyMatch();
  assert.equal(st().macros.width, 0.92);
  st().clearMatch();
});

test('a problem that is gone is fixed, whoever fixed it and by how much', async () => {
  const quiet = { ...CLEAN_CHECKS, headSilenceSec: 1.4, tailSilenceSec: 3 };
  const fixed = (id: string) => problemsOf(st()).fixed.some((i: any) => i.id === id);
  await open({ diagnostics: CLEAN_DIAG, balanceOffsetDb: -1.4, checks: quiet });
  const total = st().source.durationSec;
  assert.deepEqual([fixed('trim'), fixed('balance')], [false, false]);
  // By hand: half a second of silence is no problem, a second is.
  st().setTrim('end', total - 2.4);
  st().setTrim('start', 0.4);
  assert.equal(fixed('trim'), false, 'a second is left before the music');
  st().setTrim('start', 1);
  assert.equal(fixed('trim'), true);
  st().setTrim('end', total);
  assert.equal(fixed('trim'), false, 'three seconds are left after it');
  st().setBalance(1.2);
  assert.equal(fixed('balance'), true, 'nobody hears 0.2 dB');
  st().setBalance(1);
  assert.equal(fixed('balance'), false);
});

test('a fixed problem does not come back because the steadied song measures a little differently', async () => {
  const quiet = { ...CLEAN_CHECKS, headSilenceSec: 1.4, tailSilenceSec: 3 };
  await open({ diagnostics: CLEAN_DIAG, balanceOffsetDb: -1.44, checks: quiet });
  st().applyDiagFixes();
  assert.deepEqual(problemsOf(st()).open, []);
  // (A take swap, the other way round: the file back again.)
  const total = st().source.durationSec, { revertRepair } = b.engine;
  b.useStore.setState({ driftRepair: { targetBpm: 110, fromBpm: 110, toBpm: 114.4, originalDurationSec: total } });
  b.engine.revertRepair = () => ({
    info: { ...st().source, durationSec: total * 1.012, balanceOffsetDb: -1.52, checks: { ...quiet, headSilenceSec: 1.43, tailSilenceSec: 3.14 } },
    map: (sec: number) => sec * 1.012,
  });
  try { st().revertRepair(); } finally { b.engine.revertRepair = revertRepair; }
  assert.equal(st().source.durationSec, total * 1.012);
  assert.deepEqual(problemsOf(st()).open.map((i: any) => i.id), []);
  assert.deepEqual(problemsOf(st()).fixed.map((i: any) => i.id).sort(), ['balance', 'trim']);
});

test('a fix that nothing in the song asks for any more has a row to take it out', async () => {
  // In a project whose song was made again since: the bass and the sides are fine as they come now.
  await open({ diagnostics: CLEAN_DIAG, balanceOffsetDb: 0, checks: CLEAN_CHECKS });
  assert.deepEqual([strayBass(st()), straySide(st()), inPlay('problems', st())], [false, 'none', false]);
  st().setBassMono(true);
  st().setSourceFix('left');
  assert.deepEqual([strayBass(st()), straySide(st()), inPlay('problems', st())], [true, 'left', true]);
  st().setBassMono(false);
  st().setSourceFix('none');
  assert.equal(inPlay('problems', st()), false);

  // Asked for, it has the problem's own row, whichever way it stands.
  await open({ diagnostics: { ...CLEAN_DIAG, sideBassRelDb: -6 }, balanceOffsetDb: 0, checks: CLEAN_CHECKS });
  st().fixIssue('bassmono');
  assert.equal(st().bassMono, true);
  assert.equal(strayBass(st()), false);
  await open({ diagnostics: { ...CLEAN_DIAG, deadChannel: 'right' }, balanceOffsetDb: 0, checks: CLEAN_CHECKS });
  st().setSourceFix('flip');
  assert.equal(straySide(st()), 'none', 'the wrong one, and the button of the problem puts the right one in');
  st().fixIssue('channels');
  assert.equal(st().sourceFix, 'left');
});
