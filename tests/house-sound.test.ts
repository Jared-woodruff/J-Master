// Your own releases (the house sound): their average and the fit it makes,
// then what the console does with it: feeding it, applying it, doing it for
// every new song, the batch and the disc, and what is kept between sessions.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, type Booted } from './lib/store-harness';
import { MATCH_EQ_CENTERS } from '../src/audio/dsp/params';
import {
  HOUSE_MAX, HOUSE_NAME, HOUSE_NAME_MAX, PROFILE_BANDS, agreement, balanceDistance, bandHz, cleanHouse, cleanHouseName, cleanSong,
  houseAverage, houseFit, houseInText, matchDelta, matchPicture, sameSong, wallOf, type HouseSong,
} from '../src/lib/house-sound';

// ── songs to work with ─────────────────────────────────────────────────

/** Repeatable noise, -1 to 1. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}
/** What a finished song looks like: full underneath, falling away to the top. */
const SHAPE = Array.from({ length: PROFILE_BANDS }, (_, i) => 34 - i * 1.2 - (i > 26 ? (i - 26) * 4 : 0));
const song = (name: string, over: Partial<HouseSong> = {}, bump: (i: number) => number = () => 0): HouseSong =>
  ({ name, lufs: -10, sideRatioDb: -9, bands: SHAPE.map((v, i) => v + bump(i)), ...over });
/** The band a frequency falls in. */
const bandOf = (hz: number): number => Math.floor((Math.log(hz / 20) / Math.log(1000)) * PROFILE_BANDS);
const gainAt = (fit: { deltaGains: number[] }, hz: number): number => fit.deltaGains[MATCH_EQ_CENTERS.indexOf(hz)];
const close = (v: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(v - want) <= tol, `${what}: ${v}, wanted ${want} ± ${tol}`);

/** The one-reference fit as 3.2 shipped it, kept to hold today's against. */
function shippedMatchDelta(refBands: ArrayLike<number>, refSideDb: number, src: { bands: ArrayLike<number>; sideRatioDb: number }) {
  const n = refBands.length;
  const raw = new Array<number>(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    raw[i] = refBands[i] - src.bands[i];
    if (!Number.isFinite(raw[i])) raw[i] = 0;
    mean += raw[i];
  }
  mean /= n;
  for (let i = 0; i < n; i++) raw[i] -= mean;
  const smoothed = raw.map((v, i) => (raw[Math.max(0, i - 1)] + 2 * v + raw[Math.min(n - 1, i + 1)]) / 4);
  const deltaGains = MATCH_EQ_CENTERS.map((f) => {
    const pos = (Math.log(f / 20) / Math.log(1000)) * n - 0.5;
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(pos)));
    const i1 = Math.min(n - 1, i0 + 1);
    const t = Math.max(0, Math.min(1, pos - i0));
    return +Math.max(-6, Math.min(6, smoothed[i0] * (1 - t) + smoothed[i1] * t)).toFixed(1);
  });
  const suggestedWidth = +Math.max(0.7, Math.min(1.6, Math.pow(10, (refSideDb - src.sideRatioDb) / 40))).toFixed(2);
  return { deltaGains, suggestedWidth };
}

// ── the fit and the average ────────────────────────────────────────────

test('one reference fits as it always has, and a house of one release is that fit, to the last digit', () => {
  const r = rng(7);
  for (let k = 0; k < 400; k++) {
    const ref = Array.from({ length: PROFILE_BANDS }, () => Math.fround(20 + r() * 25));
    const src = Array.from({ length: PROFILE_BANDS }, () => Math.fround(15 + r() * 25));
    if (k % 5 === 0) for (let i = 28; i < 30; i++) ref[i] = Math.fround(-60 + r());
    if (k % 7 === 0) for (let i = 27; i < 30; i++) src[i] = Math.fround(-80 + r());
    const refSide = -10 + r() * 12, own = { bands: src, sideRatioDb: k % 11 === 0 ? -170 : -12 + r() * 10 };
    const want = shippedMatchDelta(ref, refSide, own);
    assert.deepEqual(matchDelta(ref, refSide, own), want);
    assert.deepEqual(matchDelta(ref, refSide, own, ref.map(() => 1)), want, 'full weight everywhere is no weight at all');
    assert.deepEqual(houseFit([song('only.wav', { bands: ref, sideRatioDb: refSide })], own), want);
  }
  // A band that could not be measured counts for nothing, as before.
  const holed = SHAPE.map((v, i) => (i === 4 ? -Infinity : v));
  assert.deepEqual(matchDelta(holed, -9, { bands: SHAPE, sideRatioDb: -9 }), shippedMatchDelta(holed, -9, { bands: SHAPE, sideRatioDb: -9 }));
});

test('releases are averaged by their balance, not by how loud each one is', () => {
  const quiet = song('quiet.wav', { bands: SHAPE.map((v) => v - 14) });
  const avg = houseAverage([song('loud.wav'), quiet, song('mid.wav', { bands: SHAPE.map((v) => v - 5) })])!;
  for (let i = 0; i < PROFILE_BANDS; i++) {
    close(avg.spread[i], 0, 1e-9, `spread in band ${i}`);
    assert.equal(avg.weight[i], 1);
    close(avg.bands[i] - avg.bands[0], SHAPE[i] - SHAPE[0], 1e-9, `the shape in band ${i}`);
  }
  // A track with that very balance is left alone, however quiet.
  const fit = houseFit([song('loud.wav'), quiet], { bands: SHAPE.map((v) => v - 30), sideRatioDb: -9 })!;
  assert.ok(fit.deltaGains.every((g) => Math.abs(g) < 0.05), String(fit.deltaGains));
  assert.equal(fit.suggestedWidth, 1);
});

test('where the releases agree the fit pulls fully; where they scatter it holds back', () => {
  assert.equal(agreement(0), 1);
  assert.equal(agreement(1), 1);
  close(agreement(3.5), 0.5, 1e-9, 'half');
  close(agreement(8.5), 0.1, 1e-9, 'a tenth');
  // Around 250 Hz these four are all over the place, around 2 kHz they are alike.
  const wild = bandOf(250), tame = bandOf(2000);
  const near = (at: number, i: number) => Math.abs(i - at) <= 2;
  const songs = [8, -8, 7, -7].map((d, k) => song(`${k}.wav`, {}, (i) => (near(wild, i) ? d : 0)));
  const avg = houseAverage(songs)!;
  assert.ok(avg.spread[wild] > 6 && avg.spread[tame] < 1.5, `${avg.spread[wild]} / ${avg.spread[tame]}`);
  assert.ok(avg.weight[wild] < 0.2 && avg.weight[tame] > 0.9);
  // The same hole in a track at both places: only one of them is out of character.
  const fit = houseFit(songs, { bands: SHAPE.map((v, i) => v - (near(wild, i) || near(tame, i) ? 5 : 0)), sideRatioDb: -9 })!;
  assert.ok(gainAt(fit, 2000) > 2.5, `2 kHz ${gainAt(fit, 2000)}`);
  assert.ok(Math.abs(gainAt(fit, 250)) < 1, `250 Hz ${gainAt(fit, 250)}`);
});

test('a top cut off by a codec is not a tone: nobody else is turned down or up for it', () => {
  const cut = (i: number) => (i >= 29 ? -55 : 0);
  assert.equal(wallOf(SHAPE), PROFILE_BANDS, 'music falling away to the top is no wall');
  assert.equal(wallOf(song('x', {}, cut).bands), 29);
  assert.equal(wallOf(SHAPE.map((v, i) => (i === 10 ? v - 40 : v))), PROFILE_BANDS, 'nor is a hole further down');
  // Half the releases are 16 kHz MP3s: the others say what the top is like.
  const mixed = [song('a.wav'), song('b.mp3', {}, cut), song('c.wav'), song('d.mp3', {}, cut)];
  const avg = houseAverage(mixed)!;
  close(avg.bands[29] - avg.bands[20], SHAPE[29] - SHAPE[20], 1e-9, 'the top of those that have one');
  close(avg.weight[29], 0.5, 1e-9, 'and it speaks for that share');
  assert.ok(avg.spread.every((s) => s < 1e-9), 'their missing top does not lift the rest of them');
  const full = { bands: [...SHAPE], sideRatioDb: -9 };
  for (const songs of [mixed, [song('b.mp3', {}, cut), song('d.mp3', { lufs: -12 }, cut)]]) {
    assert.ok(houseFit(songs, full)!.deltaGains.every((g) => Math.abs(g) < 0.05), 'a full-range track stays as it is');
  }
  // And a track that has no top itself: nothing to turn up there, and the rest is not moved to make up for it.
  const dull = houseFit([song('a.wav'), song('c.wav', { lufs: -8 })], { bands: song('t', {}, cut).bands, sideRatioDb: -9 })!;
  assert.ok(dull.deltaGains.every((g) => Math.abs(g) < 0.05), String(dull.deltaGains));
});

test('the house is as loud and as wide as most of it, whatever one song does', () => {
  const five = [-9.5, -10, -9.8, -10.4, -28].map((lufs, i) => song(`${i}.wav`, { lufs, sideRatioDb: i === 4 ? -170 : -9 + i * 0.5 }));
  const avg = houseAverage(five)!;
  assert.equal(avg.lufs, -10);
  assert.equal(avg.sideRatioDb, -8.5);
  assert.equal(houseAverage(five.slice(0, 2))!.lufs, -9.75, 'between two, their middle');
  assert.equal(houseAverage([]), null);
  assert.equal(houseFit([], { bands: SHAPE, sideRatioDb: -9 }), null);
});

test('how far a song sits from the average: nothing for its likes, a lot for the odd one out', () => {
  const odd = song('odd.wav', {}, (i) => (i < 12 ? 9 : -3));
  const songs = [song('a.wav'), song('b.wav', { bands: SHAPE.map((v) => v - 8) }), song('c.wav'), odd];
  const avg = houseAverage(songs)!;
  const far = songs.map((s) => balanceDistance(avg, s.bands));
  assert.ok(far[3] > 2.5 * far[0], far.join(' '));
  close(far[0], far[1], 1e-9, 'level is no distance');
  assert.equal(balanceDistance(houseAverage([odd])!, odd.bands), 0, 'one release is its own average');
  // Under 40 Hz and over 16 kHz nobody is judged.
  const sub = SHAPE.map((v, i) => (bandHz(i) < 40 || bandHz(i) > 16000 ? v + 9 : v));
  close(balanceDistance(houseAverage([song('a.wav'), song('b.wav', { lufs: -11 })])!, sub), 0, 1e-9, 'outside what is heard as balance');
});

test('the average and the fit are worked out once per list and per song', () => {
  const songs = [song('a.wav'), song('b.wav', {}, (i) => i / 10)];
  const src = { bands: SHAPE.map((v) => v + 1), sideRatioDb: -9 };
  assert.equal(houseAverage(songs), houseAverage(songs));
  assert.equal(houseFit(songs, src), houseFit(songs, src));
  assert.notEqual(houseFit([...songs, song('c.wav', {}, (i) => -i / 5)], src), houseFit(songs, src));
});

test('the picture lines the track up with the house, and has room for both', () => {
  const songs = [song('a.wav', {}, (i) => (i === 10 ? 2 : 0)), song('b.wav', {}, (i) => (i === 10 ? -2 : 0))];
  const avg = houseAverage(songs)!;
  const src = SHAPE.map((v, i) => v - 25 + (i === 20 ? 9 : 0));
  const p = matchPicture(avg.bands, src, avg.spread, avg.weight);
  for (const i of [5, 12, 25]) close(p.src![i], p.to[i], 0.4, `the same balance on the same line in band ${i}`);
  assert.ok(p.src![20] - p.to[20] > 8, 'and what sticks out sticks out');
  assert.ok(p.top >= Math.max(...p.src!.slice(4, 28)) && p.bottom <= Math.min(...p.to.slice(4, 28)));
  // Nothing measured yet, or nothing at all in a band: still something to draw.
  const alone = matchPicture(avg.bands, null);
  assert.equal(alone.src, null);
  assert.equal(alone.spread, null);
  const broken = matchPicture(avg.bands, src.map((v, i) => (i === 7 ? -Infinity : v)));
  assert.ok(Number.isFinite(broken.top) && broken.bottom >= -24 && broken.top <= 24);
});

test('what a settings file says about a house is checked, song by song', () => {
  const good = song('good.wav');
  const house = cleanHouse({
    name: '  my   label\u0000\n ', extra: 'x',
    songs: [
      good, { ...good }, null, 5, 'song', {},
      { ...good, name: 7 }, { ...good, name: '   ' },
      { ...good, name: 'nan.wav', lufs: NaN }, { ...good, name: 'silent.wav', lufs: -70 }, { ...good, name: 'loud.wav', lufs: 400 },
      { ...good, name: 'short.wav', bands: good.bands.slice(1) }, { ...good, name: 'text.wav', bands: good.bands.map(String) },
      { ...good, name: 'hole.wav', bands: good.bands.map((v, i) => (i === 3 ? null : v)) },
      { ...good, name: 'wide.wav', sideRatioDb: 'wide' },
      { ...good, name: 'also.wav', evil: { toString: 1 } },
    ],
  });
  assert.equal(house.name, 'my label');
  assert.deepEqual(house.songs.map((s) => s.name), ['good.wav', 'also.wav']);
  assert.deepEqual(Object.keys(house.songs[1]).sort(), ['bands', 'lufs', 'name', 'sideRatioDb'], 'numbers and a name, nothing else');
  for (const junk of [undefined, null, 3, 'house', [], { songs: 'many' }]) assert.deepEqual(cleanHouse(junk), { name: HOUSE_NAME, songs: [] });
  // The name every house without one of its own was saved with, up to 3.3.
  assert.equal(cleanHouse({ name: 'MY SOUND', songs: [good] }).name, HOUSE_NAME);
  assert.equal(cleanHouse({ name: 'JAMWARE', songs: [good] }).name, 'JAMWARE', 'one that was given stays as it was');
  const many = cleanHouse({ songs: Array.from({ length: 40 }, (_, i) => song(`${i}.wav`)) });
  assert.equal(many.songs.length, HOUSE_MAX);
  assert.equal(cleanSong({ ...good, name: 'n'.repeat(500) })!.name.length, 200);
});

test('a house has a name: as it was typed, one line, never empty', () => {
  assert.equal(cleanHouseName(' Jamware  Records '), 'Jamware Records');
  for (const none of ['', '  \n ', null, 4]) assert.equal(cleanHouseName(none), HOUSE_NAME);
  assert.equal([...cleanHouseName('🎛'.repeat(60))].length, HOUSE_NAME_MAX, 'cut between characters');
});

test('inside a sentence the name it starts with is said as words, one of your own as it is', () => {
  assert.equal(houseInText(HOUSE_NAME), 'your releases');
  assert.equal(houseInText('Jamware'), 'Jamware');
});

test('the same file is known by its name and its numbers', () => {
  const a = song('a.wav');
  assert.ok(sameSong(a, song('a.wav')));
  assert.ok(!sameSong(a, song('b.wav')));
  assert.ok(!sameSong(a, song('a.wav', { lufs: -9.9 })), 'a new mix under the old name is another song');
  assert.ok(!sameSong(a, song('a.wav', {}, (i) => (i === 12 ? 0.2 : 0))));
});

// ── the console ────────────────────────────────────────────────────────

/** What the stand-in analysis hears in a file, by its first byte. */
const HEARD: Record<number, Omit<HouseSong, 'name'>> = {
  20: song('', { lufs: -9 }),
  21: song('', { lufs: -11, sideRatioDb: -7 }, (i) => (i < 10 ? 1 : 0)),
  22: song('', { lufs: -10, sideRatioDb: -8 }, (i) => (i > 20 ? 1 : 0)),
  30: song('', { lufs: -16, sideRatioDb: -14 }, (i) => (i < 10 ? -4 : 0)),
  31: song('', { lufs: -13 }, (i) => (i > 20 ? -4 : 0)),
};
const SILENT = 98, DAMAGED = 99;

let b: Booted;
let tracks = 0;
before(async () => {
  b = await boot({
    blob: JSON.stringify({
      version: 2,
      state: {
        houseEvery: 'yes',
        houseSound: { name: 'jamware', songs: [song('kept.wav', { lufs: -9.7 }), { name: 'broken.wav', bands: 'none' }] },
      },
    }),
  });
  b.engine.decodeOnly = async (bytes: ArrayBuffer) => {
    await sleep(3);
    const code = new Uint8Array(bytes)[0];
    if (code === DAMAGED) throw new Error('unable to decode audio data');
    const l = new Float32Array(8);
    l[0] = code;
    return { l, r: new Float32Array(8), durationSec: 100, clippedRuns: 0 };
  };
  b.engine.profileBuffers = async (l: Float32Array) => {
    await sleep(2);
    if (l[0] === SILENT) return { bands: new Float32Array(30).fill(-140), lufs: -70, sideRatioDb: -40 };
    const h = HEARD[l[0]] ?? HEARD[20];
    return { bands: new Float32Array(h.bands), lufs: h.lufs, sideRatioDb: h.sideRatioDb };
  };
  // The loaded track sounds like number 30: thin underneath.
  b.engine.requestSourceProfile = async () => {
    await sleep(3);
    return { bands: new Float32Array(HEARD[30].bands), lufs: -16, sideRatioDb: -14 };
  };
});
const st = () => b.useStore.getState();

async function settled(pred: () => boolean, ms = 2000): Promise<void> {
  const until = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > until) throw new Error('timed out waiting');
    await sleep(3);
  }
}
/** A console with nothing dialled in, on a fresh track. */
async function fresh(over: Record<string, unknown> = {}): Promise<void> {
  b.useStore.setState({
    batchRunning: false, exporting: null, place: 'start', matchRef: null, matchEqGains: [], autoFix: false,
    snapshots: { A: null, B: null }, activeSlot: 'A', houseEvery: false, batchDir: 'C:\\out',
    matchMode: 'track', houseSound: { name: HOUSE_NAME, songs: [] }, toasts: [], ...over,
  });
  st().applyPreset('flat');
  st().clearBatch();
  await load();
}
async function load(name = `track ${++tracks}.wav`, path: string | null = null): Promise<void> {
  await st().loadFile(new ArrayBuffer(8), name, path);
  b.tick(5000);
}
const file = (name: string, code: number): File => new File([new Uint8Array([code, 0, 0, 0])], name);
const names = () => st().houseSound.songs.map((s: HouseSong) => s.name);
const three = () => st().addHouseSongs([file('one.wav', 20), file('two.wav', 21), file('three.wav', 22)]);
const chain = () => b.engine.__params;

test('the house comes back with the settings, checked', () => {
  assert.equal(st().houseSound.name, 'jamware');
  assert.deepEqual(names(), ['kept.wav']);
  assert.equal(st().houseSound.songs[0].lufs, -9.7);
  assert.equal(st().houseEvery, false, 'a switch that is not on or off is off');
});

test('releases are measured one after another, and what is no use is skipped and said', async () => {
  await fresh();
  const seen: string[] = [];
  const stop = b.useStore.subscribe((s: any) => {
    if (s.houseReading) seen.push(`${s.houseReading.done + 1}/${s.houseReading.total} ${s.houseReading.name}`);
  });
  b.files.set('C:\\out\\one.wav', new Uint8Array([20]).buffer);
  b.files.set('C:\\out\\bad.wav', new Uint8Array([DAMAGED]).buffer);
  b.files.set('C:\\out\\mute.wav', new Uint8Array([SILENT]).buffer);
  b.files.set('C:\\out\\two.wav', new Uint8Array([21]).buffer);
  b.bridge.pickFiles = async () => ['one', 'bad', 'mute', 'gone', 'two'].map((n) => ({ name: `${n}.wav`, path: `C:\\out\\${n}.wav` }));
  await st().addHouseSongs();
  stop();
  assert.deepEqual(names(), ['one.wav', 'two.wav']);
  assert.deepEqual([...new Set(seen)], ['1/5 one.wav', '2/5 bad.wav', '3/5 mute.wav', '4/5 gone.wav', '5/5 two.wav']);
  assert.equal(st().houseReading, null);
  assert.deepEqual(b.toasts().slice(-3), [
    '[run] 2 songs added to your releases.',
    '[fault] Can’t read bad.wav and 1 more. They were left out.',
    '[warn] There is nothing to measure in mute.wav. It was left out.',
  ]);
  // Numbers and a name: no audio, no path.
  assert.deepEqual(Object.keys(st().houseSound.songs[0]).sort(), ['bands', 'lufs', 'name', 'sideRatioDb']);

  // The same files again add nothing; a new mix under an old name does.
  await st().addHouseSongs();
  assert.equal(names().length, 2);
  assert.ok(b.toasts().includes('[info] 2 songs are in your releases already.'));
  await st().addHouseSongs([file('one.wav', 22)]);
  assert.deepEqual(names(), ['one.wav', 'two.wav', 'one.wav']);
  b.bridge.pickFiles = async () => null;
  await st().addHouseSongs();
  assert.equal(names().length, 3, 'a picker closed without a choice changes nothing');
  st().removeHouseSong(st().houseSound.songs[0]);
  assert.deepEqual(names(), ['two.wav', 'one.wav']);
});

test('a house holds twenty-four, and says what it left out', async () => {
  await fresh();
  b.useStore.setState({ houseSound: { name: HOUSE_NAME, songs: Array.from({ length: HOUSE_MAX - 1 }, (_, i) => song(`${i}.wav`)) } });
  await three();
  assert.equal(names().length, HOUSE_MAX);
  assert.equal(names().at(-1), 'one.wav');
  assert.equal(b.toasts().at(-1), '[warn] 1 song added to your releases. 2 were left out: there is room for 24 songs.');
});

test('releases dropped while others are read join the run; a stop keeps what is in', async () => {
  await fresh();
  const run = three();
  await settled(() => st().houseReading?.done === 1);
  void st().addHouseSongs([file('four.wav', 20)]);
  assert.equal(st().houseReading.total, 4);
  await run;
  assert.deepEqual(names(), ['one.wav', 'two.wav', 'three.wav', 'four.wav']);

  b.useStore.setState({ houseSound: { name: HOUSE_NAME, songs: [] } });
  const second = three();
  await settled(() => names().length === 1);
  st().stopHouseReading();
  assert.equal(st().houseReading, null);
  await second;
  await sleep(20);
  assert.deepEqual(names(), ['one.wav'], 'nothing lands after a stop');
  await st().addHouseSongs([file('five.wav', 22)]);
  assert.deepEqual(names(), ['one.wav', 'five.wav'], 'and the next run is a clean one');
});

test('Use this sound fits the song to your releases: curve, loudness and width as one step', async () => {
  await fresh();
  await three();
  st().nameHouse('  Jamware ');
  assert.equal(st().houseSound.name, 'Jamware');
  st().setMacro('tone', 0.3);
  b.tick(1000);
  const depth = st().undoDepth;
  st().go('match');
  await st().applyHouse();
  const want = houseFit(st().houseSound.songs, { bands: [...new Float32Array(HEARD[30].bands)], sideRatioDb: -14 })!;
  assert.deepEqual(st().matchEqGains, want.deltaGains);
  assert.ok(gainAt(want, 63) > 1.5, 'the thin low end comes up');
  assert.equal(st().targetLufs, -10);
  assert.equal(st().macros.width, want.suggestedWidth);
  assert.ok(want.suggestedWidth > 1);
  assert.equal(st().macros.tone, 0.3);
  assert.equal(st().place, 'match', 'you stay where you were');
  assert.equal(st().undoDepth, depth + 1);
  assert.deepEqual(chain().matchEqGains, want.deltaGains, 'the audio has it');
  assert.ok(!b.toasts().some((t) => t.includes('Matched to')), 'the tab you are on shows it by itself');
  st().undo();
  assert.deepEqual(st().matchEqGains, []);
  assert.equal(st().targetLufs, -14);
  assert.equal(st().macros.width, 1);
  st().redo();
  assert.deepEqual(b.mod.matchOrigin(st().matchEqGains), { kind: 'house', name: 'Jamware' }, 'and it still knows where it came from');
});

test('a house of one release and that release as the reference: the same console', async () => {
  await fresh();
  await st().loadReference(file('two.wav', 21));
  st().applyMatch();
  const asReference = { gains: st().matchEqGains, target: st().targetLufs, width: st().macros.width };
  await fresh();
  await st().addHouseSongs([file('two.wav', 21)]);
  await st().applyHouse();
  assert.deepEqual({ gains: st().matchEqGains, target: st().targetLufs, width: st().macros.width }, asReference);
});

test('Match a song opens on the side with something in it', async () => {
  await fresh();
  /** Left on the other side, and come back to. */
  const again = () => { st().setMatchMode('track'); st().go('start'); st().go('match'); };
  st().go('match');
  assert.equal(st().matchMode, 'track');
  await three();
  assert.equal(st().matchMode, 'house', 'what was added is what shows');
  again();
  assert.equal(st().matchMode, 'house');
  await settled(() => st().srcProfile !== null);
  // Both filled: the side the curve in the chain came from, else where it was left.
  await st().loadReference(file('ref.wav', 22));
  again();
  assert.equal(st().matchMode, 'track');
  await st().applyHouse();
  again();
  assert.equal(st().matchMode, 'house');
  st().go('start');
});

test('a new song is measured for your releases when they are looked at again', async () => {
  await fresh();
  await three();
  st().go('match');
  await settled(() => st().srcProfile !== null);
  const before = st().srcProfile;
  await load('under.wav');
  assert.deepEqual([st().place, st().srcProfile], ['start', null], 'what was measured went with the song before it');
  st().go('match');
  assert.equal(st().matchMode, 'house');
  await settled(() => st().srcProfile !== null);
  assert.notStrictEqual(st().srcProfile, before);
  assert.deepEqual(st().matchEqGains, [], 'shown, not applied');
  st().go('start');
});

test('every new song: the next one takes its own curve by itself, one undo away', async () => {
  await fresh();
  await three();
  await load();
  await sleep(20);
  assert.deepEqual(st().matchEqGains, [], 'off, nothing happens by itself');
  st().setHouseEvery(true);
  st().setMacro('width', 1.1);
  await load('next.wav');
  await settled(() => st().matchEqGains.length > 0);
  const want = houseFit(st().houseSound.songs, st().srcProfile)!;
  assert.deepEqual(st().matchEqGains, want.deltaGains);
  assert.deepEqual(chain().matchEqGains, want.deltaGains);
  assert.equal(st().targetLufs, -14, 'the loudness stays the console\'s');
  assert.equal(st().macros.width, 1.1, 'and so does the width');
  assert.equal(b.toasts().at(-1), '[run] Matched to your releases. Ctrl+Z takes it off.');
  assert.equal(st().undoDepth, 1);
  st().undo();
  assert.deepEqual(st().matchEqGains, []);
  assert.deepEqual(chain().matchEqGains, []);
  assert.equal(st().macros.width, 1.1);
});

test('every new song: what got there first is left alone, and so is a song that has gone', async () => {
  await fresh();
  await three();
  st().setHouseEvery(true);
  const quick = [1, 0, 0, 0, 0, 0, 0, 0, 0, -1];
  await st().loadFile(new ArrayBuffer(8), 'quick.wav');
  b.useStore.setState({ matchEqGains: quick });
  await sleep(20);
  assert.deepEqual(st().matchEqGains, quick);

  // Two in a row: the first one's measure comes back to a track that isn't there.
  const profile = b.engine.requestSourceProfile;
  b.engine.requestSourceProfile = async () => { await sleep(30); return profile(); };
  await st().loadFile(new ArrayBuffer(8), 'first.wav');
  b.engine.requestSourceProfile = async () => { await sleep(5); return { bands: new Float32Array(HEARD[31].bands), lufs: -13, sideRatioDb: -9 }; };
  await st().loadFile(new ArrayBuffer(8), 'second.wav');
  await sleep(60);
  b.engine.requestSourceProfile = profile;
  assert.deepEqual(st().matchEqGains, houseFit(st().houseSound.songs, { bands: [...new Float32Array(HEARD[31].bands)], sideRatioDb: -9 })!.deltaGains);
  assert.equal(st().undoDepth, 1, 'fitted once');

  // A track that can't be measured says so and starts as it is.
  b.engine.requestSourceProfile = async () => { throw new Error('no worker'); };
  await load('odd.wav');
  await sleep(10);
  b.engine.requestSourceProfile = profile;
  assert.deepEqual(st().matchEqGains, []);
  assert.ok(b.toasts().includes('[warn] This song couldn’t be measured, so it wasn’t matched to your releases.'));
});

test('a reference that was applied re-fits to the next track, unless the house takes every one', async () => {
  await fresh();
  await st().loadReference(file('ref.wav', 21));
  st().applyMatch();
  const curve = st().matchEqGains;
  await load();
  await settled(() => st().matchEqGains.length > 0);
  assert.deepEqual(st().matchEqGains, curve, 'as it always did');
  assert.equal(b.mod.matchOrigin(st().matchEqGains).kind, 'track');

  // The house's own curve belongs to the track it was applied to.
  await three();
  await st().applyHouse();
  await load();
  await sleep(20);
  assert.deepEqual(st().matchEqGains, [], 'the reference does not slip in for it');

  st().applyMatch();
  st().setHouseEvery(true);
  await load();
  await settled(() => st().matchEqGains.length > 0);
  assert.equal(b.mod.matchOrigin(st().matchEqGains).kind, 'house');
  assert.equal(st().matchRef.name, 'ref.wav', 'the reference stays loaded');
});

test('a project comes as it was saved, whatever the switch says', async () => {
  await fresh();
  await three();
  await load('song.wav', 'C:\\out\\song.wav');
  st().setBalance(1);
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\out\\song.jmaster'; };
  await st().saveProject();
  delete b.bridge.saveProjectFile;
  assert.equal(JSON.parse(saved).console.balanceDb, 1);
  assert.ok(!/one\.wav|houseSound|Your releases/.test(saved), 'the house stays out of it');

  st().setHouseEvery(true);
  b.files.set('C:\\out\\song.wav', new Uint8Array(8).buffer);
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'song.jmaster');
  await sleep(20);
  assert.equal(st().source.name, 'song.wav');
  assert.equal(st().balanceDb, 1);
  assert.deepEqual(st().matchEqGains, [], 'it was saved without a curve');
  assert.equal(st().undoDepth, 0);

  // Its audio has moved: it waits for its track, which is still the project's.
  b.files.delete('C:\\out\\song.wav');
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'song.jmaster');
  await load('song.wav');
  await sleep(20);
  assert.equal(st().balanceDb, 1);
  assert.deepEqual(st().matchEqGains, []);
  // The next track is not.
  await load('other.wav');
  await settled(() => st().matchEqGains.length > 0);
});

test('several songs: each is fitted by its own measure; the open one stays as you have it once you have worked on it', async () => {
  await fresh();
  await three();
  await load('here.wav', 'C:\\q\\here.wav');
  for (const [n, code] of [['here.wav', 30], ['thin.wav', 30], ['dull.wav', 31]] as const) b.files.set(`C:\\q\\${n}`, new Uint8Array([code]).buffer);
  b.bridge.pickFiles = async () => ['here.wav', 'thin.wav', 'dull.wav'].map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  await st().addBatchFiles();
  st().setBatchSuits(false);
  const notes = () => st().batchItems.map((it: any) => b.mod.houseNote(st(), it));
  assert.deepEqual(notes(), [null, null, null]);
  st().setHouseEvery(true);
  assert.equal(b.mod.houseNote(st(), { id: 999, name: 'x', status: 'pending', pct: 0, phase: '' }), 'waits', 'until its scan is in');
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  assert.deepEqual(notes(), ['fitted', 'fitted', 'fitted'], 'nobody has: it is one of them');
  b.renders.length = 0;
  await st().startBatch();
  const songs = st().houseSound.songs;
  const own = (code: number) => houseFit(songs, { bands: [...new Float32Array(HEARD[code].bands)], sideRatioDb: HEARD[code].sideRatioDb })!.deltaGains;
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [own(30), own(30), own(31)]);
  assert.notDeepEqual(own(30), own(31));
  assert.ok(b.renders.every((r) => r.params.targetLufs === -14 && r.params.width === 1), 'loudness and width stay the console\'s');

  // Mastered before their scan came round: diagnosed on the way, and fitted.
  st().clearBatch();
  b.renders.length = 0;
  const added = st().addBatchFiles();
  const run = added.then(() => st().startBatch());
  await run;
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [own(30), own(30), own(31)]);

  // Worked on, the loaded track goes out with the curve on the console, or without.
  b.tick(5000);
  st().setBalance(0.5);
  assert.deepEqual(notes(), [null, 'fitted', 'fitted']);
  b.renders.length = 0;
  await st().startBatch();
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [[], own(30), own(31)]);
  await st().applyHouse();
  assert.equal(notes()[0], 'fitted');
  st().setHouseEvery(false);
  assert.deepEqual(notes(), ['fitted', null, null]);
  b.renders.length = 0;
  await st().startBatch();
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [st().matchEqGains, [], []]);
});

test('whose curve it is, is known from what it does once the app was started again', async () => {
  await fresh();
  await three();
  b.files.set('C:\\q\\here.wav', new Uint8Array([30]).buffer);
  b.bridge.pickFiles = async () => [{ name: 'here.wav', path: 'C:\\q\\here.wav' }];
  const note = () => b.mod.houseNote(st(), st().batchItems[0]);
  /** Saved with the song in the list, and opened by a new run of the app, which knows no curve by its numbers. */
  const again = async () => {
    let saved = '';
    b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
    await st().saveProject();
    delete b.bridge.saveProjectFile;
    const proj = JSON.parse(saved);
    proj.console.matchEqGains = proj.console.matchEqGains.map((g: number) => g + 1e-9);
    await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
    assert.equal(b.mod.matchOrigin(st().matchEqGains), null);
    await settled(() => st().batchItems.every((it: any) => it.scanned));
  };
  await load('here.wav', 'C:\\q\\here.wav');
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  await st().applyHouse();
  assert.equal(note(), 'fitted');
  await again();
  assert.ok(st().matchEqGains.length > 0);
  assert.equal(note(), 'fitted');
  // Your releases have changed since: it is a curve from what they were.
  for (const s of st().houseSound.songs.slice(1)) st().removeHouseSong(s);
  assert.equal(st().houseSound.songs.length, 1);
  assert.equal(note(), null);
  // One reference song's curve is no curve from your releases.
  await three();
  await st().loadReference(file('ref.wav', 22));
  st().applyMatch();
  assert.equal(note(), null);
  await again();
  assert.ok(st().matchEqGains.length > 0);
  assert.equal(note(), null);
  st().clearMatch();
  await again();
  assert.equal(note(), null, 'nor is none');
});

test('the next song that a reference still loaded was matched to keeps that curve in a list', async () => {
  await fresh();
  await three();
  await st().loadReference(file('ref.wav', 21));
  st().applyMatch();
  await load('here.wav', 'C:\\q\\here.wav');
  await settled(() => st().matchEqGains.length > 0);
  for (const n of ['here.wav', 'thin.wav']) b.files.set(`C:\\q\\${n}`, new Uint8Array([30]).buffer);
  b.bridge.pickFiles = async () => ['here.wav', 'thin.wav'].map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  assert.equal(b.mod.worked(st()), 'no', 'nobody has touched it');
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\q\\p.jmaster'; };
  await st().saveProject();
  for (const when of ['now', 'and from its project']) {
    // Also while every new song is matched to your own: this one has its curve already.
    for (const every of [false, true]) {
      b.useStore.setState({ houseEvery: every });
      b.renders.length = 0;
      await st().startBatch();
      assert.deepEqual(b.renders[0].params.matchEqGains, st().matchEqGains, when);
      assert.ok(st().matchEqGains.length > 0);
    }
    // Which song a curve was fitted to is known only until the app closes.
    const proj = JSON.parse(saved);
    proj.console.matchEqGains = proj.console.matchEqGains.map((g: number) => g + 1e-9);
    await st().loadFile(new TextEncoder().encode(JSON.stringify(proj)).buffer, 'p.jmaster', null);
    await settled(() => st().batchItems.every((it: any) => it.scanned));
  }
});

test('a reference’s curve that comes after a list was started stays off the song that is going out in it', async () => {
  await fresh();
  await st().loadReference(file('ref.wav', 21));
  st().applyMatch();
  for (const n of ['here.wav', 'thin.wav']) b.files.set(`C:\\q\\${n}`, new Uint8Array([30]).buffer);
  b.bridge.pickFiles = async () => ['here.wav', 'thin.wav'].map((n) => ({ name: n, path: `C:\\q\\${n}` }));
  await st().addBatchFiles();
  await settled(() => st().batchItems.every((it: any) => it.scanned));
  // The new song is measured while the first one in the list renders.
  const { requestSourceProfile, renderBuffers } = b.engine;
  b.engine.requestSourceProfile = async () => { await settled(() => st().batchRunning); return requestSourceProfile(); };
  b.engine.renderBuffers = async (...a: any[]) => { await sleep(20); return renderBuffers(...a); };
  st().moveBatchItem(st().batchItems[0].id, 1);
  await load('here.wav', 'C:\\q\\here.wav');
  b.renders.length = 0;
  await st().startBatch();
  assert.deepEqual(b.renders.map((r) => r.params.matchEqGains), [[], []], 'both as the list has them');
  assert.deepEqual(st().matchEqGains, [], 'and the console shows what went out');
  assert.ok(b.toasts().includes('[warn] The list of songs is still being mastered, so this song wasn’t matched to ref.wav.'), b.toasts().join(' | '));
  assert.ok(st().matchRef.deltaGains.length > 0, 'the reference is ready for it all the same');
  Object.assign(b.engine, { requestSourceProfile, renderBuffers });
});

test('the house is written with the settings and reads back the same', async () => {
  await fresh();
  await three();
  st().nameHouse('jamware');
  st().setHouseEvery(true);
  b.flush();
  const saved = JSON.parse(b.mem.get('jmaster-settings')!).state;
  assert.equal(saved.houseEvery, true);
  assert.deepEqual(cleanHouse(saved.houseSound), st().houseSound);
  for (const k of ['srcProfile', 'matchMode', 'houseReading', 'matchRef', 'matchEqGains']) assert.ok(!(k in saved), `${k} is not a setting`);
});

test('the report names the house a curve came from, by the name it has now', async () => {
  await fresh();
  await three();
  await st().applyHouse();
  st().nameHouse('jamware');
  const result = {
    stats: {
      integratedLufs: -10, truePeakDb: -1, samplePeakDb: -1.2, appliedGainDb: 6, limiterMaxGrDb: 2, durationSec: 200,
      sampleRate: 48000, bitDepth: 24, format: 'wav', bytes: 1000, targetReached: true, targetLufs: -10, ceilingDb: -1,
    },
  };
  const html = b.mod.reportHtml(result, 'x.wav', 'X');
  assert.ok(html.includes('Matched to jamware'));
  assert.ok(!html.includes('one.wav'), 'and none of the songs in it');
  await st().loadReference(file('ref.wav', 21));
  st().applyMatch();
  assert.ok(b.mod.reportHtml(result, 'x.wav', 'X').includes('Matched to a reference song'));
});
