// Takes the README's screenshots from the built app, playing songs made by
// scripts/make-demo-song.mjs, with the same driver as the GIFs
// (scripts/lib/drive-app.mjs): production build, throwaway profile, muted.
//
// Prereq: `npm run build`, and ffmpeg on PATH (it makes more songs out of
// the demo). The report also needs Microsoft Edge, which draws the page.
// Usage:  node scripts/capture-screens.mjs [shot ...]
//         shots: overview light drop equaliser versions releases songs
//         album report (default: all; each stands by itself)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoAlbum, demoRaw, demoReleases, demoSong, demoTakes } from './lib/demo-songs.mjs';
import { launchApp, masterReady, openSong, settle, sleep, until } from './lib/drive-app.mjs';

const OUT = 'docs/screenshots';
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'jmaster-screens-'));
const wanted = new Set(process.argv.slice(2));

// A laptop's window, so that the words can still be read in the README.
const app = await launchApp({ width: 1280, height: 800, scale: 1.75 });

const save = async (name, clip) => {
  writeFileSync(join(OUT, `${name}.png`), await app.screenshot(clip));
  console.log(`took ${name}`);
};
/** Takes the picture with nothing under the pointer. */
const shoot = async (name, clip) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: app.height - 2 });
  await app.hideCursor();
  await sleep(500);
  await save(name, clip);
};
/** A sheet by itself. */
const sheet = async () => {
  const b = await app.box('.dialog');
  return { x: b.left, y: b.top, width: b.width, height: b.height };
};
/** Plays from there, long enough for the picture to come alive. */
const playFrom = async (sec, ms = 2400) => {
  await app.store(`(st().seekSec(${sec}), st().togglePlay(), 1)`);
  await sleep(ms);
};

/** A folder of its own for each song: every picture shows the same name. */
const NAME = 'Midnight Static.wav';
const as = (folder) => { mkdirSync(join(work, folder)); return join(work, folder, NAME); };
const sung = await demoSong(as('sung'), '--voice');
const raw = await demoRaw(sung, as('raw'));

const SHOTS = {
  /** What J-Master did, and the four steps. */
  async overview() {
    await openSong(app, raw);
    await app.clickOn('Master it for me', '.ovhead', { ms: 100 });
    await until(app, 'st().masterItReport && !st().masterItBusy', 'mastered');
    await masterReady(app);
    await settle(app, 500);
    await playFrom(54.4);
    await shoot('overview');
  },

  /** The light theme, on the styles. */
  async light() {
    await openSong(app, sung);
    await app.store(`(st().setTheme('paper'), st().go('style'), st().applyPreset('electronic'), 1)`);
    await masterReady(app);
    await settle(app, 500);
    await playFrom(55.2);
    await shoot('light');
  },

  /** Four songs held over the one that is open. */
  async drop() {
    await openSong(app, sung);
    await app.store(`(st().applyPreset('electronic'), 1)`);
    await masterReady(app);
    await settle(app, 500);
    const files = ['02 Neon Arcade', '03 Last Train Home', '04 Afterglow', '05 Glass Roof']
      .map((n) => { const p = join(work, `${n}.wav`); copyFileSync(sung, p); return p; });
    const x = app.width * 0.56, y = app.height * 0.66;
    const cancel = await app.hoverFiles(files, x, y);
    await app.eval(`(window.__demo.ghost('<span class="ic">WAV</span>4 songs<span class="badge">+</span>'), window.__demo.place(${x}, ${y}))`);
    await sleep(500);
    await save('drop');
    await cancel();
    await app.hideCursor();
  },

  /** Two words pressed, and what they did. */
  async equaliser() {
    await openSong(app, sung);
    await app.store(`(st().go('eq'), 1)`);
    await app.clickOn('Boomy', '.eqwords', { ms: 100 });
    await app.clickOn('Dull', '.eqwords', { ms: 100 });
    await masterReady(app);
    await settle(app, 500);
    await playFrom(20);
    await shoot('equaliser');
  },

  /** Six versions of a song: one kept, one ruled out, one that stops dead playing. */
  async versions() {
    const files = await demoTakes(sung, join(work, 'takes'));
    await app.store(`(st().openTakes(true), 1)`);
    await sleep(300);
    const box = await app.box('.dialog');
    await app.dropFiles(files, box.x, box.y, { ms: 150 });
    // (Which letter a version has is up to chance: that is the point of it.)
    const rows = () => app.eval(`[...document.querySelectorAll('.take')].map((r) => [r.querySelector('.tk-letter').textContent.trim(), r.querySelector('.tk-found').textContent])`);
    for (let i = 0; ; i++) {
      const now = await rows();
      if (now.length === files.length && now.every(([, says]) => !/Checking|Opening|Waiting/.test(says))) break;
      if (i > 600) throw new Error('never: the versions');
      await sleep(100);
    }
    await settle(app, 500);
    const letterOf = async (what) => {
      const row = (await rows()).find(([, says]) => says.includes(what));
      if (!row) throw new Error(`no version says ${what}: ${JSON.stringify(await rows())}`);
      return row[0];
    };
    const press = async (letter) => { await app.key(letter.toLowerCase(), `Key${letter}`); await sleep(150); };
    await press(await letterOf('Nothing wrong')); await press('K');
    await press(await letterOf('Clipped all the way')); await press('X');
    await press(await letterOf('Stops dead'));
    await app.key(' ', 'Space');
    await sleep(4200);
    await shoot('versions', await sheet());
  },

  /** Six releases, what they have in common, and what would bring this song to them. */
  async releases() {
    const files = await demoReleases(sung, join(work, 'releases'));
    await openSong(app, sung);
    await app.store(`(st().go('match'), st().setMatchMode('house'), 1)`);
    await sleep(300);
    await app.dropFiles(files, app.width * 0.25, app.height * 0.8, { ms: 150 });
    await until(app, `st().houseSound.songs.length === ${files.length} && !st().houseReading`, 'the releases');
    await app.store(`(st().nameHouse('Neon Circuit'), 1)`);
    await settle(app, 500);
    await shoot('releases');
  },

  /** Eight songs, each with the style that suits it. */
  async songs() {
    await queue();
    await app.store(`(st().setBatchSuits(true), 1)`);
    await until(app, 'st().batchItems.every((i) => i.suits)', 'a style for each');
    await settle(app, 500);
    await shoot('songs', await sheet());
  },

  /** The same songs as an album: the differences kept, one flowing into the next, and an order for them. */
  async album() {
    await queue();
    await app.store(`(st().openBatch(false), st().openAlbum(true), 1)`);
    await settle(app, 500);
    await app.clickOn('Keep the differences', '.dialog', { ms: 100 });
    await app.clickOn('One flows into the next', '.dialog', { ms: 100 });
    await app.clickOn('Suggest an order', '.dialog', { ms: 100 });
    await sleep(300);
    await shoot('album', await sheet());
  },

  /** The report: made in the app (nothing is saved by it), written here, and drawn as the page a browser shows. */
  async report() {
    const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
    if (!edge) { console.log('skipped report (it needs Microsoft Edge)'); return; }
    await openSong(app, raw);
    await app.clickOn('Master it for me', '.ovhead', { ms: 100 });
    await until(app, 'st().masterItReport && !st().masterItBusy', 'mastered');
    await app.store(`(st().applyPlatform('spotify'), st().setMeta('artist', 'Neon Circuit'), st().setMeta('album', 'Midnight Static EP'), st().setMeta('catalog', 'JW-014'), 1)`);
    await masterReady(app);
    const html = await app.eval(`(async () => {
      const { engine, chainParams, report } = window.__jmaster;
      const src = engine.currentAudio();
      const r = await engine.renderBuffers(src.l, src.r, chainParams(), src.lufs, src.durationSec,
        { format: 'flac', bitDepth: 16, mp3Kbps: 320, sampleRate: 44100, dither: 'shaped' });
      return report(r, 'Midnight Static - Master 44k16.flac', 'Midnight Static');
    })()`);
    const page = join(work, 'report.html');
    writeFileSync(page, html);
    execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1.5',
      '--window-size=1000,1560', `--screenshot=${resolve(OUT, 'report.png')}`, pathToFileURL(page).href], { stdio: 'ignore' });
    console.log('took report');
  },
};

/** Eight songs in the list, listened to. */
async function queue() {
  const files = await demoAlbum(sung, join(work, 'album'));
  await app.store(`(st().openBatch(true), st().setMeta('album', 'Midnight Static'), st().setMeta('artist', 'Neon Circuit'),
    window.__jmaster.store.setState({ batchDir: 'D:\\\\Masters\\\\Midnight Static' }), 1)`);
  await sleep(300);
  const box = await app.box('.dialog');
  await app.dropFiles(files, box.x, box.y, { ms: 150 });
  await until(app, `st().batchItems.length === ${files.length} && st().batchItems.every((i) => i.scanned)`, 'the songs');
}

try {
  const unknown = [...wanted].filter((n) => !SHOTS[n]);
  if (unknown.length) throw new Error(`no such shot: ${unknown.join(', ')}`);
  for (const [name, take] of Object.entries(SHOTS)) {
    if (wanted.size > 0 && !wanted.has(name)) continue;
    await app.fresh();
    await take();
  }
  if (app.problems.length) console.log('page problems:\n  ' + app.problems.join('\n  '));
} finally {
  await app.close();
  rmSync(work, { recursive: true, force: true });
}
console.log('done');
