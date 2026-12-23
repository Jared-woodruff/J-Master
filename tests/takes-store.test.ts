// TAKES with the real store under it: who gets which letter, what is let in,
// one loudness for all, the stamps, and what happens to a take you choose.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, CLEAN_CHECKS, CLEAN_DIAG, sleep, type Booted } from './lib/store-harness';
import { FakeBuffer, FakeContext } from './lib/fake-audio';

/** What each file "is", by its first byte. */
interface Song { durationSec: number; lufs: number; checks?: object; diag?: object; sections?: object[]; bad?: boolean; mute?: boolean }
const SONGS: Record<number, Song> = {
  1: { durationSec: 180, lufs: -12 },
  2: { durationSec: 170, lufs: -9, checks: { abruptEnd: true, endLevelDb: -11 } },
  3: { durationSec: 190, lufs: -15, diag: { sideBassRelDb: -6 } },
  4: { durationSec: 185, lufs: -11 },
  5: { durationSec: 16 * 60, lufs: -12 },
  6: { durationSec: 30, lufs: -12, bad: true },
  7: { durationSec: 100, lufs: -12, mute: true },
  8: { durationSec: 120, lufs: -70 },
};

let b: Booted, T: any, player: any, mod: any;
const ctx = new FakeContext();
const main = () => b.useStore.getState();
const takes = () => T.getState().takes as any[];
const named = (name: string) => takes().find((t) => t.name === name);
const lastToast = () => b.toasts().slice(-1)[0] ?? '';

/** A file on disk: its first byte says which song. */
function onDisk(name: string, song: number): { name: string; path: string } {
  const path = `C:\\music\\${name}`;
  b.files.set(path, new Uint8Array([song]).buffer);
  return { name, path };
}
async function settled(): Promise<void> {
  for (let i = 0; i < 400 && takes().some((t) => t.status !== 'ready'); i++) await sleep(2);
}
async function fresh(...files: { name: string; path: string }[]): Promise<void> {
  T.getState().clear();
  main().openTakes(true);
  if (files.length > 0) T.getState().add(files);
  await settled();
}

test('boot', async () => {
  b = await boot();
  (globalThis as any).AudioBuffer = FakeBuffer;
  b.engine.output = async () => ctx;
  // Ten samples a second: songs of their real length that weigh nothing.
  Object.defineProperty(b.engine, 'sampleRate', { value: 10 });
  b.engine.decodeOnly = async (bytes: ArrayBuffer) => {
    await sleep(1);
    const id = new Uint8Array(bytes)[0], s = SONGS[id];
    if (s.bad) throw new Error('not audio');
    const l = new Float32Array(s.durationSec * 10);
    l[0] = id;
    return { l, r: new Float32Array(l.length), durationSec: s.durationSec, clippedRuns: 0 };
  };
  b.engine.analyzeBuffers = async (l: Float32Array) => {
    await sleep(1);
    const s = SONGS[l[0]];
    return {
      lufs: s.lufs, truePeakDb: -1, balanceOffsetDb: 0,
      diagnostics: { ...CLEAN_DIAG, ...s.diag }, checks: { ...CLEAN_CHECKS, ...s.checks },
      wave: { mins: new Float32Array(8).fill(-0.5), maxs: new Float32Array(8).fill(0.5) },
      loudness: { stepSec: 0.5, values: new Float32Array(s.durationSec * 2 + 1).fill(s.lufs) },
    };
  };
  b.engine.songOf = async (l: Float32Array) => {
    await sleep(1);
    if (SONGS[l[0]].mute) throw new Error('no pulse');
    return { bpm: 120, firstBarSec: 0, confidence: 1, sections: SONGS[l[0]].sections ?? [], drift: null, measures: null };
  };
  mod = await import('../src/state/takes');
  T = mod.useTakes;
  player = mod.takesPlayer;
});
after(() => T?.getState().clear());

test('letters are dealt at random, evenly, and a take that was judged keeps its own', () => {
  const { dealLetters } = mod;
  const count = new Map<string, number>();
  for (let i = 0; i < 3000; i++) {
    const m = dealLetters([1, 2, 3].map((id) => ({ id, letter: null, settled: false })));
    assert.deepEqual([...m.values()].sort(), ['A', 'B', 'C']);
    count.set(m.get(1), (count.get(m.get(1)) ?? 0) + 1);
  }
  for (const n of count.values()) assert.ok(n > 850 && n < 1150, `first file under one letter ${n} times`);
  // B and D have been heard: what is new shares A, C and E, wherever it lands.
  const places = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const m = dealLetters([
      { id: 1, letter: 'B', settled: true }, { id: 2, letter: 'D', settled: true },
      { id: 3, letter: 'A', settled: false }, { id: 4, letter: null, settled: false }, { id: 5, letter: null, settled: false },
    ]);
    assert.deepEqual([m.get(1), m.get(2)], ['B', 'D']);
    assert.equal(new Set(m.values()).size, 5);
    places.add(m.get(4));
  }
  assert.deepEqual([...places].sort(), ['A', 'C', 'E']);
});

test('everything comes down to the quietest, and never up', async () => {
  const { commonLufs, levelFor } = mod;
  assert.equal(commonLufs([{ lufs: -12 }, { lufs: null }, { lufs: -15 }, { lufs: -9 }]), -15);
  // A file with next to nothing in it doesn't take the others down with it.
  assert.equal(commonLufs([{ lufs: -12 }, { lufs: -70 }, { lufs: -Infinity }]), -12);
  assert.equal(commonLufs([{ lufs: -Infinity }]), null);
  for (const l of [-30, -15, -9, -Infinity]) assert.ok(levelFor(l, -15) <= 1);
  assert.ok(Math.abs(20 * Math.log10(levelFor(-9, -15)) + 6) < 1e-9);

  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  await T.getState().play();
  const at = (name: string) => {
    T.getState().select(named(name).id);
    ctx.currentTime += 0.2;
    const [x, ...more] = ctx.heard(ctx.currentTime);
    assert.equal(more.length, 0);
    return 20 * Math.log10(x.gain) + named(name).lufs;
  };
  for (const n of ['one.wav', 'two.wav', 'three.wav']) assert.ok(Math.abs(at(n) + 15) < 1e-6, `${n} at ${at(n)}`);
  T.getState().pause();
});

test('the checks stamp each take, with what they found', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  const { verdictOf } = mod;
  assert.deepEqual(['one.wav', 'two.wav', 'three.wav'].map((n) => verdictOf(named(n))), ['master', 'back', 'fix']);
  assert.equal(named('one.wav').report.worst, null);
  assert.equal(named('one.wav').report.ran >= 11, true);
  assert.deepEqual(named('two.wav').report.note, ['[Outro: the last chord rings out]']);
  assert.deepEqual(named('three.wav').report.fixes.map((f: any) => f.how), ['MONO BELOW 140 HZ']);
  assert.deepEqual(takes().map((t) => t.letter), ['A', 'B', 'C']);
  assert.ok(takes().every((t) => t.mine === null && t.hookSec >= 0));
  // A song no pulse was found in is judged by the checks that don't need one.
  await fresh(onDisk('hum.wav', 7));
  assert.equal(verdictOf(named('hum.wav')), 'master');
  assert.ok(named('hum.wav').report.ran < 11);
});

test('six at a time; what is over, unreadable or too long stays out, and says so', async () => {
  await fresh(...[1, 2, 3, 4, 1, 2, 3, 4].map((s, i) => onDisk(`t${i}.wav`, s)));
  assert.equal(takes().length, 6);
  assert.deepEqual(takes().map((t) => t.letter).join(''), 'ABCDEF');
  assert.match(b.toasts().join('\n'), /\[warn\] SIX TAKES AT A TIME · 2 LEFT OUT/);
  await fresh(onDisk('one.wav', 1), onDisk('epic.wav', 5));
  assert.deepEqual(takes().map((t) => t.name), ['one.wav']);
  assert.match(lastToast(), /EPIC\.WAV IS OVER 15 MINUTES/);
  T.getState().add([onDisk('notes.wav', 6)]);
  await settled();
  assert.equal(takes().length, 1);
  assert.match(lastToast(), /\[fault\] CAN'T READ NOTES\.WAV/);
  T.getState().add([{ name: 'gone.wav', path: 'C:\\music\\gone.wav' }]);
  await settled();
  assert.match(lastToast(), /CAN'T OPEN GONE\.WAV/);
  T.getState().add([onDisk('one.wav', 1)]);
  assert.equal(takes().length, 1);
  assert.match(lastToast(), /THAT TAKE IS HERE ALREADY/);
});

test('a take taken out while it is being read never comes back', async () => {
  await fresh(onDisk('one.wav', 1));
  T.getState().add([onDisk('two.wav', 2)]);
  const id = named('two.wav').id;
  await sleep(2);
  T.getState().remove(id);
  await sleep(20);
  assert.deepEqual(takes().map((t) => t.name), ['one.wav']);
  // The same with all of them.
  T.getState().add([onDisk('three.wav', 3), onDisk('four.wav', 4)]);
  T.getState().clear();
  await sleep(25);
  assert.deepEqual([takes().length, T.getState().selected], [0, null]);
  // And the next ones are read all the same.
  T.getState().add([onDisk('four.wav', 4)]);
  await settled();
  assert.equal(named('four.wav').status, 'ready');
});

test('a late take gets a free letter; those already heard keep theirs', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2));
  await T.getState().play();
  T.getState().select(named('one.wav').id);
  T.getState().select(named('two.wav').id);
  const was = [named('one.wav').letter, named('two.wav').letter];
  T.getState().add([onDisk('three.wav', 3)]);
  await settled();
  assert.deepEqual([named('one.wav').letter, named('two.wav').letter], was);
  assert.equal(named('three.wav').letter, 'C');
  assert.equal(T.getState().playing, true, 'they play on');
  assert.equal(ctx.sounding(ctx.currentTime + 1).length, 3, 'and it has joined them');
  T.getState().pause();
});

test('keep, kill and a click on the stamp: your word goes, and it can be taken back', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  const { verdictOf, isKept } = mod;
  const s = T.getState();
  const [one, two, three] = ['one.wav', 'two.wav', 'three.wav'].map((n) => named(n).id);
  s.select(three);
  s.keep();
  assert.deepEqual([verdictOf(named('three.wav')), isKept(named('three.wav'))], ['fix', true], 'kept, and it still wants its fix');
  s.keep();
  assert.equal(named('three.wav').mine, null);
  s.keep(two);
  assert.deepEqual([verdictOf(named('two.wav')), isKept(named('two.wav'))], ['fix', true]);
  s.kill(two);
  assert.deepEqual([verdictOf(named('two.wav')), isKept(named('two.wav'))], ['killed', false]);
  s.kill(two);
  assert.equal(verdictOf(named('two.wav')), 'back', 'the checks’ own word again');
  const round: any[] = [];
  for (let i = 0; i < 4; i++) { s.restamp(one); round.push([verdictOf(named('one.wav')), named('one.wav').mine !== null]); }
  assert.deepEqual(round, [['fix', true], ['back', true], ['killed', true], ['master', false]]);
  // The note is about the take, not about the stamp.
  assert.equal(named('two.wav').report.note.length, 1);
});

test('a take kept while its checks still run is stamped by them when they are in', async () => {
  await fresh();
  T.getState().add([onDisk('three.wav', 3)]);
  for (let i = 0; i < 200 && takes()[0]?.status !== 'checking'; i++) await sleep(1);
  T.getState().keep(takes()[0].id);
  assert.equal(takes()[0].mine, 'master');
  await settled();
  assert.equal(takes()[0].mine, 'fix');
});

test('hook and ending are each take’s own, and SAME TIME comes back to the moment you heard', async () => {
  SONGS[1].sections = [{ startSec: 0, endSec: 60, label: 'VERSE' }, { startSec: 60, endSec: 90, label: 'PEAK' }];
  await fresh(onDisk('one.wav', 1), onDisk('three.wav', 3));
  delete SONGS[1].sections;
  assert.equal(named('one.wav').hookSec, 60);
  const s = T.getState();
  s.select(named('one.wav').id);
  s.setPlace('hook');
  await s.play();
  ctx.currentTime += 4.05;
  assert.ok(Math.abs(ctx.heard(ctx.currentTime)[0].pos - 64) < 1e-3);
  s.setPlace('time');
  assert.equal(T.getState().place, 'time');
  assert.ok(Math.abs(ctx.heard(ctx.currentTime + 1.05)[0].pos - 65) < 1e-3);
  s.setPlace('end');
  assert.ok(Math.abs(ctx.heard(ctx.currentTime + 1.05)[0].pos - 169) < 1e-3);
  // A click in the ending stays in it, for every take; anywhere else leaves it.
  s.seekTake(named('one.wav').id, 175);
  assert.equal(T.getState().place, 'end');
  s.select(named('three.wav').id);
  assert.ok(Math.abs(ctx.heard(ctx.currentTime + 1.05)[0].pos - (190 - 12 + 7 + 1)) < 1e-3);
  s.seekTake(named('one.wav').id, 30);
  assert.deepEqual([T.getState().place, T.getState().selected], ['time', named('one.wav').id]);
  assert.ok(Math.abs(ctx.heard(ctx.currentTime + 1.05)[0].pos - 31) < 1e-3);
  s.nudge(5);
  assert.ok(Math.abs(player.position() - 35) < 1e-3, String(player.position()));
  s.pause();
});

test('one sound at a time: the console stops for the takes, and they for it', async () => {
  await main().loadFile(new ArrayBuffer(4), 'desk.wav', 'C:\\music\\desk.wav');
  main().openDiag(false);
  main().togglePlay();
  await sleep(1);
  assert.equal(main().playing, true);
  main().openTakes(true);
  assert.equal(main().playing, false);
  T.getState().clear();
  T.getState().add([onDisk('one.wav', 1)]);
  await settled();
  await T.getState().play();
  main().togglePlay();
  await sleep(1);
  assert.deepEqual([main().playing, T.getState().playing], [true, false]);
  await T.getState().play();
  assert.deepEqual([main().playing, T.getState().playing], [false, true]);
  // Closed, they stop where they are, and are all there when it opens again.
  ctx.currentTime += 3.05;
  main().openTakes(false);
  assert.equal(T.getState().playing, false);
  main().openTakes(true);
  assert.deepEqual([takes().length, Math.round(player.position())], [1, 3]);
});

test('the take you choose opens in the console, from where it is on disk', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2));
  T.getState().select(named('two.wav').id);
  await T.getState().master();
  assert.deepEqual([main().source.name, main().trackPath], ['two.wav', 'C:\\music\\two.wav']);
  assert.equal(main().takesOpen, false);
  assert.equal(takes().length, 2, 'the others are still there to go back to');
  // Not under a render.
  b.useStore.setState({ batchRunning: true });
  main().openTakes(true);
  T.getState().select(named('one.wav').id);
  await T.getState().master();
  T.getState().keep();
  T.getState().keptToBatch();
  assert.deepEqual([main().source.name, main().takesOpen, main().batchItems.length], ['two.wav', true, 0]);
  b.useStore.setState({ batchRunning: false });
  T.getState().keep();
});

test('KEPT → BATCH queues what you kept, and nothing else', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  T.getState().keptToBatch();
  assert.equal(main().batchOpen, false, 'the checks’ own MASTER IT is not a take you kept');
  T.getState().keep(named('one.wav').id);
  T.getState().keep(named('three.wav').id);
  T.getState().kill(named('two.wav').id);
  const read: string[] = [], readFile = b.bridge.readFileByPath;
  b.bridge.readFileByPath = (path: string) => { read.push(path); return readFile(path); };
  T.getState().keptToBatch();
  assert.deepEqual([main().takesOpen, main().batchOpen], [false, true]);
  assert.deepEqual(main().batchItems.map((i: any) => i.name).sort(), ['one.wav', 'three.wav']);
  // Picked in the dialog they are paths, and BATCH reads them from there.
  for (let i = 0; i < 200 && main().batchItems.some((x: any) => !x.scanned); i++) await sleep(2);
  b.bridge.readFileByPath = readFile;
  assert.deepEqual(read.sort(), ['C:\\music\\one.wav', 'C:\\music\\three.wav']);
  assert.ok(main().batchItems.every((x: any) => x.scanned && !x.error));
  assert.match(b.toasts().join('\n'), /2 KEPT TAKES QUEUED IN BATCH/);
  main().openBatch(false);
  // Again: they are there, and are not queued twice.
  main().openTakes(true);
  T.getState().keptToBatch();
  assert.equal(main().batchItems.length, 2);
  assert.match(lastToast(), /IN BATCH ALREADY/);
  main().openBatch(false);
});

test('taking out the take you hear moves on to the next one that can be', async () => {
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  await T.getState().play();
  T.getState().select(takes()[2].id);
  T.getState().remove(takes()[2].id);
  assert.equal(T.getState().selected, takes()[1].id);
  T.getState().remove(takes()[0].id);
  assert.equal(T.getState().selected, takes()[0].id);
  assert.equal(T.getState().playing, true);
  T.getState().remove(takes()[0].id);
  assert.deepEqual([T.getState().selected, T.getState().playing, takes().length], [null, false, 0]);
});

test('the keys: a letter or a number is its take, and E is the ending until there is a take E', async () => {
  const press = (key: string, code = `Key${key.toUpperCase()}`) => {
    const act = mod.takeKey({ key, code });
    act?.();
    return act !== null;
  };
  await fresh();
  assert.equal(press(' ', 'Space'), true, 'Space never reaches the console behind it');
  assert.equal(press('k'), false);
  await fresh(onDisk('one.wav', 1), onDisk('two.wav', 2), onDisk('three.wav', 3));
  const now = () => takes().find((t) => t.id === T.getState().selected);
  press('b'); assert.equal(now().letter, 'B');
  press('3', 'Digit3'); assert.equal(now().letter, 'C');
  press('A'); assert.equal(now().letter, 'A');
  press('ArrowDown', 'ArrowDown'); assert.equal(now().letter, 'B');
  press('h'); assert.equal(T.getState().place, 'hook');
  press('e'); assert.equal(T.getState().place, 'end');
  press('s'); assert.equal(T.getState().place, 'time');
  press('n'); assert.equal(T.getState().place, 'end');
  press('s');
  press('ArrowRight', 'ArrowRight');
  const at = player.position();
  press('ArrowRight', 'ArrowRight'); assert.equal(player.position(), at + 5);
  press('Home', 'Home'); assert.equal(player.position(), 0);
  press('k'); assert.equal(mod.isKept(now()), true);
  press('x'); assert.equal(mod.verdictOf(now()), 'killed');
  press('r'); assert.equal(T.getState().revealed, true);
  press(' ', 'Space'); assert.equal(T.getState().playing, true);
  press(' ', 'Space'); assert.equal(T.getState().playing, false);
  // The app's own, and those of nobody.
  for (const [key, code] of [['Escape', 'Escape'], ['?', 'Slash'], ['Tab', 'Tab'], ['f', 'KeyF'], ['6', 'Digit6'], ['g', 'KeyG']]) {
    assert.equal(press(key, code), false, key);
  }
  T.getState().add([onDisk('four.wav', 4), onDisk('five.wav', 1)]);
  await settled();
  press('e');
  assert.deepEqual([now().letter, T.getState().place], ['E', 'time']);
});

test('while the names are hidden no state the sheet draws from says which file is which', async () => {
  await fresh(onDisk('zebra.wav', 1), onDisk('apple.wav', 2), onDisk('mango.wav', 3));
  for (const t of takes()) {
    const { name, ...rest } = t;
    assert.ok(!JSON.stringify({ ...rest, wave: null }).toLowerCase().includes(name.split('.')[0]));
  }
  assert.equal(T.getState().revealed, false);
  T.getState().reveal();
  assert.equal(T.getState().revealed, true);
  T.getState().clear();
  assert.equal(T.getState().revealed, false, 'a new comparison starts blind');
});
