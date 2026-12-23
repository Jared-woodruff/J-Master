// Captures the README screenshots from the built app, playing the demo
// track (scripts/make-demo-song.mjs), with the same driver as the GIFs
// (scripts/lib/drive-app.mjs): production build, throwaway profile, muted.
//
// Prereq: `npm run build`.
// Usage:  node scripts/capture-screens.mjs [shot ...]
//         shots: 01-console 02-spectrogram 03-adv-eq 05-paper 07-palette
//         08-trim-loop 09-export 10-report 06-drop 04-diagnosis (each of
//         these scenes sets up the next: asking for one runs them all, the
//         others unsaved), 11-takes 12-house-sound 13-album (each by itself).
//         Default: all. 10-report needs Microsoft Edge (it renders the saved
//         page), 11 to 13 need ffmpeg (it makes more songs out of the demo).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoAlbum, demoReleases, demoSong, demoTakes } from './lib/demo-songs.mjs';
import { launchApp, settle, sleep, waitForAnalysis } from './lib/drive-app.mjs';

const OUT = 'docs/screenshots';
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'jmaster-screens-'));
const wanted = new Set(process.argv.slice(2));
const want = (...names) => wanted.size === 0 || names.some((n) => wanted.has(n));

const app = await launchApp({ width: 1440, height: 900 });
const shoot = async (name, { cursor = false, clip } = {}) => {
  if (!want(name)) return;
  if (!cursor) await app.hideCursor();
  await sleep(450);
  writeFileSync(join(OUT, `${name}.png`), await app.screenshot(clip));
  console.log(`captured ${name}`);
};
const ctrl = async (key) => {
  const ev = { key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers: 2 };
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev });
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev });
};
const waitPreview = () => app.eval(`(async () => { const eng = window.__jmaster.engine;
  for (let i = 0; i < 300; i++) { if (eng.processedPreview && !eng.previewPending) return; await new Promise(r => setTimeout(r, 100)); } })()`);
/** Waits until something is so in the page (`st()` is the store). */
const until = (test, what) => app.eval(`(async () => { const st = () => window.__jmaster.store.getState();
  for (let i = 0; i < 900; i++) { if (${test}) return; await new Promise(r => setTimeout(r, 100)); }
  throw new Error(${JSON.stringify(`never: ${what}`)}); })()`);
/** A sheet by itself, with a little of the room around it. */
const around = async (selector, m = 20) => {
  const b = await app.box(selector);
  return { x: b.left - m, y: b.top - m, width: b.width + 2 * m, height: b.height + 2 * m };
};

/** The console, scene by scene: each one starts from what the last one left. */
async function theConsole() {
  const song = await demoSong(join(work, 'midnight-static.wav'));
  const dz = await app.box('.dropzone');
  await app.dropFiles([song], dz.x, dz.y, { ms: 150 });
  await waitForAnalysis(app);

  // The console, playing, with SPLIT compare: source above, master below.
  await app.store(`(st().applyPreset('synthwave'), st().setProcessedView(true), st().setOutSplit(true), 1)`);
  await waitPreview();
  await settle(app);
  await app.store(`(st().seekSec(55.2), st().togglePlay(), 1)`);
  await sleep(2600);
  await shoot('01-console');

  // Spectrogram, zoomed in around the first drop.
  await app.store(`(st().togglePlay(), st().setOutSplit(false), st().setProcessedView(false), st().setWaveView('spec'), st().seekSec(17.2), 1)`);
  await app.eval(`(async () => { for (let i = 0; i < 100 && !window.__jmaster.engine.spectrogram; i++) await new Promise(r => setTimeout(r, 100)); })()`);
  const canvas = await app.box('.waveframe canvas');
  await app.wheel(canvas.left + canvas.width * 0.22, canvas.y, -100, 3);
  await settle(app);
  await shoot('02-spectrogram');
  // Back to the whole track for the scenes that follow.
  await app.clickOn('FIT', '.wave-controls', { ms: 200 });
  // Off the button, or its tooltip would sit in every shot after this one.
  await app.move(app.width * 0.5, app.height - 8, 150);

  // The advanced EQ drawer: a high-pass, a cut in the SIDE only, a bell and
  // a shelf, with MID and SIDE drawn apart over the live spectrum.
  await app.store(`(st().setWaveView('wave'), st().setProcessedView(true), st().setOutSplit(true), st().setAdvEqOpen(true),
    st().setAdvBand(0, { type: 'highpass', freq: 32 }), st().setAdvBand(1, { gainDb: -3, freq: 220, ch: 'side' }),
    st().setAdvBand(3, { gainDb: 3, freq: 3200, q: 1.4 }), st().setAdvBand(5, { gainDb: 2 }),
    st().seekSec(20), st().togglePlay(), 1)`);
  await app.eval(`document.querySelectorAll('.eqband')[1]?.click()`);
  await waitPreview();
  await sleep(2400);
  await shoot('03-adv-eq');

  // PAPER, the light theme.
  await app.store(`(st().togglePlay(), st().setAdvEqOpen(false), st().setTheme('paper'), 1)`);
  await waitPreview();
  await app.store(`(st().seekSec(56), st().togglePlay(), 1)`);
  await sleep(2400);
  await shoot('05-paper');

  await app.store(`(st().togglePlay(), st().setTheme('plate'), st().resetAdvEq(), 1)`);
  await settle(app, 800);

  // The command palette, part-way through a search.
  await ctrl('k');
  await sleep(300);
  await app.type('loud', 30);
  await sleep(300);
  await shoot('07-palette');
  await app.key('Escape', 'Escape');

  // Top and tail trimmed, fades from the trim points, a free loop, the
  // master under the source, and the loudness history.
  await app.store(`(st().setTrim('start', 3.2), st().setTrim('end', 74), st().setFade('in', 1.5), st().setFade('out', 5),
    st().setLoopRange(17.45, 34.9), st().setProcessedView(true), st().setClipMode('soft'), st().setMeterView('loudness'), 1)`);
  await waitPreview();
  await settle(app);
  await app.store(`(st().seekSec(19), st().togglePlay(), 1)`);
  await sleep(6000);
  await shoot('08-trim-loop');
  await app.store(`(st().togglePlay(), st().clearLoop(), 1)`);

  // EXPORT, set for a 16-bit 44.1 kHz delivery, before anything renders.
  await app.store(`(st().setMeta('artist', 'Neon Circuit'), st().setMeta('album', 'Midnight Static EP'), st().setMeta('catalog', 'JW-014'),
    st().setExportFormat('flac'), st().setExportBitDepth(16), st().setExportRate(44100), st().setExportDither('shaped'), st().openExport(true), 1)`);
  await settle(app, 800);
  await shoot('09-export');
  await app.store(`(st().openExport(false), 1)`);

  // The report of that master: rendered in the app (nothing is saved by
  // it), written here, and shot as the page a browser shows.
  if (wanted.size === 0 || wanted.has('10-report')) {
    const html = await app.eval(`(async () => {
      const { engine, chainParams, report } = window.__jmaster;
      const src = engine.currentAudio();
      const r = await engine.renderBuffers(src.l, src.r, chainParams(), src.lufs, src.durationSec,
        { format: 'flac', bitDepth: 16, mp3Kbps: 320, sampleRate: 44100, dither: 'shaped' });
      return report(r, 'midnight-static - Master 44k16.flac', 'Midnight Static');
    })()`);
    const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
    if (html && edge) {
      const page = join(work, 'report.html');
      writeFileSync(page, html);
      execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1.5',
        '--window-size=1000,1560', `--screenshot=${resolve(OUT, '10-report.png')}`, pathToFileURL(page).href], { stdio: 'ignore' });
      console.log('captured 10-report');
    } else {
      console.log('skipped 10-report (needs Microsoft Edge)');
    }
  }
  await app.store(`(st().clearTrim(), st().setFade('in', 0), st().setFade('out', 0), st().setClipMode('off'),
    st().setMeterView('spectrum'), st().setExportFormat('wav'), st().setExportBitDepth(24), st().setExportRate(48000), 1)`);
  await settle(app, 800);

  // Four tracks dragged over the loaded console: they will queue in BATCH.
  const names = ['01 midnight-static', '02 neon-arcade', '03 last-train-home', '04 afterglow'];
  const files = names.map((n) => { const p = join(work, `${n}.wav`); copyFileSync(song, p); return p; });
  const x = app.width * 0.56, y = app.height * 0.58;
  const cancel = await app.hoverFiles(files, x, y);
  await app.eval(`(window.__demo.ghost('<span class="ic">WAV</span>4 files<span class="badge">+ COPY</span>'), window.__demo.place(${x}, ${y}))`);
  await shoot('06-drop', { cursor: true });
  await cancel();

  // The diagnosis sheet, on an extended take whose tempo runs away.
  const extended = await demoSong(join(work, 'midnight-static (extended).wav'), '--drift');
  const wave = await app.box('.waveframe');
  await app.dropFiles([extended], wave.x, wave.y, { ms: 150 });
  await app.eval(`(async () => { const st = () => window.__jmaster.store.getState();
    for (let i = 0; i < 200; i++) { if (st().source?.name.includes('extended') && st().tempo) return; await new Promise(r => setTimeout(r, 100)); } })()`);
  await app.store(`(st().openDiag(true), 1)`);
  await settle(app, 800);
  await shoot('04-diagnosis');
  await app.store(`(st().openDiag(false), 1)`);
}

/** TAKES: six versions of one song judged, one kept, one killed, and the one that stops dead playing. */
async function takes(sung) {
  const files = await demoTakes(sung, join(work, 'takes'));
  await app.store(`(st().openTakes(true), 1)`);
  await sleep(300);
  const box = await app.box('.dialog.takes');
  await app.dropFiles(files, box.x, box.y, { ms: 150 });
  await until(`document.querySelectorAll('.take').length === ${files.length} && !document.querySelector('.take .stamp.wait')`, 'the takes');
  await settle(app, 600);
  // (Which letter a take has is up to chance: that is the point of it.)
  const letterOf = async (what) => {
    const rows = await app.eval(`[...document.querySelectorAll('.take')].map((r) => [r.textContent, r.querySelector('.tk-letter').textContent])`);
    const row = rows.find(([says]) => says.includes(what));
    if (!row) throw new Error(`no take says ${what}`);
    return row[1];
  };
  const press = async (letter) => { await app.key(letter.toLowerCase(), `Key${letter}`); await sleep(120); };
  await press(await letterOf('ALL 12 CHECKS')); await press('K');
  await press(await letterOf('FLAT TOPS')); await press('X');
  await press(await letterOf('STOPS DEAD'));
  await app.key(' ', 'Space');
  await sleep(4200);
  await shoot('11-takes', { clip: await around('.dialog.takes') });
  await app.key(' ', 'Space');
  await app.store(`(st().openTakes(false), 1)`);
}

/** HOUSE SOUND: six releases, how far they differ, and what would bring this song to them. */
async function house(sung) {
  const files = await demoReleases(sung, join(work, 'house'));
  const at = await app.box((await app.eval(`!!document.querySelector('.dropzone')`)) ? '.dropzone' : '.waveframe');
  await app.dropFiles([sung], at.x, at.y, { ms: 150 });
  await until(`st().source?.name === ${JSON.stringify(basename(sung))} && st().tempo`, 'the song');
  await app.store(`(st().openDiag(false), st().openMatch(true), st().setMatchMode('house'), 1)`);
  await sleep(300);
  const box = await app.box('.dialog');
  await app.dropFiles(files, box.x, box.y, { ms: 150 });
  await until(`st().houseSound.songs.length === ${files.length} && !st().houseReading`, 'the releases');
  await app.store(`(st().nameHouse('Neon Circuit'), 1)`);
  await settle(app, 600);
  await shoot('12-house-sound', { clip: await around('.dialog') });
  await app.store(`(st().openMatch(false), 1)`);
}

/** ALBUM: eight songs at the record's own levels, crossfaded, and the order it would put them in. */
async function album(sung) {
  const files = await demoAlbum(sung, join(work, 'album'));
  await app.store(`(st().openBatch(true), st().setMeta('album', 'Midnight Static'), st().setMeta('artist', 'Neon Circuit'),
    window.__jmaster.store.setState({ batchDir: 'D:\\\\Masters\\\\Midnight Static' }), 1)`);
  await sleep(300);
  const box = await app.box('.dialog');
  await app.dropFiles(files, box.x, box.y, { ms: 150 });
  await until(`st().batchItems.length === ${files.length} && st().batchItems.every((i) => i.scanned)`, 'the album');
  await app.store(`(st().openBatch(false), st().openAlbum(true), 1)`);
  await settle(app, 600);
  await app.clickOn('KEEP THE RECORD’S LEVELS', '.dialog', { ms: 150 });
  await app.clickOn('CROSSFADE', '.dialog', { ms: 150 });
  await app.clickOn('SUGGEST AN ORDER', '.dialog', { ms: 150 });
  await shoot('13-album', { clip: await around('.dialog') });
  await app.store(`(st().openAlbum(false), 1)`);
}

try {
  if (want('01-console', '02-spectrogram', '03-adv-eq', '04-diagnosis', '05-paper', '06-drop', '07-palette', '08-trim-loop', '09-export', '10-report')) await theConsole();
  if (want('11-takes', '12-house-sound', '13-album')) {
    const sung = await demoSong(join(work, 'Midnight Static.wav'), '--voice');
    if (want('11-takes')) await takes(sung);
    if (want('12-house-sound')) await house(sung);
    if (want('13-album')) await album(sung);
  }
  if (app.problems.length) console.log('page problems:\n  ' + app.problems.join('\n  '));
} finally {
  await app.close();
  rmSync(work, { recursive: true, force: true });
}
console.log('done');
