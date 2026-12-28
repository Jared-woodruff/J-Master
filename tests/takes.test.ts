// Compare versions without the app around it: what the checks make of a take, the note
// it goes back with, the letters, the hook, and the player that keeps all
// of them in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutShort, judgeTake, keptAs, STAMP, type TakeFacts } from '../src/lib/take-verdict';
import {
  ENDING_SEC, HOOK_SEC, hookStart, stageOf, startIn, SWITCH_SEC, TakesPlayer, type TakePlace,
} from '../src/audio/takes-player';
import { deriveDiagnosis, partsCheck, tempoCheck } from '../src/state/diagnosis';
import { CLEAN_CHECKS, CLEAN_DIAG } from './lib/store-harness';
import { FakeBuffer, FakeContext } from './lib/fake-audio';

const near = (a: number, b: number, eps: number, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);

// ── the verdict ─────────────────────────────────────────────────────────
const LUFS = -13;

/** A take as the checks see it: a clean 3-minute song, with whatever is wrong put in. */
function take(o: {
  diag?: object; source?: object; durationSec?: number; lane?: (sec: number) => number; drift?: object | null; balance?: number;
} = {}): TakeFacts {
  const durationSec = o.durationSec ?? 180;
  const diagnostics: any = { ...CLEAN_DIAG, ...o.diag };
  const source: any = { ...CLEAN_CHECKS, ...o.source };
  const values = Array.from({ length: Math.floor(durationSec / 0.5) + 1 }, (_, i) => (o.lane ?? (() => LUFS))(i * 0.5));
  const drift: any = o.drift
    ? { refBpm: 120, endBpm: 125, minBpm: 119, maxBpm: 126, maxSlipSec: 1, maxSlipAtSec: 90, regions: [{ startSec: 60, endSec: 120, bpm: 125 }], ...o.drift }
    : null;
  const tempo: any = { bpm: 120, firstBeatSec: 0, confidence: 1, curve: null, sections: [], beats: [], downbeat: 0, drift, measures: null };
  const sheet = deriveDiagnosis(diagnostics, o.balance ?? 0, source, durationSec);
  return {
    lufs: LUFS, durationSec, diagnostics, source, lane: { stepSec: 0.5, values }, drift,
    checks: [...sheet.checks, tempoCheck(tempo, null), partsCheck(tempo, [])], issues: sheet.issues,
  };
}

test('a take much shorter than the longest was cut off; one with a shorter ending was not', () => {
  assert.deepEqual([17, 48, 49, 65, 81].map((sec) => cutShort(sec, 81)), [true, true, false, false, false]);
  assert.equal(cutShort(20, 20), false, 'alone, it is the longest');
});

test('a clean take passes every check, by its real count', () => {
  const t = take(), r = judgeTake(t);
  assert.equal(r.verdict, 'master');
  assert.equal(r.worst, null);
  assert.equal(r.failed, 0);
  assert.equal(r.ran, t.checks.length);
  assert.ok(r.ran >= 11);
  assert.deepEqual([r.fixes, r.note, r.found], [[], [], []]);
});

test('what the console can put right needs fixes: each by name, and nothing to send back', () => {
  const r = judgeTake(take({ diag: { sideBassRelDb: -6 } }));
  assert.equal(r.verdict, 'fix');
  assert.deepEqual(r.worst, { check: 'bass', says: 'The bass is spread too wide' });
  assert.deepEqual(r.fixes, [{ what: 'The bass is spread too wide', how: 'Centre the bass' }]);
  assert.deepEqual(r.note, []);
  assert.deepEqual(r.found, ['Bass: Spread to the sides']);
});

test('a take that stops in full flow goes back, with the ending it should have had', () => {
  const r = judgeTake(take({ source: { abruptEnd: true, endLevelDb: -15 } }));
  assert.equal(r.verdict, 'back');
  assert.deepEqual(r.worst, { check: 'edges', says: 'Stops dead' });
  assert.deepEqual(r.note, ['[Outro: the last chord rings out]']);
  // The console's own offer for it stays on show.
  assert.ok(r.fixes.some((f) => f.how.startsWith('Fade out')));
  // Without the loudness along the song, the cut's own level says it.
  assert.equal(judgeTake({ ...take({ source: { abruptEnd: true, endLevelDb: -15 } }), lane: null }).verdict, 'back');
});

test('a take that starts mid-note goes back; one cut at both ends says so', () => {
  const r = judgeTake(take({ source: { abruptStart: true, startLevelDb: -14 } }));
  assert.deepEqual([r.verdict, r.worst?.says], ['back', 'Starts in the middle of a note']);
  assert.match(r.note[0], /^\[Intro: /);
  const both = judgeTake(take({ source: { abruptStart: true, startLevelDb: -14, abruptEnd: true, endLevelDb: -14 } }));
  assert.equal(both.worst?.says, 'Cut off at both ends');
  assert.equal(both.note.length, 2);
});

test('clipped all the way through goes back; a few flat tops do not', () => {
  const all = judgeTake(take({ source: { clippedRuns: 900 } }));
  assert.deepEqual([all.verdict, all.worst?.says], ['back', 'Clipped all the way through']);
  assert.match(all.note[0], /nothing clipped/);
  const few = judgeTake(take({ source: { clippedRuns: 12 } }));
  assert.deepEqual([few.verdict, few.worst], ['master', { check: 'peaks', says: 'Clipped in 12 places' }]);
  assert.deepEqual([few.failed, few.fixes, few.note], [1, [], []]);
});

test('a drift the repair can take is a fix; one that no steady tempo suits goes back', () => {
  const mild = judgeTake(take({ drift: {} }));
  assert.equal(mild.verdict, 'fix');
  assert.deepEqual(mild.fixes[0], { what: 'The tempo drifts', how: 'Steady the tempo' });
  assert.deepEqual(mild.worst, { check: 'tempo', says: 'The tempo drifts' });
  const wild = judgeTake(take({ drift: { refBpm: 138, minBpm: 90, maxBpm: 160 } }));
  assert.deepEqual([wild.verdict, wild.worst?.says], ['back', 'The tempo drifts too far']);
  assert.equal(wild.note[0], '[Steady tempo from start to end, 138 BPM]');
  assert.ok(!wild.fixes.some((f) => f.how === 'Steady the tempo'));
});

test('normal songs are not sent back', () => {
  const fadeOut = (sec: number) => (sec > 165 ? LUFS - (sec - 165) * 2 : LUFS);
  const quietIntro = (sec: number) => (sec < 8 ? LUFS - 14 : LUFS);
  const songs: [string, TakeFacts][] = [
    ['a fade-out', take({ lane: fadeOut })],
    ['a fade-out cut before it is all the way down', take({ lane: fadeOut, source: { abruptEnd: true, endLevelDb: -34 } })],
    ['a long tail cut off', take({ lane: (s) => (s > 176 ? -27 : LUFS), source: { abruptEnd: true, endLevelDb: -30 } })],
    ['a pad that is there from the first sample', take({ lane: quietIntro, source: { abruptStart: true, startLevelDb: -30 } })],
    ['a generator’s MP3', take({ source: { cutoffHz: 16000, cutoffDropDb: 40 } })],
    ['a loud master with some clipping', take({ source: { clippedRuns: 90 } })],
    ['a live drummer', take({ drift: { minBpm: 112, maxBpm: 131 } })],
    ['a wide mix', take({ diag: { corrWorst: -0.1, corrMean: 0.55 } })],
    ['one side dead', take({ diag: { deadChannel: 'right' } })],
    ['five seconds of dead air', take({ source: { tailSilenceSec: 5 } })],
  ];
  for (const [what, t] of songs) {
    const r = judgeTake(t);
    assert.notEqual(r.verdict, 'back', what);
    assert.deepEqual(r.note, [], what);
  }
});

test('the row names what tells takes apart before what they share', () => {
  // A top end that stops at 16 kHz is the codec's: every take of the song has it.
  const r = judgeTake(take({ source: { cutoffHz: 16000, cutoffDropDb: 40 }, diag: { harshRelDb: -8.2 } }));
  assert.deepEqual(r.worst, { check: 'highs', says: 'The highs are harsh' });
  assert.equal(r.failed, 2);
  assert.equal(judgeTake(take({ source: { cutoffHz: 16000, cutoffDropDb: 40 } })).worst!.says, 'The top end is missing');
  assert.equal(judgeTake(take({ source: { cutoffHz: 16000, cutoffDropDb: 40, tailSilenceSec: 5 } })).worst!.check, 'silence');
});

test('every finding is short enough for a row, one there is no fix for included', () => {
  const cases = [
    take({ diag: { deadChannel: 'left' } }), take({ diag: { corrMean: -0.9 } }), take({ diag: { corrWorst: -0.1 } }),
    take({ balance: -1.4 }), take({ source: { headSilenceSec: 3, tailSilenceSec: 9 } }), take({ source: { tailSilenceSec: 5 } }),
    take({ source: { abruptEnd: true, endLevelDb: -30 }, lane: (s) => (s > 176 ? -27 : LUFS) }), take({ drift: {} }),
  ];
  for (const t of cases) {
    const { worst } = judgeTake(t);
    assert.ok(worst && worst.says.length > 0 && worst.says.length <= 32, worst?.says);
    assert.ok(!/undefined|NaN/.test(worst!.says), worst!.says);
  }
  // With a fix it says what the fix is for; without one, what was looked at and what was found.
  const odd = take();
  const checks = [...odd.checks, { id: 'shimmer', label: 'Metallic shimmer', spec: 'A whistle at 7 kHz', detail: '', pass: false } as const];
  const r = judgeTake({
    ...odd, checks,
    issues: [{
      id: 'shimmer', label: 'The highs shimmer', why: '', spec: '', fixLabel: 'Remove the shimmer', action: { type: 'smooth', value: 0.6 }, recommended: true,
    }],
  });
  assert.deepEqual([r.verdict, r.worst?.says, r.fixes[0].how], ['fix', 'The highs shimmer', 'Remove the shimmer']);
  const bare = judgeTake({ ...odd, checks });
  assert.deepEqual([bare.verdict, bare.worst?.says, bare.fixes], ['master', 'Metallic shimmer: A whistle at 7 kHz', []]);
});

test('directions are plain brackets, one a line, with nobody’s product in them', () => {
  const r = judgeTake(take({
    source: { abruptStart: true, startLevelDb: -14, abruptEnd: true, endLevelDb: -14, clippedRuns: 900 },
    drift: { minBpm: 80, maxBpm: 160 },
  }));
  assert.equal(r.note.length, 4);
  for (const line of r.note) {
    assert.match(line, /^\[[A-Z][^[\]]+\]$/);
    assert.doesNotMatch(line, /suno|udio|—/i);
  }
});

test('a take that is kept keeps its fixes', () => {
  assert.deepEqual(Object.values(STAMP), ['Good to go', 'Needs fixes', 'Make it again', 'Ruled out']);
  assert.equal(keptAs(judgeTake(take())), 'master');
  assert.equal(keptAs(judgeTake(take({ diag: { harshRelDb: -5 } }))), 'fix');
  assert.equal(keptAs(null), 'master');
});

// ── the places ──────────────────────────────────────────────────────────
/** The loudness lane of a song this loud (dB) at each moment: 3 s means, centred, every half second. */
const laneOf = (f: (sec: number) => number, durationSec: number) => ({
  stepSec: 0.5,
  values: Float32Array.from({ length: Math.floor(durationSec / 0.5) + 1 }, (_, i) => {
    let e = 0, n = 0;
    for (let s = i * 0.5 - 1.45; s < i * 0.5 + 1.5; s += 0.1) if (s >= 0 && s < durationSec) { e += Math.pow(10, f(s) / 10); n++; }
    return 10 * Math.log10(e / Math.max(1, n) + 1e-12);
  }),
});

test('the hook is the loudest PEAK, else the loudest stretch, and it always fits', () => {
  const parts: any[] = [
    { startSec: 0, endSec: 40, label: 'INTRO' }, { startSec: 40, endSec: 60, label: 'PEAK' },
    { startSec: 60, endSec: 90, label: 'VERSE' }, { startSec: 90, endSec: 120, label: 'PEAK' },
  ];
  const lane = laneOf((s) => (s >= 90 && s < 120 ? -9 : s >= 40 && s < 60 ? -11 : -18), 180);
  assert.equal(hookStart(180, parts, lane), 90);
  // Loudness of the first PEAK, if that is the one.
  assert.equal(hookStart(180, parts, laneOf((s) => (s >= 40 && s < 60 ? -8 : -12), 180)), 40);
  const loudest = hookStart(180, [], laneOf((s) => (s >= 100 && s < 120 ? -9 : -20), 180));
  assert.ok(loudest >= 99.5 && loudest + HOOK_SEC <= 120.5, String(loudest));
  // A peak right at the end starts early enough to be heard whole.
  assert.equal(hookStart(100, [{ startSec: 92, endSec: 100, label: 'PEAK' } as any], laneOf(() => -12, 100)), 100 - HOOK_SEC);
  // Shorter than a hook, silent, or never measured: still a place to start.
  for (const at of [hookStart(6, [], laneOf(() => -12, 6)), hookStart(6, [], null), hookStart(60, [], laneOf(() => -120, 60))]) {
    assert.ok(at >= 0 && at <= 60 - HOOK_SEC, String(at));
  }
  assert.equal(hookStart(6, [], null), 0);
});

test('a place is each take’s own: the start, its hook, its last seconds', () => {
  const takes = [{ id: 1, durationSec: 180, hookSec: 60 }, { id: 2, durationSec: 8, hookSec: 0 }];
  assert.deepEqual([...stageOf('time', takes).starts.values()], [0, 0]);
  assert.equal(stageOf('time', takes).lengthSec, 180);
  assert.deepEqual([...stageOf('hook', takes).starts.values()], [60, 0]);
  assert.deepEqual([...stageOf('end', takes).starts.values()], [180 - ENDING_SEC, 8 - ENDING_SEC]);
  assert.equal(startIn('end', takes[0]), 168);
});

// ── the player ──────────────────────────────────────────────────────────
interface T { id: number; durationSec: number; hookSec: number; level: number }
const A: T = { id: 1, durationSec: 60, hookSec: 20, level: 1 };
const B: T = { id: 2, durationSec: 50, hookSec: 30.12345, level: 0.5 };
const C: T = { id: 3, durationSec: 8, hookSec: 0, level: 0.8 };

function rig(takes: T[], place: TakePlace = 'time') {
  const ctx = new FakeContext();
  const player = new TakesPlayer(async () => ctx as any);
  const load = (t: T) => player.load(t.id, new FakeBuffer({ durationSec: t.durationSec, name: String(t.id) }) as any, t.level);
  takes.forEach(load);
  player.setStage(stageOf(place, takes));
  player.select(takes[0].id);
  /** What is heard `sec` after the clock's present time: [take, where in it, how loud]. */
  const at = (sec: number) => ctx.heard(ctx.currentTime + sec).map((x) => [x.buffer.name, +x.pos.toFixed(4), +x.gain.toFixed(4)]);
  return { ctx, player, load, at, stage: (p: TakePlace, ts = takes) => stageOf(p, ts) };
}

test('all takes start on one sample, and only the chosen one is let through', async () => {
  const { ctx, player, at } = rig([A, B]);
  await player.play();
  assert.equal(new Set(ctx.sources.map((s) => s.when)).size, 1);
  assert.equal(ctx.sounding(110).length, 2);
  assert.deepEqual(at(1.05), [['1', 1, 1]]);
  ctx.currentTime += 5.05;
  near(player.position(), 5, 1e-6, 'position');
  player.pause();
  assert.equal(player.playing, false);
  assert.deepEqual(at(0.05), []);
  near(player.position(), 5, 1e-6, 'paused at');
  // And on from there.
  await player.play();
  near(ctx.heard(ctx.currentTime + 1.05)[0].pos, 6, 1e-4);
  player.pause();
});

test('a switch crosses over at the same spot, in equal gain, and never jumps', async () => {
  const { ctx, player } = rig([A, B]);
  await player.play();
  ctx.currentTime += 4;
  player.select(2);
  const shares = (t: number) => ctx.heard(t).map((x) => x.gain / (x.buffer.name === '1' ? A.level : B.level));
  let last = 1, both = 0;
  for (let t = ctx.currentTime; t < ctx.currentTime + 0.05; t += 0.0005) {
    const now = ctx.heard(t), sum = shares(t).reduce((a, b) => a + b, 0);
    near(sum, 1, 1e-6, `shares at ${t}`);
    if (now.length === 2) { both++; near(now[0].pos, now[1].pos, 1e-9, 'in step'); }
    const a = now.find((x) => x.buffer.name === '1')?.gain ?? 0;
    assert.ok(Math.abs(a - last) <= 0.0005 / SWITCH_SEC + 1e-6, `step of ${a - last}`);
    last = a;
  }
  assert.ok(both > 10 && last === 0);
  // Changed your mind half-way: back from where it had got to.
  player.select(1);
  ctx.currentTime += 0.016;
  player.select(2);
  let was = ctx.heard(ctx.currentTime).find((x) => x.buffer.name === '1')?.gain ?? 0;
  for (let t = ctx.currentTime; t < ctx.currentTime + 0.05; t += 0.0005) {
    const a = ctx.heard(t).find((x) => x.buffer.name === '1')?.gain ?? 0;
    assert.ok(Math.abs(a - was) <= 0.0005 / SWITCH_SEC + 1e-6, `step of ${a - was} at ${t - ctx.currentTime}`);
    was = a;
  }
  assert.equal(was, 0);
  player.pause();
});

test('in a place, each take is at its own; switching keeps the distance from its start', async () => {
  const { ctx, player, at } = rig([A, B], 'hook');
  await player.play();
  assert.deepEqual(at(3.05), [['1', 23, 1]]);
  ctx.currentTime += 5.05;
  player.select(2);
  const [b] = ctx.heard(ctx.currentTime + 1);
  assert.equal(b.buffer.name, '2');
  near(b.pos, B.hookSec + 6, 1e-4);
  // Over to the endings, from their beginning.
  player.setStage(stageOf('end', [A, B]), 0);
  near(ctx.heard(ctx.currentTime + 1.05)[0].pos, B.durationSec - ENDING_SEC + 1, 1e-4);
  player.pause();
});

test('a hook comes round again after a breath, faded at both edges', async () => {
  const { ctx, player } = rig([A, B], 'hook');
  await player.play();
  const start = ctx.sources[0].when!;
  ctx.currentTime = start + HOOK_SEC - 1;
  player.pump();
  const again = ctx.sources[ctx.sources.length - 1].when!;
  near(again, start + HOOK_SEC + 0.4, 1e-3, 'again');
  player.pump();
  assert.equal(ctx.sources.length, 4, 'set up once');
  // Out at the end, in at the start, and in full in between.
  assert.equal(ctx.heard(start).length, 0);
  near(ctx.heard(start + SWITCH_SEC)[0].gain, 1, 1e-6);
  near(ctx.heard(start + HOOK_SEC - SWITCH_SEC / 2)[0].gain, 0.5, 1e-3);
  assert.equal(ctx.heard(again - 0.1).length, 0);
  near(player.position(), HOOK_SEC - 1, 1e-3);
  ctx.currentTime = again + 2;
  near(player.position(), 2, 1e-3, 'round again');
  near(ctx.heard(ctx.currentTime)[0].pos, A.hookSec + 2, 1e-3);
  player.pause();
});

test('an ending plays to the last sample, and a take shorter than it comes in later', async () => {
  const { ctx, player } = rig([A, C], 'end');
  await player.play();
  const [a, c] = ctx.sources;
  near(a.offset, A.durationSec - ENDING_SEC, 1e-4);
  near(c.when! - a.when!, ENDING_SEC - C.durationSec, 1e-4);
  assert.equal(c.offset, 0);
  near(a.until, c.until, 1e-3, 'they end together');
  // No fade of ours at the end: a hard stop is heard as one.
  near(ctx.heard(a.until - 0.001)[0].gain, 1, 1e-6);
  player.pause();
});

test('a take that arrives while the others play joins them in step', async () => {
  const { ctx, player, load } = rig([A, B]);
  await player.play();
  ctx.currentTime += 7.3331;
  load({ ...C, durationSec: 40 });
  player.setStage(stageOf('time', [A, B, { ...C, durationSec: 40 }]));
  assert.equal(ctx.sources.length, 3, 'the others play on');
  const [a, b, c] = ctx.sounding(ctx.currentTime + 1);
  near(a.pos, b.pos, 1e-9);
  near(a.pos, c.pos, 1e-9);
  player.select(3);
  assert.equal(ctx.heard(ctx.currentTime + 1)[0].buffer.name, '3');
  player.pause();
});

test('every start is on a whole sample, wherever you go', async () => {
  const { ctx, player } = rig([A, B], 'hook');
  await player.play();
  for (const to of [1.23456789, 7.7777777, 0.1]) { ctx.currentTime += 0.3333333; player.go(to); }
  player.setStage(stageOf('time', [A, B]), 12.3456789);
  assert.ok(ctx.sources.length >= 10);
  for (const s of ctx.sources) {
    for (const x of [s.when! * 48000, s.offset * 48000]) near(x, Math.round(x), 1e-5, 'samples');
  }
  player.pause();
});

test('going somewhere else lets the old spot go without a click', async () => {
  const { ctx, player } = rig([A, B]);
  await player.play();
  ctx.currentTime += 3;
  player.go(40);
  let last = 1;
  for (let t = ctx.currentTime; t < ctx.currentTime + 0.12; t += 0.0005) {
    const g = ctx.heard(t).reduce((a, x) => a + x.gain, 0);
    assert.ok(Math.abs(g - last) <= 0.0005 / SWITCH_SEC + 1e-6, `step of ${g - last}`);
    last = g;
  }
  near(ctx.heard(ctx.currentTime + 1.05)[0].pos, 41, 1e-3);
  // Again at once, as a drag along the wave would.
  ctx.currentTime += 0.055;
  player.go(41);
  ctx.currentTime += 0.004;
  player.go(42);
  assert.equal(ctx.heard(ctx.currentTime + 0.5).length, 1);
  near(ctx.heard(ctx.currentTime + 1.05)[0].pos, 43, 1e-3);
  player.pause();
});

test('stopped before the audio woke, nothing starts', async () => {
  const ctx = new FakeContext();
  let wake = (_: any) => undefined as void;
  const player = new TakesPlayer(() => new Promise((r) => { wake = r; }));
  player.load(1, new FakeBuffer({ durationSec: 60 }) as any, 1);
  player.setStage(stageOf('time', [A]));
  player.select(1);
  const first = player.play();
  assert.equal(player.playing, true);
  player.pause();
  wake(ctx);
  await first;
  assert.deepEqual([player.playing, ctx.sources.length], [false, 0]);
  // An output that can't be had says so, and leaves it stopped.
  const deaf = new TakesPlayer(async () => { throw new Error('no device'); });
  deaf.load(1, new FakeBuffer({ durationSec: 60 }) as any, 1);
  await assert.rejects(deaf.play(), /no device/);
  assert.equal(deaf.playing, false);
});

test('the song ends with the longest take, and starts over', async () => {
  const { ctx, player } = rig([A, B]);
  let ended = 0;
  player.onEnded = () => { ended++; };
  await player.play();
  ctx.currentTime += 55;
  player.pump();
  assert.deepEqual([ended, player.playing], [0, true], 'B is over, A is not');
  ctx.currentTime += 6;
  player.pump();
  assert.deepEqual([ended, player.playing, player.position()], [1, false, 0]);
});

test('taken out, a take is gone; the rest play on', async () => {
  const { ctx, player } = rig([A, B]);
  await player.play();
  ctx.currentTime += 2;
  player.select(2);
  player.drop(1);
  player.setStage(stageOf('time', [B]));
  assert.deepEqual(ctx.sounding(ctx.currentTime + 1).map((x) => x.buffer.name), ['2']);
  near(player.position(), 1.95, 1e-3);
  player.drop(2);
  assert.equal(player.playing, false);
  assert.deepEqual(ctx.heard(ctx.currentTime + 0.1), []);
});

test('a new common loudness is a ramp, not a step, and what is out stays out', async () => {
  const { ctx, player } = rig([A, B]);
  await player.play();
  ctx.currentTime += 2;
  player.setLevels(new Map([[1, 0.4], [2, 1]]));
  const mid = ctx.heard(ctx.currentTime + 0.01 + 0.03);
  assert.equal(mid.length, 1);
  near(mid[0].gain, 0.7, 1e-6);
  near(ctx.heard(ctx.currentTime + 0.2)[0].gain, 0.4, 1e-6);
  player.pause();
});
