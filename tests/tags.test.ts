// What a song's file says about itself: read from every kind of file there
// is, kept apart from what was typed, and never a reason for a song not to
// open.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readTags } from '../src/audio/tags';
import { buildId3v23 } from '../src/audio/id3';
import { buildFlacPicturePayload, encodeFlac } from '../src/audio/flac';
import { encodeWav } from '../src/audio/wav';
import { songAmong } from '../src/lib/desk';
import { fileFieldsOf, fromFileOf, metaWith, typedMeta } from '../src/state/from-file';
import { boot, type Booted } from './lib/store-harness';

const bytes = (...parts: (string | number[] | Uint8Array)[]): Uint8Array<ArrayBuffer> => {
  const all = parts.map((p) => (typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Uint8Array.from(p)));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
};
const utf8 = (s: string) => new TextEncoder().encode(s);
const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], le = (n: number) => be(n).reverse();
const safe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0], new Uint8Array(40).fill(9)), png = bytes([0x89], 'PNG\r\n', [26, 10], new Uint8Array(40).fill(7));
const SAID = { title: 'Señal nº 9', artist: 'Die Ärzte und 夜', album: 'Two Moons' };
const quiet = new Float32Array(4800);

test('what this app writes, it reads back', () => {
  const id3 = buildId3v23({ ...SAID, comment: 'not this', picture: { mime: 'image/jpeg', data: jpeg } });
  assert.deepEqual(readTags(bytes(id3, new Uint8Array(400)).buffer), { ...SAID, picture: { mime: 'image/jpeg', data: jpeg } });
  assert.deepEqual(readTags(encodeWav(quiet, quiet, 48000, 24, SAID as any)), SAID);
  assert.deepEqual(readTags(encodeFlac(quiet, quiet, 48000, 16, { TITLE: SAID.title, ARTIST: SAID.artist, ALBUM: SAID.album, COMMENT: 'not this' })), SAID);
});

test('ID3 of every age: 2.2 to 2.4, all four alphabets, and zeros put in between', () => {
  const v2 = bytes('ID3', [2, 0, 0], safe(6 + 6 + 6 + 6 + jpeg.length), 'TT2', [0, 0, 6, 0], 'Night', 'PIC', [0, 0, 6 + jpeg.length], [0], 'JPG', [3, 0], jpeg);
  assert.deepEqual(readTags(v2.buffer), { title: 'Night', picture: { mime: 'image/jpeg', data: jpeg } });
  const frame4 = (id: string, how: number, ...body: (string | number[] | Uint8Array)[]) => { const b = bytes(...body); return bytes(id, safe(b.length), [0, how], b); };
  const v4 = (...frames: Uint8Array[]) => { const b = bytes(...frames); return bytes('ID3', [4, 0, 0], safe(b.length), b).buffer; };
  assert.deepEqual(readTags(v4(frame4('TIT2', 0, [3], utf8(SAID.title)), frame4('TPE1', 0, [2, 0, 0x41, 0, 0x42]), frame4('TALB', 2, [0], [0xff, 0, 0xe9]))),
    { title: SAID.title, artist: 'AB', album: 'ÿé' });
  // A back cover first, then the front one; and a frame that is locked.
  const pic = (kind: number, data: Uint8Array) => frame4('APIC', 0, [0], 'image/jpg', [0, kind], 'Back', [0], data);
  assert.deepEqual(readTags(v4(pic(4, jpeg), pic(3, png), frame4('TIT2', 4, [0], 'xxxx'))), { picture: { mime: 'image/png', data: png } });
});

test('tags that other programs write a little wrong', () => {
  // 2.4 with the zeros put in all through, and only the header saying so.
  const wide = bytes([1, 0xff, 0xfe], ...Array.from('Night', (c) => [c.charCodeAt(0), 0]));
  const stuffed = (b: Uint8Array) => Uint8Array.from([...b].flatMap((v, i, all) => (v === 0xff && (all[i + 1] === 0 || all[i + 1] >= 0xe0 || i + 1 === all.length) ? [v, 0] : [v])));
  const frame = (id: string, size: number[], b: Uint8Array) => bytes(id, size, [0, 0], b);
  const title = stuffed(wide), pic = stuffed(bytes([0], 'image/jpeg', [0, 3, 0], jpeg));
  const body = bytes(frame('TIT2', safe(title.length), title), frame('APIC', safe(pic.length), pic));
  assert.deepEqual(readTags(bytes('ID3', [4, 0, 0x80], safe(body.length), body).buffer), { title: 'Night', picture: { mime: 'image/jpeg', data: jpeg } });
  // 2.4 with the sizes of 2.3, which only differ from 128 on.
  const big = bytes(jpeg, new Uint8Array(300).fill(3)), art = bytes([0], 'image/jpeg', [0, 3, 0], big);
  const old = bytes(frame('APIC', be(art.length), art), frame('TIT2', be(6), bytes([3], 'Night')));
  assert.deepEqual(readTags(bytes('ID3', [4, 0, 0], safe(old.length), old).buffer), { title: 'Night', picture: { mime: 'image/jpeg', data: big } });
});

test('a cover in an Ogg file may run over many pages', () => {
  const big = bytes(jpeg, new Uint8Array(90000).fill(5));
  const picture = Buffer.from(buildFlacPicturePayload({ mime: 'image/jpeg', data: big, width: 9, height: 9 })).toString('base64');
  const comments = ['TITLE=' + SAID.title, 'artist=' + SAID.artist, 'METADATA_BLOCK_PICTURE=' + picture].map(utf8);
  const packet = bytes('OpusTags', le(3), 'enc', le(comments.length), ...comments.flatMap((c) => [le(c.length), c]));
  const page = (lacing: number[], body: Uint8Array) => bytes('OggS', new Uint8Array(10), le(77), le(0), le(0), [lacing.length], lacing, body);
  const pages = [page([19], bytes('OpusHead', new Uint8Array(11)))];
  for (let at = 0; at <= packet.length;) {
    const lacing: number[] = [], from = at;
    while (lacing.length < 255) { const n = Math.min(255, packet.length - at); lacing.push(n); at += n; if (n < 255) { at = Math.max(at, packet.length); break; } }
    pages.push(page(lacing, packet.subarray(from, at)));
    if (lacing.at(-1)! < 255) break;
  }
  assert.ok(pages.length > 2);
  assert.deepEqual(readTags(bytes(...pages, page([4], new Uint8Array(4))).buffer), { title: SAID.title, artist: SAID.artist, picture: { mime: 'image/jpeg', data: big } });
});

test('an M4A and an AIFF', () => {
  const box = (type: string, ...body: (string | number[] | Uint8Array)[]): Uint8Array => { const b = bytes(...body); return bytes(be(b.length + 8), type, b); };
  const say = (type: string, value: Uint8Array) => box(type, box('data', be(1), be(0), value));
  const m4a = bytes(box('ftyp', 'M4A ', be(0)), box('mdat', new Uint8Array(30)), box('moov', box('udta', box('meta', be(0), box('hdlr', new Uint8Array(25)),
    box('ilst', say('\u00a9nam', utf8(SAID.title)), say('\u00a9ART', utf8(SAID.artist)), say('covr', png))))));
  assert.deepEqual(readTags(m4a.buffer), { title: SAID.title, artist: SAID.artist, picture: { mime: 'image/png', data: png } });
  assert.deepEqual(readTags(bytes('FORM', be(40), 'AIFF', 'NAME', be(5), 'Night', [0], 'AUTH', be(2), 'Me').buffer), { title: 'Night', artist: 'Me' });
});

test('a damaged file never stops a song from opening', () => {
  const whole = [bytes(buildId3v23({ ...SAID, picture: { mime: 'image/jpeg', data: jpeg } })), new Uint8Array(encodeFlac(quiet, quiet, 48000, 16, { TITLE: 'x' })), new Uint8Array(encodeWav(quiet, quiet, 48000, 16, SAID as any))];
  let seed = 11;
  const any = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (const w of whole) for (let k = 0; k < 400; k++) {
    const b = w.slice(0, any(w.length));
    for (let i = 0; i < 12 && b.length > 0; i++) b[any(Math.min(b.length, 300))] = any(256);
    assert.equal(typeof readTags(b.buffer), 'object');
  }
  assert.deepEqual(readTags(new ArrayBuffer(0)), {});
  assert.deepEqual(readTags(bytes('RIFF', le(8), 'WAVE', 'LIST', le(20), 'INFO', 'INAM', le(4), '   ', [0]).buffer), {}, 'an empty name is none');
});

test('which file is the song and which are its stems', () => {
  assert.equal(songAmong(['Bass.wav', 'Drums.wav', 'Night Bus.wav', 'Vocals.wav']), 2);
  assert.equal(songAmong(['Night Bus (Bass).wav', 'Night Bus (Drums).wav', 'Night Bus.wav']), 2);
  assert.equal(songAmong(['Bassline Bully.wav', 'Bassline Bully Vocals.wav', 'Bassline Bully Drums.wav']), 0, 'even a title that sounds like a part');
  assert.equal(songAmong(['Vocals.wav', 'Drums.wav', 'Bass.wav']), -1);
  assert.equal(songAmong(['01 Opening.wav', '02 Drumline.wav', '03 The Long Way.wav']), -1);
  assert.equal(songAmong(['Night Bus.wav', 'Night Bus (Instrumental).wav']), -1, 'two versions of it');
  assert.equal(songAmong(['Night.wav', 'Nightfall.wav', 'Nightingale.wav']), -1);
});

const EMPTY = { artist: '', album: '', year: '2027' };
test('what was typed holds for every song; what a file said goes with it', () => {
  const one = metaWith(EMPTY, {}, SAID);
  assert.deepEqual(one, { meta: { artist: SAID.artist, album: SAID.album, year: '2027' }, fromFile: SAID });
  assert.deepEqual(typedMeta(one.meta, one.fromFile), EMPTY);
  assert.deepEqual(metaWith(one.meta, one.fromFile, {}), { meta: EMPTY, fromFile: { title: undefined } });
  const typed = { ...one.meta, artist: 'The Night Shift' };
  assert.deepEqual(metaWith(typed, one.fromFile, { artist: 'Somebody', album: 'B' }).meta, { artist: 'The Night Shift', album: 'B', year: '2027' });
  // The same name, but typed: it is not the file's, and stays.
  const same = metaWith({ ...EMPTY, artist: SAID.artist }, {}, SAID);
  assert.equal(metaWith(same.meta, same.fromFile, {}).meta.artist, SAID.artist);
  assert.deepEqual(fromFileOf(one.meta, fileFieldsOf(one.meta, one.fromFile)), { artist: SAID.artist, album: SAID.album });
  assert.deepEqual(fromFileOf(one.meta, 'artist'), {});
});

// ── in the store ──────────────────────────────────────────────────────
let b: Booted, names: any;
const st = () => b.useStore.getState();
const song = (tags: Record<string, unknown>) => bytes(buildId3v23(tags as any), new Uint8Array(64)).buffer;
before(async () => {
  b = await boot();
  names = await import('../src/lib/export-names');
});
const title = () => names.exportNames(st(), names.useTyped.getState()).title;

test('an opened song brings its title, artist and album, and takes them along when it goes', async () => {
  await st().loadFile(song(SAID), 'a1.mp3', 'C:\\m\\a1.mp3');
  assert.deepEqual([title(), st().meta.artist, st().meta.album], Object.values(SAID));
  b.flush();
  assert.equal(JSON.parse(b.mem.get('jmaster-settings')!).state.meta.artist, '', 'only what was typed is kept for next time');
  b.useStore.setState({ coverArt: { mime: 'image/jpeg', data: jpeg, width: 1, height: 1, name: 'x', ofFile: true } });
  await st().loadFile(song({}), 'Night Bus.mp3', 'C:\\m\\Night Bus.mp3');
  assert.deepEqual([title(), st().meta.artist, st().meta.album, st().coverArt], ['Night Bus', '', '', null]);
  st().setMeta('artist', 'The Night Shift');
  b.useStore.setState({ coverArt: { mime: 'image/jpeg', data: jpeg, width: 1, height: 1, name: 'mine.jpg' } });
  await st().loadFile(song(SAID), 'a1.mp3', 'C:\\m\\a1.mp3');
  assert.deepEqual([title(), st().meta.artist, st().meta.album, st().coverArt.name], [SAID.title, 'The Night Shift', SAID.album, 'mine.jpg']);
  names.typeName({ title: 'My own' });
  assert.equal(title(), 'My own');
});

test('the cover in the file, and one that is chosen', async () => {
  const g = globalThis as any, made = g.document.createElement, waiting: (() => void)[] = [];
  let slow = false, broken = false;
  g.createImageBitmap = async () => { if (slow) await new Promise<void>((go) => waiting.push(go)); if (broken) throw new Error('no picture'); return { width: 10, height: 10, close() { /* gone */ } }; };
  g.document.createElement = () => ({ getContext: () => ({ fillRect() { /* paper */ }, drawImage() { /* ink */ } }), toBlob: (go: (b: Blob) => void) => go(new Blob([jpeg as Uint8Array<ArrayBuffer>])) });
  const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((go) => setImmediate(go)); };
  const art = song({ picture: { mime: 'image/jpeg', data: jpeg } }), mine = Object.assign(new Blob(['x']), { name: 'mine.jpg' });
  const cover = () => st().coverArt && [st().coverArt.name, !!st().coverArt.ofFile];
  st().clearCover();
  await st().loadFile(art, 'a.mp3', 'C:\\m\\a.mp3');
  await settled();
  assert.deepEqual(cover(), ['The cover in the song’s file', true]);
  await st().loadFile(song({}), 'b.mp3', 'C:\\m\\b.mp3');
  assert.equal(cover(), null);
  // A folder's picture goes with its song; one that was chosen is for every song.
  await st().setCoverFromFile(mine, true);
  await st().loadFile(song({}), 'c.mp3', 'C:\\m\\c.mp3');
  assert.equal(cover(), null);
  await st().setCoverFromFile(mine);
  await st().loadFile(art, 'a.mp3', 'C:\\m\\a.mp3');
  await settled();
  assert.deepEqual(cover(), ['mine.jpg', false]);
  st().clearCover();
  // One that takes its time: not for the next song, not over one chosen meanwhile, but typing does not lose it.
  slow = true;
  const late = async () => { slow = false; waiting.splice(0).forEach((go) => go()); await settled(); };
  await st().loadFile(art, 'a.mp3', 'C:\\m\\a.mp3');
  await st().loadFile(song({}), 'b.mp3', 'C:\\m\\b.mp3');
  await late();
  assert.equal(cover(), null);
  slow = true;
  await st().loadFile(art, 'a.mp3', 'C:\\m\\a.mp3');
  slow = false;
  await st().setCoverFromFile(mine);
  await late();
  assert.deepEqual(cover(), ['mine.jpg', false]);
  st().clearCover();
  slow = true;
  await st().loadFile(art, 'a.mp3', 'C:\\m\\a.mp3');
  st().setMeta('album', 'Typed');
  await late();
  assert.deepEqual(cover(), ['The cover in the song’s file', true]);
  st().setMeta('album', '');
  st().clearCover();
  // One that was dropped with a song is not put on another, opened while it was being read.
  const said = () => st().toasts.map((t: any) => t.text).filter((x: string) => /cover|picture/i.test(x));
  const two = Object.assign(new Blob(['y']), { name: 'two.jpg' });
  st().toasts.forEach((t: any) => st().dismissToast(t.id));
  slow = true;
  await st().loadFile(song({}), 'a.mp3', 'C:\\m\\a.mp3');
  let read = st().setCoverFromFile(mine, true);
  await st().loadFile(song({}), 'b.mp3', 'C:\\m\\b.mp3');
  await late();
  await read;
  assert.deepEqual([cover(), said()], [null, []]);
  // (Nor is it mentioned there when it can't be read.)
  for (const gone of [true, false]) {
    slow = broken = true;
    read = st().setCoverFromFile(mine, true);
    if (gone) await st().loadFile(song({}), 'a.mp3', 'C:\\m\\a.mp3');
    await late();
    await read;
    broken = false;
    assert.deepEqual([cover(), said().length], [null, gone ? 0 : 1]);
  }
  // One that is chosen is for every song, so it is still wanted then.
  slow = true;
  read = st().setCoverFromFile(mine);
  await st().loadFile(song({}), 'b.mp3', 'C:\\m\\b.mp3');
  await late();
  await read;
  assert.deepEqual(cover(), ['mine.jpg', false]);
  st().clearCover();
  // Of two that are chosen, the last one counts, however long the first takes; and none comes back after it was taken off.
  slow = true;
  read = st().setCoverFromFile(mine);
  slow = false;
  await st().setCoverFromFile(two);
  await late();
  await read;
  assert.deepEqual(cover(), ['two.jpg', false]);
  slow = true;
  read = st().setCoverFromFile(mine);
  st().clearCover();
  await late();
  await read;
  assert.equal(cover(), null);
  // A project has its own, or none.
  slow = true;
  read = st().setCoverFromFile(mine);
  await st().loadFile(new TextEncoder().encode(JSON.stringify({ app: 'J-Master' })).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  await late();
  await read;
  assert.equal(cover(), null);
  g.document.createElement = made;
  delete g.createImageBitmap;
  await st().loadFile(song(SAID), 'a1.mp3', 'C:\\m\\a1.mp3');
});

test('typed is typed, also when the file says the very same', async () => {
  st().setMeta('artist', '');
  await st().loadFile(song({ artist: 'Jamware', album: 'One' }), 'a1.mp3', 'C:\\m\\a1.mp3');
  st().setMeta('artist', 'Jamwar');
  st().setMeta('artist', 'Jamware');
  assert.equal(typedMeta(st().meta, st().fromFile).artist, 'Jamware', 'the field for all of them keeps it');
  await st().loadFile(song({}), 'b.mp3', 'C:\\m\\b.mp3');
  assert.deepEqual([st().meta.artist, st().meta.album], ['Jamware', '']);
  st().setMeta('artist', 'The Night Shift');
  await st().loadFile(song(SAID), 'a1.mp3', 'C:\\m\\a1.mp3');
});

test('a project keeps its details, and knows which of them were the file’s', async () => {
  let saved = '';
  b.bridge.saveProjectFile = async (_n: string, json: string) => { saved = json; return 'C:\\m\\p.jmaster'; };
  b.files.set('C:\\m\\a1.mp3', song({ ...SAID, album: 'Another by now' }));
  b.useStore.setState({ coverArt: { mime: 'image/jpeg', data: jpeg, width: 1, height: 1, name: 'x', ofFile: true } });
  await st().saveProject();
  await st().loadFile(song({ artist: 'Else' }), 'b.mp3', 'C:\\m\\b.mp3');
  await st().loadFile(new TextEncoder().encode(saved).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  assert.deepEqual([st().meta.artist, st().meta.album, st().fromFile.artist, st().fromFile.album, st().fromFile.title], ['The Night Shift', SAID.album, undefined, SAID.album, SAID.title]);
  assert.equal(st().coverArt.ofFile, true);
  await st().loadFile(song({}), 'c.mp3', 'C:\\m\\c.mp3');
  assert.deepEqual([st().meta.artist, st().meta.album, st().coverArt], ['The Night Shift', '', null]);
  // One saved before there was any of this: all of it counts as typed.
  const old = JSON.parse(saved);
  delete old.fromFile;
  await st().loadFile(new TextEncoder().encode(JSON.stringify(old)).buffer, 'p.jmaster', 'C:\\m\\p.jmaster');
  await st().loadFile(song({ album: 'New' }), 'c.mp3', 'C:\\m\\c.mp3');
  assert.equal(st().meta.album, SAID.album);
  delete b.bridge.saveProjectFile;
});

test('in a list, every song has what its own file says, under what was typed for all', async () => {
  st().setMeta('artist', '');
  st().setMeta('album', '');
  b.useStore.setState({ coverArt: null });
  await st().loadFile(song(SAID), 'a1.mp3', 'C:\\m\\a1.mp3');
  const files: Record<string, any> = { 'one.mp3': { title: 'First', artist: 'Alice' }, 'two.mp3': {}, 'a1.mp3': SAID };
  for (const [name, tags] of Object.entries(files)) b.files.set(`C:\\m\\${name}`, song(tags));
  b.bridge.pickFiles = async () => Object.keys(files).map((name) => ({ name, path: `C:\\m\\${name}` }));
  await st().addBatchFiles();
  for (let i = 0; i < 400 && st().batchItems.some((x: any) => x.lufs === undefined); i++) await new Promise((r) => setTimeout(r, 2));
  b.useStore.setState({ batchDir: 'C:\\out' });
  b.renders.length = 0;
  await st().startBatch();
  const said = () => b.renders.map((r) => [r.encode.tags.title, r.encode.tags.artist, r.encode.tags.album]);
  assert.deepEqual(said(), [['First', 'Alice', undefined], ['two', undefined, undefined], Object.values(SAID)]);
  st().setMeta('artist', 'Various');
  b.renders.length = 0;
  b.useStore.setState((s: any) => ({ batchItems: s.batchItems.map((x: any) => ({ ...x, status: 'pending' })) }));
  await st().startBatch();
  assert.deepEqual(said().map((x) => x[1]), ['Various', 'Various', 'Various']);
});
