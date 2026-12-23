// The songs behind the README's pictures, all of them out of one demo track
// (scripts/make-demo-song.mjs): with a singer and its stems for SIT IN, six
// takes of it for TAKES, and, once ffmpeg has changed its pace, its level
// and its tone, the songs of an album and the releases of a house sound.
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** One demo song, with any of the script's own options. */
export async function demoSong(out, ...options) {
  await run(process.execPath, ['scripts/make-demo-song.mjs', out, ...options]);
  return out;
}

/** Copies of a song, each through an ffmpeg filter of its own: { name: filter }. */
async function versions(from, dir, table) {
  mkdirSync(dir, { recursive: true });
  return Promise.all(Object.entries(table).map(async ([name, filter]) => {
    const out = join(dir, `${name}.wav`);
    await run('ffmpeg', ['-y', '-v', 'error', '-i', from, '-af', filter, '-ar', '44100', '-c:a', 'pcm_s16le', out]);
    return out;
  }));
}

/** Six takes of one song, as they come out of a generator: two good ones, and what goes wrong. */
export async function demoTakes(song, dir) {
  const rest = await versions(song, dir, {
    'Midnight Static': 'anull',
    'Midnight Static (1)': 'atrim=0:61.3,asetpts=N/SR/TB',
    'Midnight Static (2)': 'adelay=2600|2600,apad=pad_dur=5',
    'Midnight Static (3)': 'volume=14dB,alimiter=limit=0.98:level=false,volume=6dB',
  });
  return [...rest, ...await Promise.all([
    demoSong(join(dir, 'Midnight Static (4).wav'), '--voice', '--dull'),
    demoSong(join(dir, 'Midnight Static (5).wav'), '--voice', '--drift'),
  ])];
}

/** Eight songs of a record: pace, level and tone all differ; some fade away, some stop, some start softly. */
export const demoAlbum = (song, dir) => versions(song, dir, {
  'Midnight Static': 'atrim=0:60,asetpts=N/SR/TB,afade=t=out:st=55:d=5',
  'Paper Lanterns': 'atrim=0:44,asetpts=N/SR/TB,atempo=0.82,volume=-6dB,treble=g=-5:f=5000,afade=t=in:d=6,afade=t=out:st=46:d=7',
  'Red Line': 'atrim=16:52,asetpts=N/SR/TB,atempo=1.28,volume=2dB,treble=g=4:f=6000,afade=t=out:st=26.5:d=1.5',
  'Slow Water': 'atrim=0:30,asetpts=N/SR/TB,atempo=0.7,volume=-9dB,treble=g=-8:f=3500,afade=t=in:d=5,afade=t=out:st=32:d=10',
  'Glass Roof': 'atrim=34:70,asetpts=N/SR/TB,atempo=1.05,volume=-2dB,treble=g=6:f=7000,afade=t=out:st=30:d=4',
  'Neon Arcade': 'atrim=50:78,asetpts=N/SR/TB,atempo=1.15,volume=1dB,afade=t=out:st=20:d=4',
  'Afterglow': 'atrim=17:60,asetpts=N/SR/TB,atempo=0.92,volume=-3dB,bass=g=4:f=90,afade=t=out:st=43:d=3.5',
  'Last Train Home': 'atrim=58:78.8,asetpts=N/SR/TB,atempo=0.75,volume=-7dB,treble=g=-3:f=5000,afade=t=out:st=17:d=10',
});

/** Six releases that belong together: fuller below, clearer on top than the demo, and not quite alike. */
export const demoReleases = (song, dir) => {
  const house = 'bass=g=3.5:f=110,equalizer=f=420:t=q:w=0.8:g=-2.5,treble=g=3:f=5000';
  const own = {
    'Neon Arcade': 'volume=4dB', 'Last Train Home': 'bass=g=1.5:f=70,volume=3dB', 'Afterglow': 'treble=g=-2:f=6000,volume=3.5dB',
    'Paper Lanterns': 'equalizer=f=900:t=q:w=1:g=-2,volume=3dB', 'Glass Roof': 'treble=g=2:f=8000,volume=4.5dB',
    'Red Line': 'bass=g=-1.5:f=90,treble=g=1:f=7000,volume=4dB',
  };
  return versions(song, dir, Object.fromEntries(Object.entries(own).map(([name, f]) => [name, `atrim=0:52,asetpts=N/SR/TB,${house},${f},alimiter=limit=0.9:level=false`])));
};
