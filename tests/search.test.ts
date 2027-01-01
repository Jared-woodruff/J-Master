// The search: whatever somebody types who has never used J-Master leads
// somewhere, and so does every name a thing had before 3.4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './lib/store-harness';

const b = await boot();
const st = () => b.useStore.getState();
const { commands, search } = await import('../src/lib/commands');
const { PLACES } = await import('../src/lib/places');

await st().loadFile(new ArrayBuffer(8), 'a.wav', null);
b.useStore.setState({ tempo: { bpm: 110, beatOffsetSec: 0, confidence: 0.8, sections: [], curve: null, drift: null, measures: null } });
const find = (query: string): string[] => search(commands(st()), query).map((c: any) => c.label);

test('everyday words find the place for it', () => {
  const said: Record<string, string> = {
    'louder': 'Loudness', 'make it louder': 'Loudness', 'too quiet': 'Loudness', 'volume': 'Loudness', 'normalize': 'Loudness', 'LUFS': 'Loudness',
    'spotify': 'Spotify', 'too loud on spotify': 'As on Spotify',
    'chorus': 'Part by part', 'make the chorus louder': 'Part by part',
    'fade out': 'Start and end', 'trim': 'Start and end', 'cut the silence': 'Start and end',
    'vocals': 'Vocals, drums, bass', 'remove vocals': 'Vocals, drums, bass', 'turn the singer up': 'Vocals, drums, bass', 'singing': 'Vocals, drums, bass',
    'karaoke': 'Vocals, drums, bass', 'drums': 'Vocals, drums, bass',
    'warmer': 'Style', 'wider': 'Style', 'brighter': 'Style', 'punchier': 'Style', 'genre': 'Style', 'rock': 'Rock',
    'more bass': 'Equaliser', 'treble': 'Equaliser', 'muddy': 'Equaliser', 'it sounds dull': 'Equaliser', 'eq': 'Equaliser',
    'fix': 'Problems', 'what is wrong': 'Problems', 'harsh': 'Problems',
    'sound like another artist': 'Match a song', 'reference track': 'Match a song',
    'mp3': 'Audio file', 'cover art': 'Audio file', 'title': 'Audio file', 'download': 'Audio file', 'export': 'Audio file',
    'youtube video': 'Video', 'tiktok': 'Video', 'make a reel': 'Video', 'shorts': 'Video', 'mp4': 'Video', 'visualizer': 'Video',
    'auto': 'Master it for me', 'mastering': 'Master it for me', 'new song': 'Open a song or project…',
    'original': 'Before: the song as it came', 'phone': 'Mono, like a phone speaker', 'metronome': 'A click on every beat',
    'best version': 'Compare versions…', 'folder of songs': 'Several songs…', 'album': 'Put an album together…',
    'dark mode': 'Dark', 'shortcuts': 'Keyboard shortcuts', 'update': 'Check for updates now',
  };
  const wrong = Object.entries(said).map(([typed, label]) => [typed, label, find(typed).slice(0, 3)] as const).filter(([, label, got]) => got[0] !== label);
  assert.deepEqual(wrong, []);
});

test('what things were called before 3.4 still finds them', () => {
  const old: Record<string, string> = {
    'AUTO': 'Master it for me', 'DIAG': 'Problems', 'RIDE': 'Part by part', 'SIT IN': 'Vocals, drums, bass', 'LANES': 'Vocals, drums, bass',
    'TAKES': 'Compare versions…', 'BATCH': 'Several songs…', 'PRESETS': 'Style', 'TARGET': 'Loudness', 'CEILING': 'Loudness',
    'MATCH EQ': 'Match a song', 'HOUSE SOUND': 'Your own releases…', 'DE-SHIMMER': 'Remove shimmer', 'NORM': 'As loud as the master is', 'GRID': 'Bars and beats',
  };
  assert.deepEqual(Object.entries(old).map(([typed]) => [typed, find(typed)[0]]), Object.entries(old));
});

test('half a match is better than none, and nonsense finds nothing', () => {
  assert.equal(find('please turn on the mp3 thingy')[0], 'Audio file');
  assert.deepEqual(find('qwxz'), []);
  assert.deepEqual(find('   '), commands(st()).map((c: any) => c.label), 'nothing typed: everything there is');
  assert.ok(find('the').length > 0, 'a filler by itself is looked for like any word');
});

test('every place of the app can be found by its own name', () => {
  const names = commands(st()).filter((c: any) => c.group === 'Go to').map((c: any) => c.label);
  assert.equal(names.length, PLACES.length);
  for (const n of names) assert.equal(find(n)[0], n);
});

test('“Undo everything” is there once there is something to undo', async () => {
  assert.ok(!commands(st()).some((c: any) => c.label === 'Undo everything'));
  await st().masterIt();
  assert.equal(find('undo everything')[0], 'Undo everything');
  assert.equal(find('start over')[0], 'Undo everything');
});
