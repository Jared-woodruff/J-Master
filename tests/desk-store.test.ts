// The desk in the store: the song's stems on faders, what is recorded
// over it, and everything that comes with a song and goes with it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, type Booted } from './lib/store-harness';
import { encodeTake } from '../src/audio/wav';
import { zipOf } from './lib/zip';

const FS = 48000;
let b: Booted;
const st = () => b.useStore.getState();
const params = () => b.engine.__params;
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 300; i++) { if (ok()) return; await sleep(5); }
  assert.fail(`${what} never came · ${b.toasts().join(' | ')}`);
};
const settled = () => until(() => !st().deskReading && !st().deskRolling && !st().deskTakes.some((t: any) => t.status === 'sitting' || t.working), 'a desk at rest');
const lane = (name: string) => [...st().deskStems, ...st().deskTakes].find((x: any) => x.name === name)!;

/** A file whose first byte says what it holds: 0 silence, 9 nothing readable, anything else a sound. */
const file = (path: string, kind = 1) => { b.files.set(path, new Uint8Array([kind, 0, 0, 0]).buffer); return { name: path.split('\\').pop()!, path }; };
const PACK = ['0 Lead Vocals', '1 Backing Vocals', '2 Drums', '3 Bass'];
const pack = () => PACK.map((n) => file(`C:\\s\\Night Bus ${n}.wav`));

async function load(name = 'Night Bus.wav') {
  for (const x of [...st().deskStems, ...st().deskTakes]) b.engine.dropLayer(x.id);
  b.next.source = { durationSec: 60 };
  await st().loadFile(new ArrayBuffer(8), name, `C:\\m\\${name}`);
  assert.equal(st().source.name, name);
  st().setTheme(st().theme);
}
async function stemmed() {
  await load();
  await st().addToDesk(pack());
  await settled();
}

/** The microphone's tape: `sec` seconds of voice from `roll` on, stopped when the song is paused. */
let rolled: any[] = [];
function tapes(make: (roll: any) => any) {
  rolled = [];
  let end: (() => void) | null = null;
  b.engine.record = (roll: any, offset: number) => new Promise((resolve) => {
    rolled.push({ ...roll, offset });
    end = () => { end = null; resolve(make(roll)); };
  });
  b.engine.pause = () => { end?.(); };
}
const voice = (sec: number, level = 0.1) => new Float32Array(Math.round(sec * FS)).fill(level);
const oneRun = (sec: number) => (roll: any) => { const l = voice(sec); return { l, r: l, runs: [{ index: 0, pos: roll.roll }], stop: l.length, late: 0 }; };

before(async () => {
  b = await boot();
  b.engine.decodeOnly = async (bytes: ArrayBuffer) => {
    await sleep(1);
    const kind = new Uint8Array(bytes)[0];
    if (kind === 9) throw new Error('EncodingError: cannot decode');
    // A WAV of our own decodes to what it holds.
    if (kind === 82) { const n = (bytes.byteLength - 668) / 4, l = new Float32Array(bytes, 668, n); return { l, r: l.slice(), durationSec: n / FS }; }
    const l = new Float32Array(kind === 5 ? FS * 58 : 4800).fill(kind === 0 ? 0 : 0.1 * kind);
    return { l, r: l.slice(), durationSec: l.length / FS, clippedRuns: 0 };
  };
  b.bridge.saveTake = async (name: string, data: ArrayBuffer) => { const p = `C:\\Music\\J-Master Takes\\${name}`; b.files.set(p, data); return p; };
});

// ── stems ───────────────────────────────────────────────────────────────
test('stems need a song to lie on', async () => {
  await st().addToDesk(pack());
  assert.deepEqual(st().deskStems, []);
  assert.match(b.toasts().at(-1)!, /Open the song first/);
});

test('a pack of stems becomes faders, and with every one at 0 the file itself plays', async () => {
  await stemmed();
  assert.deepEqual(st().deskStems.map((x: any) => [x.name, x.kind]), [['Vocals', 'vocal'], ['Backing vocals', 'vocal'], ['Drums', 'part'], ['Bass', 'part']]);
  assert.equal(st().place, 'parts', 'where they can be seen');
  assert.ok(st().deskWaves.rest && st().deskWaves[lane('Bass').id], 'every lane is drawn');
  assert.equal(params().mix, null);
  for (const x of st().deskStems) assert.ok(b.engine.layer(x.id), `${x.name} is laid`);
  // The same files again are not a second set.
  await st().addToDesk(pack());
  assert.equal(st().deskStems.length, 4);
  assert.match(b.toasts().join(), /4 files were here already\./);
});

test('a fader is one undo step, and a take nobody touched needs none', () => {
  const id = lane('Vocals').id, was = st().undoDepth;
  st().setFader(id, { db: 1 });
  st().setFader(id, { db: 2 });
  assert.equal(st().undoDepth, was + 1, 'one drag, one step');
  assert.ok(Math.abs(params().mix.gains[id] - (Math.pow(10, 0.1) - 1)) < 1e-9);
  b.tick(2000);
  st().setFader(id, { mute: true });
  assert.deepEqual(params().mix, { base: 1, gains: { [id]: -1 } });
  st().undo();
  assert.equal(st().faders[id].db, 2);
  assert.equal(st().faders[id].mute, undefined);
  st().undo();
  assert.deepEqual(st().faders, {});
  assert.equal(params().mix, null);
});

test('Without vocals and Vocals only are mutes, and Everything takes them back', () => {
  b.tick(2000);
  st().setVersion('instrumental');
  assert.deepEqual(Object.keys(params().mix.gains).sort(), [lane('Vocals').id, lane('Backing vocals').id].sort());
  b.tick(2000);
  st().setVersion('acapella');
  assert.equal(params().mix.base, 0);
  assert.deepEqual(params().mix.gains, { [lane('Vocals').id]: 1, [lane('Backing vocals').id]: 1 });
  b.tick(2000);
  st().setVersion('full');
  assert.equal(params().mix, null);
});

test('a lane heard on its own is never what is mastered', () => {
  const id = lane('Drums').id;
  st().toggleSolo(id);
  assert.deepEqual(params().soloMix, { base: 0, gains: { [id]: 1 } });
  assert.equal(params().mix, null);
  st().setBypass(true);
  assert.deepEqual([st().deskSolo, params().soloMix], [[], null], 'Before is heard instead');
  st().setBypass(false);
  st().toggleSolo(id);
  st().go('style');
  assert.equal(params().soloMix, null, 'nothing is left out, out of sight');
  st().go('parts');
});

test('what is no stem of the song is left out, and said so', async () => {
  await load();
  const real = b.engine.fitStems;
  b.engine.fitStems = async (stems: any[]) => {
    const d = await real(stems);
    // (The tenth of full scale each file holds says which it is.)
    const level = stems.map((s: any) => Math.round(s.scale * 32767 * 10));
    d.fit.whole = level.map((v: number) => v === 3);
    d.fit.inSong = level.map((v: number) => v !== 3 && v !== 4);
    return d;
  };
  await st().addToDesk([
    file('C:\\s\\Song Vocals.wav'), file('C:\\s\\Song Drums.wav'), file('C:\\s\\Song Bass.wav'),
    file('C:\\s\\Song Instrumental.wav'), file('C:\\s\\Song FX.wav', 0), file('C:\\s\\Song Mix.wav', 3), file('C:\\s\\Song Strings.wav', 4),
    file('C:\\s\\Song Broken.wav', 9),
  ]);
  await settled();
  assert.deepEqual(st().deskStems.map((x: any) => x.name), ['Vocals', 'Drums', 'Bass']);
  const said = b.toasts().join(' | ');
  for (const what of [/1 silent file was left out\./, /The instrumental was left out/, /The whole song was left out\./,
    /1 file was left out: it isn’t in this song\./, /Can’t read Song Broken\.wav: it isn’t audio J-Master can read\./]) assert.match(said, what);

  // One sound by itself that isn't in the song goes on top of it, as loud as it is.
  st().seekSec(12);
  await st().addToDesk([file('C:\\s\\my guitar.wav', 4)]);
  await settled();
  const t = lane('Guitar');
  assert.deepEqual([t.at, t.recorded, t.path, t.status], [12 * FS, false, 'C:\\s\\my guitar.wav', 'ready']);
  assert.deepEqual(st().faders[t.id], { db: 0, raw: true });
  assert.deepEqual(params().mix, { base: 1, gains: { [t.id]: 1 } });
  b.engine.fitStems = real;
});

test('stems of another render play in the place of the song', async () => {
  await load();
  const real = b.engine.fitStems;
  b.engine.fitStems = async (stems: any[]) => { const d = await real(stems); d.fit.inSong = stems.map(() => false); d.fit.alike = 0.9; return d; };
  st().setMacro('tone', 0.3);
  await st().addToDesk(pack());
  await settled();
  const ids = st().deskStems.map((x: any) => x.id);
  assert.ok(ids.every((id: string) => id.startsWith('alt:')));
  assert.deepEqual(params().mix, { base: 0, gains: Object.fromEntries(ids.map((id: string) => [id, 1])) });
  // A step from before they came doesn't bring the song back under them.
  st().undo();
  assert.equal(params().mix.base, 0);
  st().removeStems();
  assert.deepEqual([st().deskStems, st().faders, params().mix], [[], {}, null]);
  // Songs that have nothing to do with each other stay apart.
  b.engine.fitStems = async (stems: any[]) => { const d = await real(stems); d.fit.inSong = stems.map(() => false); d.fit.alike = 0.1; return d; };
  await st().addToDesk(pack());
  assert.deepEqual(st().deskStems, []);
  assert.match(b.toasts().join(), /These aren’t stems of this song, so nothing was added\./);
  b.engine.fitStems = real;
});

test('a ZIP of stems is read as it is', async () => {
  await load();
  const zip = await zipOf([['Night Bus/Vocals.wav', new Uint8Array([1])], ['Night Bus/Drums.wav', new Uint8Array([2])], ['__MACOSX/Night Bus/._Drums.wav', new Uint8Array([1])], ['Night Bus/tempo.mid', new Uint8Array([1])]]);
  b.files.set('C:\\s\\stems.zip', zip);
  await st().addToDesk([{ name: 'stems.zip', path: 'C:\\s\\stems.zip' }]);
  await settled();
  assert.deepEqual(st().deskStems.map((x: any) => [x.name, x.path, x.entry]), [
    ['Vocals', 'C:\\s\\stems.zip', 'Night Bus/Vocals.wav'], ['Drums', 'C:\\s\\stems.zip', 'Night Bus/Drums.wav'],
  ]);
});

test('a stem taken off is part of the song again', async () => {
  const id = lane('Drums').id;
  st().setFader(id, { db: -6 });
  st().removeLane(id);
  assert.equal(st().faders[id], undefined);
  assert.equal(b.engine.layer(id), null);
  assert.equal(params().mix, null);
  st().setFader('rest', { mute: true });
  st().removeLane(lane('Vocals').id);
  assert.deepEqual(st().faders, {}, 'with no stems left the song stands as it stood');
});

// ── recording ───────────────────────────────────────────────────────────
test('a recording is counted in, lands where it was sung, and is on disk at once', async () => {
  b.tempo.value = { bpm: 120, firstBeatSec: 0, firstBarSec: 0, beats: [], downbeat: 0, confidence: 1, sections: [], drift: null, measures: null };
  await load();
  await sleep(10);
  st().seekSec(9);
  tapes(oneRun(6));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  assert.deepEqual(rolled[0].counts, [6, 6.5, 7, 7.5].map((s) => s * FS));
  assert.deepEqual([st().deskRolling.kind, st().deskRolling.fromSec, st().deskInput.label], ['take', 8, 'Test microphone']);

  // While it runs the song stays where it is, and nothing pulls the ground away.
  st().seekSec(30);
  st().toggleLoop();
  assert.deepEqual([st().playheadSec, st().loopStartSec], [9, null]);
  await st().loadFile(new ArrayBuffer(8), 'other.wav', 'C:\\m\\other.wav');
  assert.equal(st().source.name, 'Night Bus.wav');
  st().startExport('x.wav', 'x');
  assert.equal(st().exporting, null);
  assert.match(b.toasts().join(), /The recording is still running\. Open the file when it is done\./);
  assert.match(b.toasts().join(), /The recording is still running\. Try again when that is done\./);

  st().togglePlay();
  await settled();
  await until(() => !!lane('Recording 1')?.path, 'the file');
  const t = lane('Recording 1');
  // Kept from a beat before the bar: a pick-up belongs to it.
  assert.equal(t.at, 7.5 * FS);
  assert.ok(Math.abs(t.at / FS + t.lengthSec - (rolled[0].roll / FS + 6)) < 1e-6);
  assert.equal(t.path, 'C:\\Music\\J-Master Takes\\Night Bus - Recording 1.wav');
  assert.deepEqual([st().playheadSec, st().playing], [8, false], 'back to where you came in');
  assert.deepEqual(params().mix, { base: 1, gains: { [t.id]: 1 } });
  assert.match(b.toasts().join(), /Recording 1 is in the song\. It was saved in J-Master Takes\./);
});

test('each lap of a loop is a take of its own, and the last one is in', async () => {
  st().removeLane(lane('Recording 1').id);
  st().setLoopRange(8, 12);
  st().seekSec(2);
  tapes((roll) => {
    const l = voice(14);
    return { l, r: l, runs: [{ index: 0, pos: roll.roll }, { index: 12 * FS - roll.roll, pos: 8 * FS }, { index: 16 * FS - roll.roll, pos: 8 * FS }], stop: l.length, late: 0 };
  });
  st().setMacro('air', 0.2);
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  assert.equal(st().deskRolling.fromSec, 8, 'from outside the loop it starts at its top');
  void st().recordTake();
  await settled();
  assert.deepEqual(st().deskTakes.map((t: any) => [t.name, !!st().faders[t.id]?.mute]), [['Recording 1', true], ['Recording 2', true], ['Recording 3', false]]);
  // The step before the recording doesn't switch the earlier laps on.
  st().undo();
  assert.deepEqual(Object.keys(params().mix.gains), [lane('Recording 3').id]);
  st().clearLoop();
});

test('silence and scraps are no take', async () => {
  const n = st().deskTakes.length;
  tapes((roll) => { const l = voice(6, 0.0001); return { l, r: l, runs: [{ index: 0, pos: roll.roll }], stop: l.length, late: 0 }; });
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  assert.match(b.toasts().join(), /Nothing came in from Test microphone, so nothing was kept\./);
  tapes(oneRun(0.3));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  assert.match(b.toasts().join(), /That was too short, so nothing was kept\./);
  assert.equal(st().deskTakes.length, n);
});

test('Room and Leave it as it was recorded work a take over, Timing only moves it, and undo does either', async () => {
  const asked: any[] = [];
  const real = b.engine.sitTake;
  b.engine.sitTake = async (take: any, o: any) => { asked.push(o); return real(take); };
  const t = lane('Recording 3'), at = () => b.engine.layer(t.id).at;
  b.tick(2000);
  st().setFader(t.id, { nudge: 25 });
  assert.equal(at(), t.at + 0.025 * FS);
  assert.equal(asked.length, 0);
  b.tick(2000);
  st().setFader(t.id, { room: 0.5 });
  st().setFader(t.id, { room: 0.7 });
  await settled();
  assert.equal(asked.at(-1).room, 0.7, 'it ends where the hand did');
  assert.equal(at(), t.at + 0.025 * FS, 'and stays where it was moved to');
  assert.equal(params().mix.gains[t.id], 1, 'in the mix all the while');
  b.tick(2000);
  st().setFader(t.id, { raw: true });
  await settled();
  assert.deepEqual([asked.at(-1).raw, asked.at(-1).room], [true, 0]);
  assert.equal(typeof asked.at(-1).songLufs, 'number', 'what was recorded here is set against the song, raw or not');
  st().undo();
  await settled();
  assert.deepEqual([asked.at(-1).raw, asked.at(-1).room], [false, 0.7]);
  st().undo();
  st().undo();
  await settled();
  assert.deepEqual([asked.at(-1).room, at()], [0.25, t.at]);
  b.engine.sitTake = real;
});

test('a master waits for a take that is still on its way in', async () => {
  const real = b.engine.sitTake;
  let land!: () => void;
  b.engine.sitTake = (take: any) => new Promise((r) => { land = () => r(real(take)); });
  tapes(oneRun(5));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await until(() => st().deskTakes.some((t: any) => t.status === 'sitting'), 'the take');
  st().startExport('x.wav', 'x');
  assert.equal(st().exporting, null);
  assert.match(b.toasts().join(), /Recording 4 is still being worked into the song/);
  land();
  b.engine.sitTake = real;
  await settled();
});

test('a master waits for what is still being read, and for a take that is being worked over', async () => {
  const real = b.engine.startExport, sit = b.engine.sitTake;
  let went = 0;
  b.engine.startExport = () => { went++; };
  /** Asks for a master: it goes out, or what is said instead. */
  const master = () => {
    const n = went;
    st().startExport('x.wav', 'x');
    b.useStore.setState({ exporting: null });
    return went > n ? 'OUT' : b.toasts().at(-1)!;
  };
  await load();
  const laying = st().addToDesk(pack());
  assert.match(master(), /The stems and recordings are still being read/);
  await laying;
  assert.equal(master(), 'OUT');

  tapes(oneRun(5));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  await until(() => !!st().deskTakes[0].path, 'the file');
  let land!: () => void;
  b.engine.sitTake = (take: any) => new Promise((r) => { land = () => r(sit(take)); });
  b.tick(2000);
  st().setFader(lane('Recording 1').id, { room: 0.6 });
  assert.equal(lane('Recording 1').status, 'ready', 'it plays on as it was');
  assert.match(master(), /Recording 1 is still being worked into the song/);
  land();
  b.engine.sitTake = sit;
  await settled();
  assert.equal(master(), 'OUT');

  // Asked for as soon as a project is open.
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await st().saveProject();
  file('C:\\m\\Night Bus.wav');
  b.next.source = { durationSec: 60 };
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  assert.match(master(), /The stems and recordings are still being read/);
  await settled();
  assert.equal(master(), 'OUT');
  b.engine.startExport = real;
});

test('a steadied tempo and what lies over the song keep out of each other’s way', async () => {
  let asked = 0;
  b.engine.repairDrift = async () => { asked++; return null; };
  await st().repairDrift(120);
  assert.equal(asked, 0);
  assert.match(b.toasts().join(), /Stems and recordings lie over the song as it is now\. Remove them to steady the tempo\./);
  await load();
  b.useStore.setState({ driftRepair: { targetBpm: 120, fromBpm: 119, toBpm: 121, originalDurationSec: 60 } });
  await st().addToDesk(pack());
  await st().recordTake();
  assert.deepEqual([st().deskStems, st().deskTakes, st().deskRolling], [[], [], null]);
  b.useStore.setState({ driftRepair: null });
});

// ── the microphone ──────────────────────────────────────────────────────
test('a microphone that isn’t there, or may not be used, is said in plain words', async () => {
  const real = b.engine.openInput;
  st().closeMic();
  for (const [name, fault, said] of [['NotAllowedError', 'blocked', /privacy settings/], ['NotFoundError', 'none', /Plug one in/], ['NotReadableError', 'busy', /Another program/]] as const) {
    b.engine.openInput = async () => { throw Object.assign(new Error(name), { name }); };
    await st().recordTake();
    assert.deepEqual([st().deskInput, st().deskInputFault, st().deskRolling], [null, fault, null]);
    assert.match(b.toasts().at(-1)!, said);
  }
  b.engine.openInput = real;
});

test('the chosen microphone and its timing are remembered, by name when its id has changed', async () => {
  const opened: (string | null)[] = [];
  const real = b.engine.openInput, inputs = b.engine.inputs;
  const all = [{ id: 'a', label: 'Webcam' }, { id: 'b', label: 'Interface' }];
  b.engine.inputs = async () => all;
  b.engine.openInput = async (id: string | null) => { opened.push(id); return { id: id ?? 'a', label: all.find((x) => x.id === (id ?? 'a'))!.label, latencySec: 0 }; };
  await st().openMic('b');
  b.engine.checkTiming = async () => 0.0384;
  await st().checkTiming();
  assert.deepEqual(st().deskTimings, { Interface: 0.0384 });
  b.flush();
  const kept = JSON.parse(b.mem.get('jmaster-settings')!).state;
  assert.deepEqual([kept.deskMic.label, kept.deskTimings.Interface], ['Interface', 0.0384]);
  assert.ok(!('deskTakes' in kept) && !('faders' in kept), 'a song’s own things are not settings');

  st().closeMic();
  all[1].id = 'c';
  tapes(oneRun(5));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  assert.deepEqual(opened, ['b', 'c']);
  assert.equal(rolled[0].offset, 0.0384);
  // Closed mid-song: what it caught is kept.
  st().go('style');
  assert.ok(st().deskInput, 'open until the last word is in');
  await settled();
  assert.equal(st().deskInput, null);
  assert.equal(st().deskTakes.length, 1);
  b.engine.openInput = real;
  b.engine.inputs = inputs;
});

test('a microphone on its way stays shut once its tab is left, or another one is asked for', async () => {
  const real = b.engine.openInput, inputs = b.engine.inputs, opened: (string | null)[] = [];
  let tell!: () => void, told: Promise<void>;
  const ask = () => { told = new Promise((r) => { tell = r; }); };
  b.engine.inputs = async () => { await told; return [{ id: 'a', label: 'Webcam' }, { id: 'c', label: 'Interface' }]; };
  b.engine.openInput = async (id: string | null) => { opened.push(id); return { id, label: id === 'a' ? 'Webcam' : 'Interface', latencySec: 0 }; };
  assert.equal(st().deskMic.label, 'Interface', 'remembered, so it is looked for first');
  ask();
  st().go('parts');
  const late = st().openMic();
  assert.equal(st().deskInputOpening, true);
  st().go('time');
  tell();
  assert.equal(await late, false);
  assert.deepEqual([opened, st().deskInput, st().deskInputOpening], [[], null, false], 'nothing listens out of sight');

  ask();
  st().go('parts');
  const remembered = st().openMic(), chosen = st().openMic('a');
  tell();
  assert.deepEqual(await Promise.all([remembered, chosen]), [false, true]);
  assert.deepEqual([opened, st().deskInput.label, st().deskInputOpening], [['a'], 'Webcam', false]);
  st().closeMic();
  b.engine.openInput = real;
  b.engine.inputs = inputs;
});

// ── what goes with the song ─────────────────────────────────────────────
test('another song starts without stems or recordings', async () => {
  await stemmed();
  st().setFader(lane('Bass').id, { db: 3 });
  await load('Another.wav');
  assert.deepEqual([st().deskStems, st().deskTakes, st().faders, st().deskWaves], [[], [], {}, {}]);
  assert.equal(params().mix, null);
  assert.equal(params().soloMix, null);
});

test('a song in the list hears nothing of the stems of the open one', async () => {
  await stemmed();
  st().setVersion('instrumental');
  b.bridge.pickFiles = async () => ['Night Bus.wav', 'else.wav'].map((n) => ({ name: n, path: `C:\\m\\${n}` }));
  for (const n of ['Night Bus.wav', 'else.wav']) file(`C:\\m\\${n}`);
  await st().addBatchFiles();
  await until(() => st().batchItems.every((it: any) => it.scanned), 'the scan');
  b.useStore.setState({ batchDir: 'C:\\out' });
  const real = b.engine.inputFor;
  let mixed: any = null;
  b.engine.inputFor = async (p: any) => { mixed = p.mix; return { l: new Float32Array(8), r: new Float32Array(8), lufs: -16, params: { ...p, mix: null } }; };
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 2);
  assert.equal(Object.keys(mixed.gains).length, 2, 'the loaded one goes out as an instrumental');
  assert.deepEqual([b.renders[0].lufs, b.renders[1].params.mix], [-16, null]);
  // And under its own name: the full song's master may lie in the same folder.
  assert.match(st().batchItems[0].outPath!, /\\Night Bus \(Instrumental\)[^\\]*$/);
  assert.match(st().batchItems[1].outPath!, /\\else[^\\]*$/);
  assert.equal(b.renders[0].encode.tags.title, 'Night Bus (Instrumental)');
  assert.deepEqual(b.mod.albumView(st()).rows.map((r: any) => r.name), ['Night Bus (Instrumental).wav', 'else.wav']);
  st().setVersion('full');
  assert.equal(b.mod.albumView(st()).rows[0].name, 'Night Bus.wav');
  b.engine.inputFor = real;
  st().clearBatch();
});

test('a song that was only sung over goes out of a list as it stands, with what was sung', async () => {
  await load();
  b.bridge.pickFiles = async () => ['Night Bus.wav', 'else.wav'].map((n) => ({ name: n, path: `C:\\m\\${n}` }));
  for (const n of ['Night Bus.wav', 'else.wav']) file(`C:\\m\\${n}`);
  await st().addBatchFiles();
  await until(() => st().batchItems.every((it: any) => it.scanned), 'the scan');
  const stand = () => st().batchItems.map((it: any) => b.mod.asItStands(st(), it));
  assert.deepEqual(stand(), [false, false]);
  st().seekSec(8);
  tapes(oneRun(5));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  assert.deepEqual([b.mod.worked(st()), stand()], ['no', [true, false]], 'a recording is no step of its own');
  b.useStore.setState({ batchDir: 'C:\\out' });
  const real = b.engine.inputFor, mixes: any[] = [];
  b.engine.inputFor = async (p: any) => { mixes.push(p.mix); return { l: new Float32Array(8), r: new Float32Array(8), lufs: -16, params: { ...p, mix: null } }; };
  b.renders.length = 0;
  await st().startBatch();
  assert.equal(b.renders.length, 2);
  assert.deepEqual(mixes, [params().mix], 'the open one with its recording, the other one without');
  assert.ok(params().mix);
  b.engine.inputFor = real;
  st().clearBatch();
});

test('a step back that moves a take waits while the queue it is in is mastered', async () => {
  await load();
  st().seekSec(8);
  tapes(oneRun(5));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  const id = lane('Recording 1').id, was = lane('Recording 1').at, at = () => b.engine.layer(id).at;
  b.tick(2000);
  st().setFader(id, { nudge: 25 });
  b.tick(2000);
  st().setMacro('air', 0.4);
  const asked = at();
  assert.notEqual(asked, was);
  b.bridge.pickFiles = async () => ['else.wav', 'Night Bus.wav'].map((n) => ({ name: n, path: `C:\\m\\${n}` }));
  for (const n of ['Night Bus.wav', 'else.wav']) file(`C:\\m\\${n}`);
  await st().addBatchFiles();
  await until(() => st().batchItems.every((it: any) => it.scanned), 'the scan');
  b.useStore.setState({ batchDir: 'C:\\out' });
  const mix = b.engine.inputFor, render = b.engine.renderBuffers;
  let mixedAt = NaN;
  b.engine.inputFor = async (p: any) => { mixedAt = at(); return { l: new Float32Array(8), r: new Float32Array(8), lufs: -16, params: { ...p, mix: null } }; };
  // Both pressed while the song before it is under way: Air is only the console's, the other one is the take's.
  b.engine.renderBuffers = async (...a: any[]) => { if (Number.isNaN(mixedAt)) { st().undo(); st().undo(); } return render(...a); };
  await st().startBatch();
  assert.notEqual(st().macros.air, 0.4);
  assert.match(b.toasts().join(), /The list of songs is still being mastered\. Change this when it is done\./);
  assert.deepEqual([mixedAt, at(), st().faders[id]], [asked, asked, { db: 0, nudge: 25 }], 'its master is what the console says');
  st().undo();
  assert.deepEqual([at(), st().faders[id]], [was, undefined], 'the step was still there');
  b.useStore.setState({ batchRunning: true });
  st().redo();
  assert.equal(at(), was);
  b.useStore.setState({ batchRunning: false });
  st().redo();
  assert.equal(at(), asked);
  b.engine.inputFor = mix;
  b.engine.renderBuffers = render;
  st().clearBatch();
});

test('a project brings the stems and takes back as they lay', async () => {
  await stemmed();
  st().setFader(lane('Drums').id, { db: -4 });
  st().seekSec(8);
  tapes(oneRun(6));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  st().togglePlay();
  await settled();
  await until(() => !!st().deskTakes[0].path, 'the file');
  b.tick(2000);
  st().setFader(st().deskTakes[0].id, { db: -2, nudge: 12, room: 0.4 });
  await settled();
  const want = { mix: params().mix, stems: st().deskStems, take: st().deskTakes[0], at: b.engine.layer(st().deskTakes[0].id).at, faders: st().faders };
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await st().saveProject();

  const open = async () => {
    for (const x of [...st().deskStems, ...st().deskTakes]) b.engine.dropLayer(x.id);
    b.next.source = { durationSec: 60 };
    await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
    await settled();
  };
  await load('Another.wav');
  await open();
  assert.deepEqual(st().faders, want.faders);
  assert.deepEqual(st().deskStems, want.stems);
  assert.deepEqual({ ...st().deskTakes[0], working: undefined }, { ...want.take, working: undefined });
  assert.deepEqual(params().mix, want.mix);
  assert.equal(b.engine.layer(want.take.id).at, want.at);
  // What is laid now gets a name of its own.
  await st().addToDesk([file('C:\\s\\Night Bus 4 Synth.wav')]);
  await settled();
  assert.equal(new Set([...st().deskStems, ...st().deskTakes].map((x: any) => x.id)).size, 6);

  // A file that is gone is said to be, and keeps its place in the project.
  b.files.delete('C:\\s\\Night Bus 2 Drums.wav');
  await open();
  assert.deepEqual(st().deskStems.map((x: any) => !!x.missing), [false, false, true, false]);
  assert.match(b.toasts().join(), /Not found: Drums\. Add the file again to use it\./);
  assert.equal(params().mix.gains[lane('Drums').id], undefined);
  await st().saveProject();
  assert.equal(JSON.parse(saved).desk.stems.length, 4);

  // Added again from wherever it is now, it goes back to its own lane, and the master is what it was.
  await st().addToDesk([file('D:\\moved\\Night Bus 2 Drums.wav')]);
  await settled();
  assert.match(b.toasts().join(), /Found again: Drums/);
  assert.deepEqual(st().deskStems, want.stems.map((x: any) => (x.name === 'Drums' ? { ...x, path: 'D:\\moved\\Night Bus 2 Drums.wav' } : x)));
  assert.deepEqual(params().mix, want.mix);
});

test('stems and takes that were not found go back to their lanes, whatever their files are called now', async () => {
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await load();
  await st().addToDesk(PACK.map((n, i) => file(`C:\\old\\Night Bus ${n}.wav`, i + 1)));
  await settled();
  tapes(oneRun(4));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  void st().recordTake();
  await settled();
  await until(() => !!st().deskTakes[0].path, 'the file');
  st().setFader(lane('Drums').id, { db: 4 });
  st().setFader(lane('Recording 1').id, { db: -2, nudge: -15 });
  st().setVersion('instrumental');
  await settled();
  await st().saveProject();
  const want = { mix: params().mix, stems: st().deskStems, take: st().deskTakes[0], faders: st().faders };
  const sung = b.files.get(want.take.path)!;
  for (const x of [...want.stems, want.take]) b.files.delete(x.path);
  await load('Another.wav');
  b.next.source = { durationSec: 60 };
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  await settled();
  assert.match(b.toasts().join(), /Not found: 5 stems and recordings\. Add the files again to use them\./);
  assert.equal(params().mix, null, 'with none of them there it is the file that plays');

  // Other drums by the very same name are not the ones that were lost.
  const drums = lane('Drums').id;
  await st().addToDesk([file('E:\\x\\Night Bus 2 Drums.wav', 6)]);
  await settled();
  assert.equal(st().deskStems.length, 5);
  assert.equal(st().deskStems.find((x: any) => x.id === drums).missing, true);
  st().removeLane(st().deskStems.at(-1).id);

  // The lost ones are, by any name, and in any order.
  b.files.set('E:\\new\\me singing.wav', sung);
  await st().addToDesk([
    file('E:\\new\\d (1).wav', 3), { name: 'me singing.wav', path: 'E:\\new\\me singing.wav' },
    file('E:\\new\\c.wav', 4), file('E:\\new\\b.wav', 2), file('E:\\new\\a.wav', 1),
  ]);
  await settled();
  assert.match(b.toasts().join(), /Found again: 5 files/);
  assert.deepEqual(st().deskStems.map((x: any) => [x.id, x.name, x.laid, 'missing' in x]), want.stems.map((x: any) => [x.id, x.name, x.laid, false]));
  assert.deepEqual(st().deskStems.map((x: any) => x.path), ['a', 'b', 'd (1)', 'c'].map((n) => `E:\\new\\${n}.wav`));
  assert.deepEqual({ ...st().deskTakes[0], working: undefined }, { ...want.take, path: 'E:\\new\\me singing.wav', working: undefined });
  assert.deepEqual([st().faders, params().mix], [want.faders, want.mix]);
});

test('a project whose song is another one now leaves its desk out; one that waits for its song keeps it', async () => {
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await st().saveProject();
  const doc = new TextEncoder().encode(saved).buffer as ArrayBuffer;
  b.next.source = { durationSec: 71 };
  await st().loadFile(doc.slice(0), 'p.jmaster', 'C:\\m\\p.jmaster');
  await settled();
  assert.deepEqual(st().deskStems, []);
  assert.match(b.toasts().join(), /The song’s file has changed, so its stems and recordings were left out\./);

  b.files.delete('C:\\m\\Night Bus.wav');
  b.useStore.setState({ source: null, loaded: false, trackPath: null, deskStems: [], deskTakes: [] });
  await st().loadFile(doc.slice(0), 'p.jmaster', 'C:\\m\\p.jmaster');
  await st().saveProject();
  assert.equal(JSON.parse(saved).desk.stems.length, 4, 'saved again before its song was found');
  await load();
  await settled();
  assert.equal(st().deskStems.length, 4);
  assert.equal(st().deskTakes.length, 1);
});

test('one of J-Master’s own recordings goes back to where it was sung', async () => {
  await load();
  const l = voice(2);
  b.files.set('C:\\t\\Take 9.wav', encodeTake(l, l, FS, 11 * FS, 'x'));
  await st().addToDesk([{ name: 'Take 9.wav', path: 'C:\\t\\Take 9.wav' }]);
  await settled();
  const t = st().deskTakes[0];
  assert.deepEqual([t.at, t.recorded, t.name, st().faders[t.id]], [11 * FS, true, 'Recording 1', undefined]);
});

test('sung to one lane alone, a take is heard with it, and is in the master all the same', async () => {
  await stemmed();
  tapes(oneRun(3));
  st().toggleSolo(lane('Drums').id);
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  void st().recordTake();
  await settled();
  const take = lane('Recording 1').id;
  assert.deepEqual(st().deskSolo, [lane('Drums').id, take]);
  assert.deepEqual(Object.keys(params().soloMix.gains).sort(), [lane('Drums').id, take].sort());
  assert.deepEqual(Object.keys(params().mix.gains), [take]);
});

test('a file that holds another sound now is not taken for the one that was there', async () => {
  let saved = '';
  file('C:\\m\\Night Bus.wav');
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await stemmed();
  tapes(oneRun(4));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  void st().recordTake();
  await settled();
  await until(() => !!st().deskTakes[0].path, 'the file');
  st().setFader(lane('Drums').id, { mute: true });
  await st().saveProject();
  const want = { mix: params().mix, stems: st().deskStems, take: st().deskTakes[0] };
  const drums = lane('Drums').path, sung = want.take.path, was = [b.files.get(drums)!, b.files.get(sung)!];
  // Each written over by another one, just as long.
  file(drums, 3);
  const l = voice(want.take.lengthSec, 0.2);
  b.files.set(sung, encodeTake(l, l, FS, want.take.at, 'x'));
  await load('Another.wav');
  b.next.source = { durationSec: 60 };
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  await settled();
  assert.deepEqual([st().deskStems.map((x: any) => !!x.missing), st().deskTakes[0].status], [[false, false, true, false], 'missing']);
  assert.match(b.toasts().join(), /The files of Drums and Recording 1 hold other sounds now\. Add the right files to use them again\./);
  assert.equal(params().mix, null, 'nothing of what lies there now is in the master');

  // The right ones, from wherever they are, make the master what it was.
  b.files.set('E:\\old\\d.wav', was[0]);
  b.files.set('E:\\old\\t.wav', was[1]);
  await st().addToDesk(['d.wav', 't.wav'].map((n) => ({ name: n, path: `E:\\old\\${n}` })));
  await settled();
  assert.deepEqual([params().mix, st().deskStems.map((x: any) => x.id), st().deskTakes[0].id], [want.mix, want.stems.map((x: any) => x.id), want.take.id]);
});

test('with every stem’s fader taken there is still room for what needs none', async () => {
  let saved = '';
  file('C:\\m\\Night Bus.wav');
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  await load();
  await st().addToDesk(Array.from({ length: 12 }, (_, i) => file(`C:\\s\\Night Bus ${i} Part ${i}.wav`)));
  tapes(oneRun(4));
  void st().recordTake();
  await until(() => rolled.length === 1, 'the tape');
  void st().recordTake();
  await settled();
  await until(() => !!st().deskTakes[0].path, 'the file');
  st().setFader(lane('Recording 1').id, { db: -3 });
  await st().saveProject();
  const sung = b.files.get(lane('Recording 1').path)!;
  b.files.delete(lane('Recording 1').path);
  b.next.source = { durationSec: 60 };
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  await settled();
  assert.deepEqual([st().deskStems.length, lane('Recording 1').status], [12, 'missing']);

  // The recording that was lost, and one that says itself where it goes.
  const l = voice(2, 0.3);
  b.files.set('D:\\t\\me.wav', sung);
  b.files.set('D:\\t\\Take 9.wav', encodeTake(l, l, FS, 11 * FS, 'x'));
  await st().addToDesk([{ name: 'me.wav', path: 'D:\\t\\me.wav' }]);
  await settled();
  assert.deepEqual([lane('Recording 1').status, lane('Recording 1').path, st().faders[lane('Recording 1').id]], ['ready', 'D:\\t\\me.wav', { db: -3 }]);
  await st().addToDesk([{ name: 'Take 9.wav', path: 'D:\\t\\Take 9.wav' }, file('D:\\t\\Night Bus Choir.wav', 2)]);
  await settled();
  assert.deepEqual([st().deskStems.length, lane('Recording 2').at], [12, 11 * FS]);
  assert.match(b.toasts().join(), /1 file was left out: there is room for 12 stems\./);
  // Another one that is here already isn't laid over itself.
  b.files.set('F:\\t\\Take 9.wav', b.files.get('D:\\t\\Take 9.wav')!);
  await st().addToDesk([{ name: 'Take 9.wav', path: 'F:\\t\\Take 9.wav' }]);
  await settled();
  assert.equal(st().deskTakes.length, 2);
  assert.match(b.toasts().at(-1)!, /1 file was here already\./);

  // One sound by itself: a thirteenth stem stays out, what isn't in the song goes on top.
  await st().addToDesk([file('D:\\t\\Night Bus Choir.wav', 2)]);
  await settled();
  assert.deepEqual([st().deskStems.length, st().deskTakes.length], [12, 2]);
  assert.match(b.toasts().at(-1)!, /1 file was left out: there is room for 12 stems\./);
  const real = b.engine.fitStems;
  b.engine.fitStems = async (stems: any[]) => { const d = await real(stems); d.fit.inSong = stems.map(() => false); return d; };
  await st().addToDesk([file('D:\\t\\my guitar.wav', 4)]);
  await settled();
  assert.deepEqual([st().deskStems.length, lane('Guitar').recorded, lane('Guitar').status], [12, false, 'ready']);
  b.engine.fitStems = real;
});
