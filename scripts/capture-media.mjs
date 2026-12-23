// Records the README's animated GIFs by driving the built app with real
// input (see scripts/lib/drive-app.mjs): a file dropped in from outside the
// window, clicks, a knob drag, typing, and a cover image dropped on EXPORT.
// No master is ever rendered or saved; the export scene stops at hovering
// the RENDER button. SIT IN records from a microphone Chromium makes up,
// which plays a voice from a file, and its take goes to a temporary folder:
// your own microphone and your Music folder are never touched.
//
// Prereqs: `npm run build`, and ffmpeg on PATH.
// Usage:   node scripts/capture-media.mjs [scene ...]
//          scenes: drop split monitor presets palette trim auto export ride
//          sitin repair (default: all)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { demoSong } from './lib/demo-songs.mjs';
import { launchApp, settle, sleep, waitForAnalysis } from './lib/drive-app.mjs';

const OUT = 'docs/media';
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'jmaster-capture-'));
const song = await demoSong(join(work, 'midnight-static.wav'));
const wanted = new Set(process.argv.slice(2));
const want = (name) => wanted.size === 0 || wanted.has(name);

/**
 * Frames (screencast PNGs with timestamps) → optimised looping GIF. `crop`
 * is in CSS pixels; frames arrive at the display's pixel density.
 */
function encodeGif(frames, name, { crop, maxWidth = 1200, fps = 15, hold = 1.4 }) {
  const k = Buffer.from(frames[0].data, 'base64').readUInt32BE(16) / app.width;
  const dir = mkdtempSync(join(work, `${name}-`));
  const file = (i) => `f${String(i).padStart(5, '0')}.png`;
  let list = 'ffconcat version 1.0\n';
  frames.forEach((f, i) => {
    writeFileSync(join(dir, file(i)), Buffer.from(f.data, 'base64'));
    const d = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - f.t) : hold;
    list += `file ${file(i)}\nduration ${d.toFixed(4)}\n`;
  });
  list += `file ${file(frames.length - 1)}\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  const c = { x: Math.round(crop.x * k), y: Math.round(crop.y * k), w: Math.round(crop.width * k), h: Math.round(crop.height * k) };
  const scale = c.w > maxWidth ? `,scale=${maxWidth}:-1:flags=lanczos` : '';
  const vf = `crop=${c.w}:${c.h}:${c.x}:${c.y},fps=${fps}${scale},split[a][b];`
    + '[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle';
  const out = join(OUT, `${name}.gif`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', vf, '-loop', '0', out]);
  rmSync(dir, { recursive: true, force: true });
  const secs = frames.at(-1).t - frames[0].t + hold;
  console.log(`${out}: ${(statSync(out).size / 1048576).toFixed(2)} MB, ${secs.toFixed(1)} s, ${frames.length} frames`);
}

const pad = (b, m = 10, app) => {
  const x = Math.max(0, b.left - m), y = Math.max(0, b.top - m);
  return { x, y, width: Math.min(app.width - x, b.width + 2 * m), height: Math.min(app.height - y, b.height + 2 * m) };
};

const you = join(work, 'you.wav');
process.env.JMASTER_MUSIC = work;
const app = await launchApp({
  width: 1440, height: 900,
  args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${you}`],
});
/** Waits until something is so in the page (`st()` is the store, `eng` the engine). */
const until = (test, what) => app.eval(`(async () => { const st = () => window.__jmaster.store.getState(), eng = window.__jmaster.engine;
  for (let i = 0; i < 1200; i++) { if (${test}) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(${JSON.stringify(`never: ${what}`)}); })()`);
/** No focus ring around what was clicked last: a mouse leaves none, and keys pressed after it would. */
const unfocus = () => app.eval('(document.activeElement?.blur(), 1)');
/** Opens another song in place of the one that's there, with nothing on top of it. */
const open = async (path) => {
  const wave = await app.box('.waveframe');
  await app.store('((window.__before = st().source), 1)');
  await app.dropFiles([path], wave.x, wave.y, { ms: 200 });
  await until('st().source && st().source !== window.__before && st().tempo', basename(path));
  await app.store(`(st().openDiag(false), st().toasts.forEach((t) => st().dismissToast(t.id)), 1)`);
};
/** Several recordings as one, what was waited for between them left out. */
const joined = (...takes) => {
  const all = [];
  for (const frames of takes) {
    const shift = all.length ? all.at(-1).t + 0.35 - frames[0].t : 0;
    all.push(...frames.map((f) => ({ ...f, t: f.t + shift })));
  }
  return all;
};
try {
  // Artwork for the export scene, drawn in the page with the app's own fonts.
  const cover = join(work, 'midnight-static-cover.png');
  const art = await app.eval(`(async () => {
    await document.fonts.ready;
    const draw = (size) => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const g = cv.getContext('2d');
      const s = size / 1000;
      g.fillStyle = '#0D0E10'; g.fillRect(0, 0, size, size);
      const sun = g.createLinearGradient(0, 180 * s, 0, 640 * s);
      sun.addColorStop(0, '#FF4D00'); sun.addColorStop(1, '#8A1F00');
      g.save();
      g.beginPath(); g.arc(500 * s, 470 * s, 250 * s, 0, Math.PI * 2); g.clip();
      g.fillStyle = sun; g.fillRect(0, 0, size, size);
      g.fillStyle = '#0D0E10';
      for (let i = 0; i < 7; i++) g.fillRect(0, (500 + i * 32) * s, size, (6 + i * 3.2) * s);
      g.restore();
      g.strokeStyle = '#33373C'; g.lineWidth = 2 * s;
      for (let i = 0; i < 9; i++) { const y = (720 + i * i * 4.2) * s; g.beginPath(); g.moveTo(0, y); g.lineTo(size, y); g.stroke(); }
      for (let i = -8; i <= 8; i++) { g.beginPath(); g.moveTo(500 * s + i * 30 * s, 720 * s); g.lineTo(500 * s + i * 190 * s, size); g.stroke(); }
      g.fillStyle = '#FBFAF7';
      g.font = '800 ' + Math.round(96 * s) + 'px Archivo';
      g.fontStretch = 'expanded';
      g.textAlign = 'center';
      g.fillText('MIDNIGHT', 500 * s, 150 * s);
      g.fillText('STATIC', 500 * s, 240 * s);
      g.font = '500 ' + Math.round(26 * s) + 'px "IBM Plex Mono"';
      g.fillStyle = '#878D93';
      g.fillText('NEON CIRCUIT  ·  JW-014', 500 * s, 950 * s);
      return cv.toDataURL('image/png');
    };
    return { full: draw(1000), thumb: draw(64) };
  })()`);
  writeFileSync(cover, Buffer.from(art.full.split(',')[1], 'base64'));

  // The master on screen is the one the settings ask for (30 s at most).
  const masterReady = () => app.eval(`(async () => { const eng = window.__jmaster.engine;
    for (let i = 0; i < 300; i++) { if (eng.processedPreview && !eng.previewPending) return; await new Promise(r => setTimeout(r, 100)); } })()`);

  // ── 1. drop: a track dropped on the open screen, analysed, played ──
  const dz = await app.box('.dropzone');
  if (want('drop')) {
    const stop = await app.record();
    await sleep(600);
    await app.dropFiles([song], dz.x, dz.y + 10, { card: '<span class="ic">WAV</span>midnight-static.wav<span class="badge">+ COPY</span>', ms: 1500 });
    await waitForAnalysis(app);
    await sleep(700);
    const wf = await app.box('.waveframe canvas');
    const dur = await app.store('st().source.durationSec');
    await app.click(wf.left + wf.width * (17.9 / dur), wf.top + wf.height * 0.58, { ms: 700 });
    await sleep(250);
    await app.clickOn('Play', '.transport', { ms: 650 });
    await sleep(200);
    await app.move(wf.left + wf.width * 0.62, wf.top + wf.height * 0.3, 900);
    await sleep(3000);
    encodeGif(await stop(), 'drop', { crop: { x: 0, y: 0, width: app.width, height: app.height }, fps: 10, maxWidth: 1000, hold: 0.1 });
  } else {
    await app.dropFiles([song], dz.x, dz.y, { ms: 200 });
    await waitForAnalysis(app);
  }
  await app.store(`(st().playing && st().togglePlay(), 1)`);
  await settle(app);

  // ── 2. split: OUT, SPLIT and LOOP on a playing track ──────────────
  if (want('split')) {
    // OUT's master preview renders before the take, so the scene is SPLIT
    // and LOOP rather than a progress label.
    await app.store(`(st().applyPreset('synthwave'), st().setOutSplit(false), st().setProcessedView(true), 1)`);
    await masterReady();
    await settle(app);
    await app.store(`(st().seekSec(64.4), st().togglePlay(), 1)`);
    await sleep(300);
    const top = await app.box('.transport');
    const wave = await app.box('.wavesection');
    const stop = await app.record();
    await sleep(500);
    await app.clickOn('SPLIT', '.wave-controls');
    await sleep(900);
    await app.clickOn('LOOP', '.wave-controls');
    await app.move(wave.left + wave.width * 0.55, wave.top + wave.height * 0.35, 800);
    // The loop wraps at the end of the section (69.8 s), back to 52.4 s.
    await app.eval(`(async () => { const st = () => window.__jmaster.store.getState();
      for (let i = 0; i < 160 && st().playheadSec > 60; i++) await new Promise(r => setTimeout(r, 50)); })()`);
    await sleep(1800);
    const crop = { x: 0, y: top.top - 12, width: app.width, height: wave.top + wave.height - top.top + 22 };
    encodeGif(await stop(), 'split-loop', { crop, fps: 15, hold: 0.1 });
    await app.store(`(st().playing && st().togglePlay(), st().loopStartSec != null && st().toggleLoop(), st().setOutSplit(true), 1)`);
  }

  // ── 3. monitor: vectorscope, mono fold-down, platform loudness ─────
  if (want('monitor')) {
    // At -11 LUFS: a master at -14 gives NORM nothing to turn down.
    await app.store(`(st().applyPreset('synthwave'), 1)`);
    await masterReady();
    await app.store(`(st().seekSec(36.2), st().togglePlay(), 1)`);
    await sleep(600);
    const panel = await app.box('.panel-meters');
    const stop = await app.record();
    await sleep(700);
    await app.clickOn('SCOPE', '.panel-meters');
    await sleep(1700);
    await app.clickOn('MONO', '.panel-meters');
    await sleep(1700);
    await app.clickOn('ST', '.panel-meters');
    await sleep(900);
    await app.clickOn('SPOTIFY', '.panel-meters');
    // (Out of the picture: over the meters it would open one of their tooltips.)
    await app.move(panel.left - 120, panel.top + panel.height * 0.3, 600);
    await sleep(1900);
    encodeGif(await stop(), 'monitor', { crop: pad(panel, 8, app), fps: 15, hold: 0.1 });
    await app.store(`(st().togglePlay(), st().setNormPreview(null), 1)`);
  }

  // ── 4. presets: pick, tweak, revert, save your own ─────────────────
  if (want('presets')) {
    await app.store(`(st().applyPreset('flat'), 1)`);
    await sleep(400);
    const rack = await app.box('.panel-presets');
    const desk = await app.box('.panel-console');
    const stop = await app.record();
    await sleep(600);
    await app.clickOn('ELECTRONIC', '.panel-presets');
    await sleep(900);
    const tone = await app.box('[role=slider][aria-label="TONE" i]');
    await app.drag(tone.x, tone.y, tone.x + 6, tone.y - 46, 800);
    await sleep(900);
    await app.clickOn('REVERT', '.panel-presets');
    await sleep(900);
    await app.clickOn('+ SAVE', '.panel-presets');
    await sleep(350);
    await app.type('MIDNIGHT MASTER');
    await sleep(300);
    await app.key('Enter');
    await app.move(desk.left + desk.width * 0.5, desk.top - 80, 700);
    await sleep(1600);
    const x = rack.left - 8, y = Math.min(rack.top, desk.top) - 8;
    const crop = { x, y, width: desk.left + desk.width - x + 8, height: Math.max(rack.top + rack.height, desk.top + desk.height) - y + 8 };
    encodeGif(await stop(), 'presets', { crop, fps: 15 });
  }

  // ── palette: every action by name ──────────────────────────────────
  if (want('palette')) {
    await app.store(`(st().applyPreset('flat'), st().setClipMode('off'), st().applyPlatform('spotify'), 1)`);
    await settle(app, 600);
    const combo = async (key) => {
      const ev = { key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers: 2 };
      await app.send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev });
      await app.send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev });
    };
    const stop = await app.record();
    await sleep(500);
    await app.clickOn('COMMANDS*', '.titlemenu', { ms: 700 });
    await sleep(600);
    await app.type('clip soft', 75);
    await sleep(700);
    await app.key('Enter', 'Enter');
    await sleep(900);
    await combo('k');
    await sleep(500);
    await app.type('club', 75);
    await sleep(700);
    await app.key('Enter', 'Enter');
    await app.move(app.width * 0.6, 8, 600);
    await masterReady();
    await sleep(1500);
    const deck = await app.box('.panel-console');
    encodeGif(await stop(), 'palette', { crop: { x: 0, y: 0, width: app.width, height: deck.top + deck.height }, fps: 12 });
    await app.store(`(st().applyPreset('flat'), st().setClipMode('off'), st().applyPlatform('spotify'), 1)`);
  }

  // ── trim: top and tail, then a loop over any stretch ───────────────
  if (want('trim')) {
    await app.store(`(st().applyPreset('synthwave'), st().clearTrim(), st().clearLoop(), st().seekSec(0), 1)`);
    await settle(app, 600);
    const top = await app.box('.transport');
    const wave = await app.box('.wavesection');
    const stop = await app.record();
    await sleep(500);
    const head = await app.box('.wtrim-start');
    await app.drag(head.x, head.y, head.x + 58, head.y, 900);
    await sleep(500);
    const tail = await app.box('.wtrim-end');
    await app.drag(tail.x, tail.y, tail.x - 86, tail.y, 900);
    await sleep(600);
    // Shift+drag: a loop over any stretch.
    const frame = await app.box('.waveframe');
    const y = frame.top + frame.height * 0.42;
    const x0 = frame.left + frame.width * 0.225, x1 = frame.left + frame.width * 0.44;
    await app.move(x0, y, 700);
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
    for (let i = 1; i <= 24; i++) {
      await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 24, y, button: 'left', buttons: 1, modifiers: 8 });
      await sleep(28);
    }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
    await sleep(400);
    await app.clickOn('Play', '.transport', { ms: 650 });
    await app.move(wave.left + wave.width * 0.7, wave.top + wave.height * 0.3, 700);
    await sleep(3200);
    const crop = { x: 0, y: top.top - 12, width: app.width, height: wave.top + wave.height - top.top + 22 };
    encodeGif(await stop(), 'trim-loop', { crop, fps: 15, hold: 0.1 });
    await app.store(`(st().playing && st().togglePlay(), st().clearLoop(), st().clearTrim(), 1)`);
  }

  // ── 5. auto: the one-button master and its reasoning ───────────────
  if (want('auto')) {
    await app.store(`(st().applyPreset('flat'), 1)`);
    await settle(app, 600);
    const button = await app.find('AUTO →');
    const stop = await app.record();
    await sleep(500);
    await app.click(button.x, button.y, { ms: 800 });
    await sleep(900);
    const report = await app.box('[aria-label="Auto-master report"]');
    await app.move(report.left + report.width * 0.72, report.top + report.height * 0.62, 900);
    await sleep(2600);
    // The track, the button, and the report it opens, with the console
    // dimmed behind.
    const meta = await app.box('.trackmeta');
    const x = Math.min(report.left, meta.left) - 24;
    const right = Math.max(report.left + report.width + 24, button.left + button.width + 8);
    const y = button.top - 30;
    encodeGif(await stop(), 'auto', { crop: { x, y, width: right - x, height: report.top + report.height + 40 - y } });
    await app.store(`(st().closeMasterItReport(), 1)`);
    await sleep(300);
  }

  // ── 6. export: formats, ALSO SAVE, cover art (never rendered) ──────
  if (want('export')) {
    await app.store(`(st().applyPreset('synthwave'), st().setExportFormat('wav'), st().setMeta('artist', 'Neon Circuit'),
      st().setMeta('album', 'Midnight Static EP'), st().setMeta('catalog', 'JW-014'), 1)`);
    await settle(app, 600);
    await app.clickOn('EXPORT →', null, { ms: 500 });
    await sleep(700);
    const dlg = await app.box('[aria-label="Export master"]');
    const stop = await app.record();
    await sleep(500);
    await app.clickOn('+ MP3*', '[aria-label="Export master"] .chips', { ms: 800 });
    await sleep(500);
    await app.clickOn('+ OPUS*', '[aria-label="Export master"] .chips');
    await sleep(700);
    const tile = await app.box('[aria-label="Export master"] .cover-tile');
    await app.dropFiles([cover], tile.x, tile.y, { card: `<img src="${art.thumb}">midnight-static-cover.png<span class="badge">+ COPY</span>`, ms: 1300 });
    await sleep(900);
    const render = await app.find('RENDER + SAVE 3 FILES', '[aria-label="Export master"]').catch(() => null);
    if (render) await app.move(render.x, render.y, 800);
    await sleep(1700);
    encodeGif(await stop(), 'export', { crop: pad(dlg, 14, app), fps: 15 });
    await app.store(`(st().openExport(false), 1)`);
  }

  // The scenes from here on load songs of their own.

  // ── ride: a pass written by hand, then played back by the fader ────
  if (want('ride')) {
    mkdirSync(join(work, 'ride'));
    await open(await demoSong(join(work, 'ride', 'midnight-static.wav'), '--dull'));
    await app.store(`(st().applyPreset('synthwave'), st().setProcessedView(true), st().setOutSplit(true), st().openRide(true), st().setRideLane('level'), 1)`);
    await masterReady();
    // Closer in, around the way into the last peak.
    const wave = await app.box('.waveframe canvas');
    await app.wheel(wave.left + wave.width * 0.72, wave.y, -100, 3);
    await settle(app, 800);
    await app.hideCursor();
    const at = async (sec) => app.store(`(st().seekSec(${sec}), 1)`);
    await at(47);
    await sleep(500);
    const fader = await app.box('.ridefader .rtrack');
    const hand = async (type, y, buttons) => app.send('Input.dispatchMouseEvent', { type, x: fader.x, y, button: 'left', buttons, clickCount: 1 });
    const zero = fader.top + fader.height * 0.5, dB = fader.height / 12;
    const stop = await app.record();
    await sleep(700);
    await app.clickOn('REC', '.ridefader', { ms: 800 });
    await unfocus();
    await sleep(250);
    await app.key(' ', 'Space');
    await app.move(fader.x, zero, 500);
    await hand('mousePressed', zero, 1);
    await app.move(fader.x, zero + 3 * dB, 1100, 1);
    // Up again for the drop at 52.4 s.
    await until('eng.heardSec(true) > 51.7', 'the drop');
    await app.move(fader.x, zero - 1.5 * dB, 650, 1);
    await until('eng.heardSec(true) > 55.2', 'the pass');
    await hand('mouseReleased', zero - 1.5 * dB, 0);
    await app.key(' ', 'Space');
    // What was written, played back: the fader moves by itself.
    await app.clickOn('REC', '.ridefader', { ms: 300 });
    await unfocus();
    await at(47.6);
    await app.key(' ', 'Space');
    await app.move(fader.left - 160, fader.top + fader.height + 90, 700);
    await until('eng.heardSec(true) > 54', 'the playback');
    // And what the song itself suggests, laid with a click.
    await app.clickOn('LAST PEAK DULL*', '.ridetips', { ms: 700 });
    await unfocus();
    await app.move(fader.left - 200, fader.top + fader.height + 90, 800);
    await sleep(2000);
    const top = await app.box('.wave-controls'), desk = await app.box('.ridefader');
    encodeGif(await stop(), 'ride', { crop: { x: 0, y: top.top - 8, width: desk.left + desk.width + 16, height: desk.top + desk.height + 16 - top.top }, fps: 15, maxWidth: 1000, hold: 0.1 });
    await app.store(`(st().togglePlay(), st().openRide(false), 1)`);
  }

  // ── sitin: its stems get faders, the singer goes, and you come in ──
  if (want('sitin')) {
    mkdirSync(join(work, 'sung'));
    const sung = await demoSong(join(work, 'sung', 'midnight-static.wav'), '--voice', '--stems', join(work, 'sung', 'stems'), '--you', you);
    const stems = ['Vocals', 'Drums', 'Bass', 'Synth'].map((n) => join(work, 'sung', 'stems', `${n}.wav`));
    await open(sung);
    // Room for every lane.
    await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1040, deviceScaleFactor: app.scale, mobile: false });
    await app.store(`(st().applyPreset('synthwave'), st().setProcessedView(true), st().setOutSplit(true), st().openDesk(true), 1)`);
    await app.store('st().openMic()');
    // Chromium calls what it makes up by a name of its own.
    await until('st().deskInput && st().deskInputs.length > 0', 'the microphone');
    await app.store(`(window.__jmaster.store.setState({ deskInput: { ...st().deskInput, label: 'Microphone' }, deskInputs: st().deskInputs.map((x) => ({ ...x, label: 'Microphone' })) }), 1)`);
    await masterReady();
    const wave = await app.box('.waveframe canvas');
    await app.wheel(wave.left + wave.width * 0.2, wave.y, -100, 3);
    await settle(app, 800);
    await app.store(`(st().seekSec(17.5), 1)`);
    const crop = async () => {
      const top = await app.box('.wave-controls'), desk = await app.box('.desk');
      return { x: 0, y: top.top - 8, width: desk.left + desk.width + 16, height: desk.top + desk.height + 10 - top.top + 8 };
    };
    const first = await app.record();
    await sleep(400);
    await app.dropFiles(stems, wave.left + wave.width * 0.42, wave.top + wave.height * 0.8, { card: '<span class="ic">WAV</span>4 stems<span class="badge">+ COPY</span>', ms: 1500 });
    await sleep(500);
    const dropped = await first();
    await until('!st().deskReading && st().deskStems.length === 4 && !!st().deskWaves.rest', 'the stems');
    await app.store(`(st().toasts.forEach((t) => st().dismissToast(t.id)), 1)`);
    await masterReady();
    await sleep(400);
    const second = await app.record();
    await sleep(900);
    await app.clickOn('INSTRUMENTAL', '.desk', { ms: 800 });
    await sleep(700);
    await app.clickOn('REC', '.deskrec', { ms: 700 });
    await unfocus();
    await app.move(wave.left + wave.width * 0.9, 1000, 900);
    await until('st().deskRolling && eng.heardSec(true) > 24.4', 'the take');
    await app.key(' ', 'Space');
    await until(`st().deskTakes.length > 0 && st().deskTakes.every((t) => t.status === 'ready')`, 'the take, worked in');
    await sleep(900);
    // And there it is, in the song.
    await app.key(' ', 'Space');
    await until('eng.heardSec(true) > 21.4', 'the take, played back');
    encodeGif(joined(dropped, await second()), 'sit-in', { crop: await crop(), fps: 15, maxWidth: 1000, hold: 0.1 });
    await app.store(`(st().togglePlay(), st().closeMic(), st().openDesk(false), 1)`);
    await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: app.scale, mobile: false });
  }

  // ── 7. repair: an extended take that drifts, stretched steady ──────
  if (want('repair')) {
    const extended = await demoSong(join(work, 'midnight-static (extended).wav'), '--drift');
    const wave = await app.box('.waveframe');
    await app.dropFiles([extended], wave.x, wave.y, { ms: 200 });
    await app.eval(`(async () => { const st = () => window.__jmaster.store.getState();
      for (let i = 0; i < 200; i++) { if (st().source?.name.includes('extended') && st().tempo) return; await new Promise(r => setTimeout(r, 100)); } })()`);
    await app.store(`(st().toasts.forEach((t) => st().dismissToast(t.id)), st().setTempoLane(true), st().setGridEnabled(true), 1)`);
    await settle(app, 800);
    const stop = await app.record();
    await sleep(700);
    await app.clickOn('DIAG', '.trackstrip', { ms: 700 });
    await sleep(1000);
    await app.clickOn('REPAIR DRIFT…', '[aria-label="Track diagnosis"]');
    await sleep(1400);
    await app.clickOn('REPAIR →', '[aria-label="Repair tempo drift"]');
    await app.eval(`(async () => { const st = () => window.__jmaster.store.getState();
      for (let i = 0; i < 600; i++) { if (st().driftRepair && st().tempo && !st().repairing) return; await new Promise(r => setTimeout(r, 100)); } })()`);
    await sleep(1600);
    // The sheet is taller than the window, so its DONE is out of the mouse's reach.
    await app.key('Escape');
    await app.move(app.width * 0.62, app.height * 0.42, 700);
    await masterReady();
    await sleep(1500);
    encodeGif(await stop(), 'repair', { crop: { x: 0, y: 0, width: app.width, height: app.height }, fps: 12 });
  }

  if (app.problems.length) console.log('page problems:\n  ' + app.problems.join('\n  '));
} finally {
  await app.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(`done: ${resolve(OUT)}`);
