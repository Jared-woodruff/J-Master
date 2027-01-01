// Records the README's animated GIFs by driving the built app with real
// input (see scripts/lib/drive-app.mjs): a song dropped in from outside the
// window, clicks, sliders dragged, typing, and a cover dropped on Export.
// No master is ever saved: the export scene stops with the pointer over the
// button. The stems scene records from a microphone Chromium makes up,
// which plays a voice from a file, and its recording goes to a temporary
// folder: your own microphone and your Music folder are never touched.
//
// Prereqs: `npm run build`, and ffmpeg on PATH.
// Usage:   node scripts/capture-media.mjs [scene ...]
//          scenes: master fix start-end styles part-by-part stems loudness
//          export video listen search (default: all; each stands by itself)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { demoRaw, demoSong } from './lib/demo-songs.mjs';
import { launchApp, masterReady, openSong, settle, sleep, until } from './lib/drive-app.mjs';

const OUT = 'docs/media';
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'jmaster-capture-'));
const wanted = new Set(process.argv.slice(2));

/**
 * Frames (screencast PNGs with timestamps) → optimised looping GIF. `crop`
 * is in CSS pixels; frames arrive at the display's pixel density.
 */
function encodeGif(frames, name, { crop = whole(), maxWidth = 1000, fps = 12, hold = 0.1 } = {}) {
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

/** Several recordings as one, what was waited for between them left out. */
const joined = (...takes) => {
  const all = [];
  for (const frames of takes) {
    const shift = all.length ? all.at(-1).t + 0.35 - frames[0].t : 0;
    all.push(...frames.map((f) => ({ ...f, t: f.t + shift })));
  }
  return all;
};

const you = join(work, 'you.wav');
process.env.JMASTER_MUSIC = work;
const app = await launchApp({
  width: 1280, height: 800,
  args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${you}`],
});

const whole = () => ({ x: 0, y: 0, width: app.width, height: app.height });
/** Everything under the title bar. */
const body = () => ({ x: 0, y: 44, width: app.width, height: app.height - 44 });
/** No focus ring around what was clicked last: a mouse leaves none, and keys pressed after it would. */
const unfocus = () => app.eval('(document.activeElement?.blur(), 1)');
/** Out of the way, over nothing that would say what it does. */
const aside = (ms = 700) => app.move(150, 170, ms);
const mastered = () => until(app, 'st().masterItReport && !st().masterItBusy', 'mastered');
/** Where a slider stands at a share of its way along. */
const onSlider = async (label, share, within = '') => {
  const b = await app.box(`${within} .sl-track[aria-label="${label}"]`.trim());
  return { x: b.left + b.width * share, y: b.y };
};
const slide = async (label, from, to, ms = 800, within = '') => {
  const a = await onSlider(label, from, within), b = await onSlider(label, to, within);
  await app.drag(a.x, a.y, b.x, b.y, ms);
};
/** Where a moment of the song stands in the waveform. */
const inWave = async (sec, down = 0.5) => {
  const b = await app.box('.waveframe');
  const dur = await app.store('st().source.durationSec');
  return { x: b.left + b.width * (sec / dur), y: b.top + b.height * down };
};
const card = (kind, text) => `<span class="ic">${kind}</span>${text}<span class="badge">+</span>`;

const NAME = 'Midnight Static.wav';
const as = (folder) => { mkdirSync(join(work, folder), { recursive: true }); return join(work, folder, NAME); };
const stems = ['Vocals', 'Drums', 'Bass', 'Synth'].map((n) => join(work, 'stems', `${n}.wav`));
const sung = await demoSong(as('sung'), '--voice', '--stems', join(work, 'stems'), '--you', you);
const raw = await demoRaw(sung, as('raw'));

/** A made-up cover, drawn in the page: { full, thumb } as data URLs. */
const COVER = `(async () => {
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
    g.fillText('NEON CIRCUIT', 500 * s, 950 * s);
    return cv.toDataURL('image/png');
  };
  return { full: draw(1000), thumb: draw(64) };
})()`;

const SCENES = {
  /** The whole of it: a song dropped in, one button, and what it did to hear for yourself. */
  async master() {
    const stop = await app.record();
    await sleep(900);
    await app.dropFiles([raw], app.width * 0.4, app.height * 0.55, { card: card('WAV', NAME), ms: 1500 });
    await until(app, 'st().source && st().tempo', 'the song');
    await sleep(1500);
    await app.clickOn('Master it for me', '.ovhead', { ms: 800 });
    await mastered();
    await masterReady(app);
    await sleep(1500);
    const p = await inWave(20.5);
    await app.click(p.x, p.y, { ms: 800 });
    const play = await app.box('.playbtn');
    await app.click(play.x, play.y, { ms: 700 });
    await sleep(1300);
    await app.clickOn('Before', '.hear', { ms: 600 });
    await sleep(1900);
    await app.clickOn('After', '.hear', { ms: 350 });
    await sleep(2600);
    encodeGif(await stop(), 'master', { fps: 10 });
  },

  /** What is wrong with a song, fixed; then its tempo steadied. */
  async fix() {
    await openSong(app, await demoRaw(sung, as('drift'), { drift: true }));
    await app.store(`(st().go('problems'), 1)`);
    await settle(app, 500);
    const first = await app.record();
    await sleep(1200);
    await app.clickOn('Fix both', '.stage', { ms: 800 });
    await sleep(1700);
    await app.clickOn('Steady the tempo', '.stage', { ms: 700 });
    await sleep(1500);
    await app.clickOn('Steady it at*', '.dialog', { ms: 700 });
    await sleep(900);
    const before = await first();
    await until(app, 'st().driftRepair && st().tempo && !st().repairing', 'a steady tempo');
    await masterReady(app);
    const then = await app.record();
    await aside();
    await sleep(2600);
    encodeGif(joined(before, await then()), 'fix', { crop: body() });
  },

  /** The first and the last seconds up close: cut by hand, faded out by eye. */
  async 'start-end'() {
    await openSong(app, raw);
    await app.store(`(st().go('edges'), 1)`);
    await settle(app, 500);
    const stop = await app.record();
    await sleep(800);
    const a = await app.box('.edge[aria-label="Start"] canvas'), z = await app.box('.edge[aria-label="End"] canvas');
    // The start: its line, dragged to where the music begins.
    await app.drag(a.left + 2, a.y, a.left + a.width * (1.35 / 8), a.y, 1100);
    await sleep(700);
    await app.clickOn('Cut 3*', '.edge[aria-label="End"]', { ms: 700 });
    await sleep(800);
    // The end: its square, dragged into the song.
    const at = await app.store(`(() => { const s = st(), total = s.source.durationSec, from = Math.max(0, Math.min(total - 8, s.trimEndSec - 5)); return (s.trimEndSec - from) / (total - from); })()`);
    await app.drag(z.left + z.width * at, z.top + 5, z.left + z.width * (at - 0.4), z.top + 5, 1300);
    await sleep(600);
    await app.clickOn('Slow, then fast', '.edge[aria-label="End"]', { ms: 700 }).catch(() => {});
    await sleep(1700);
    encodeGif(await stop(), 'start-end', { crop: body() });
  },

  /** Styles to press and hear, how much of one, a slider, and the result kept as your own. */
  async styles() {
    await openSong(app, sung);
    await app.store(`(st().go('style'), 1)`);
    await settle(app, 500);
    const stop = await app.record();
    await sleep(700);
    for (const name of ['Rock', 'Lo-fi', 'Synthwave']) {
      await app.clickOn(name, '.stylelist', { ms: 600 });
      await sleep(800);
    }
    await slide('How much of it', 1 / 1.5, 0.8 / 1.5, 700);
    await sleep(500);
    await slide('Tone', 0.6, 0.36, 700);
    await sleep(500);
    await app.clickOn('Save as your own', '.settings', { ms: 650 });
    await sleep(300);
    await app.type('My night sound', 55);
    await sleep(300);
    await app.clickOn('Save style', '.settings', { ms: 500 });
    await unfocus();
    await sleep(1700);
    encodeGif(await stop(), 'styles', { crop: body() });
  },

  /** One part of the song louder, and the same part wider. */
  async 'part-by-part'() {
    await openSong(app, sung);
    await app.store(`(st().applyPreset('synthwave'), st().go('time'), 1)`);
    await masterReady(app);
    await settle(app, 500);
    const strip = await app.box('.ridestrip'), dur = await app.store('st().source.durationSec');
    const part = async (sec, ms = 700) => app.click(strip.left + strip.width * (sec / dur), strip.top + 12, { ms });
    const stop = await app.record();
    await sleep(700);
    await part(60);
    await sleep(500);
    await slide('Volume', 0.5, 0.66, 800, '.ridehand');
    await sleep(900);
    await part(24);
    await sleep(400);
    await app.clickOn('Width', '.ridekeys', { ms: 700 });
    await sleep(500);
    await part(60);
    await sleep(400);
    const now = await app.store('st().macros.width / 2');
    await slide('Width', now, Math.min(0.95, now + 0.16), 800, '.ridehand');
    await sleep(600);
    await aside();
    await sleep(1600);
    encodeGif(await stop(), 'part-by-part', { crop: body() });
  },

  /** Its stems dropped in, the singer taken out, and somebody else singing. */
  async stems() {
    // Room for every lane and the recording.
    await app.resize(1280, 960);
    await openSong(app, sung);
    await app.store(`(st().applyPreset('synthwave'), st().go('parts'), 1)`);
    await app.store('st().openMic()');
    // Chromium calls what it makes up by a name of its own.
    await until(app, 'st().deskInput && st().deskInputs.length > 0', 'the microphone');
    await app.store(`(window.__jmaster.store.setState({ deskInput: { ...st().deskInput, label: 'Microphone' }, deskInputs: st().deskInputs.map((x) => ({ ...x, label: 'Microphone' })) }), 1)`);
    await masterReady(app);
    await app.store('(st().seekSec(17.4), 1)');
    await settle(app, 800);
    const first = await app.record();
    await sleep(500);
    await app.dropFiles(stems, app.width * 0.26, app.height * 0.72, { card: card('WAV', '4 stems'), ms: 1400 });
    await sleep(500);
    const dropped = await first();
    await until(app, '!st().deskReading && st().deskStems.length === 4 && !!st().deskWaves.rest', 'the stems');
    await app.store('(st().toasts.forEach((t) => st().dismissToast(t.id)), 1)');
    await masterReady(app);
    await settle(app, 400);
    const second = await app.record();
    await sleep(900);
    await app.clickOn('Without vocals', '.lanestab', { ms: 800 });
    await sleep(900);
    const rec = await app.box('.recbtn');
    await app.click(rec.x, rec.y, { ms: 700 });
    await unfocus();
    await aside(900);
    await until(app, 'st().deskRolling && eng.heardSec(true) > 23.4', 'the recording');
    await app.key(' ', 'Space');
    await until(app, `st().deskTakes.length > 0 && st().deskTakes.every((t) => t.status === 'ready')`, 'the recording, worked in');
    await sleep(900);
    // And there it is, in the song.
    await app.key(' ', 'Space');
    await until(app, 'eng.heardSec(true) > 21', 'the recording, played back');
    encodeGif(joined(dropped, await second()), 'stems', { crop: body() });
    await app.store('(st().playing && st().togglePlay(), st().closeMic(), 1)');
  },

  /** Where the song will be played, what each place does to it, and the slider for anything between. */
  async loudness() {
    await openSong(app, sung);
    await app.store(`(st().applyPreset('synthwave'), st().go('loudness'), 1)`);
    await masterReady(app);
    await settle(app, 500);
    const stop = await app.record();
    await sleep(900);
    for (const name of ['Apple Music', 'Club or DJ set', 'Spotify']) {
      await app.clickOn(name, '.placegrid', { ms: 750 });
      await sleep(1300);
    }
    await slide('Loudness', (-14 + 24) / 18, (-9 + 24) / 18, 1100);
    await sleep(2200);
    encodeGif(await stop(), 'loudness', { crop: body() });
  },

  /** Several files from one render, and a cover. */
  async export() {
    await openSong(app, sung);
    const art = await app.eval(COVER);
    const cover = join(work, 'Midnight Static.png');
    writeFileSync(cover, Buffer.from(art.full.split(',')[1], 'base64'));
    await app.store(`(st().applyPreset('synthwave'), st().go('export'), 1)`);
    await masterReady(app);
    await settle(app, 500);
    const stop = await app.record();
    await sleep(700);
    await app.clickOn('FLAC', '.formats', { ms: 650 });
    await sleep(600);
    await app.clickOn('MP3*', '.ticks', { ms: 650 });
    await sleep(400);
    await app.clickOn('Opus*', '.ticks', { ms: 500 });
    await sleep(700);
    // The cover comes from outside the window, as a drag does.
    await app.move(app.width + 30, app.height * 0.75, 700);
    const tile = await app.box('.cover-tile');
    await app.dropFiles([cover], tile.x, tile.y, { card: `<img src="${art.thumb}">Midnight Static.png<span class="badge">+</span>`, ms: 1300 });
    await sleep(800);
    const artist = await app.find('Artist', '.details');
    await app.click(artist.x + 60, artist.y + 22, { ms: 500 });
    await app.type('Neon Circuit', 45);
    await sleep(300);
    const save = await app.find('Save 3 files', '.exportbar');
    await unfocus();
    await app.move(save.x, save.y, 800);
    await sleep(1800);
    encodeGif(await stop(), 'export', { crop: body() });
  },

  /** A short one for a phone, from the loudest part, with the record that turns. */
  async video() {
    await openSong(app, sung);
    const art = await app.eval(COVER), cover = join(work, 'Midnight Static.png');
    writeFileSync(cover, Buffer.from(art.full.split(',')[1], 'base64'));
    await app.store(`(st().applyPreset('synthwave'), st().setMeta('artist', 'Neon Circuit'), st().go('video'), st().setVideo({ videoShape: 'wide' }), st().setVideo({ videoLook: 'cover' }), 1)`);
    await app.dropFiles([cover], app.width * 0.3, app.height * 0.7, { ms: 60 });
    await until(app, '!!st().coverArt', 'the cover');
    await masterReady(app);
    await app.store('(st().seekSec(21), st().toasts.forEach((t) => st().dismissToast(t.id)), 1)');
    await settle(app, 500);
    const stop = await app.record();
    await sleep(400);
    const play = await app.box('.playbtn');
    await app.click(play.x, play.y, { ms: 600 });
    await sleep(2200);
    await app.clickOn('Tall*', '.videotab', { ms: 700 });
    await sleep(1300);
    await app.clickOn('Record', '.videotab', { ms: 600 });
    await sleep(1500);
    await app.clickOn('30 seconds', '.videotab', { ms: 600 });
    await unfocus();
    await sleep(2200);
    const save = await app.find('Save the video', '.videotab');
    await app.move(save.x, save.y, 800);
    await sleep(1200);
    encodeGif(await stop(), 'video', { crop: body(), fps: 10 });
    await app.store('(st().togglePlay(), st().pickPart?.(null), 1)');
  },

  /** Before and after, a part on repeat, one speaker, and the meters. */
  async listen() {
    await openSong(app, sung);
    await app.store(`(st().applyPreset('synthwave'), st().go('start'), 1)`);
    await masterReady(app);
    await app.store('(st().seekSec(52.6), 1)');
    await settle(app, 500);
    const stop = await app.record();
    await sleep(500);
    const play = await app.box('.playbtn');
    await app.click(play.x, play.y, { ms: 500 });
    await sleep(900);
    await app.clickOn('Before', '.hear', { ms: 600 });
    await sleep(1300);
    await app.clickOn('After', '.hear', { ms: 350 });
    await sleep(900);
    await app.clickOn('Loop', '.toolrow', { ms: 600 });
    await sleep(900);
    await app.clickOn('Listen', '.toolrow', { ms: 500 });
    await sleep(600);
    await app.clickOn('Mono*', '.pop:popover-open', { ms: 500 });
    await sleep(700);
    await app.key('Escape', 'Escape');
    await unfocus();
    await sleep(500);
    await app.clickOn('Meters', '.toolrow', { ms: 600 });
    await sleep(3000);
    encodeGif(await stop(), 'listen', { crop: whole(), fps: 10 });
  },

  /** What you want in a few words, whatever it is called. */
  async search() {
    await openSong(app, sung);
    await app.store(`(st().applyPreset('synthwave'), 1)`);
    await masterReady(app);
    await app.move(app.width * 0.5, app.height * 0.86, 300);
    await settle(app, 500);
    const combo = async (key) => {
      const k = { key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers: 2 };
      await app.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
      await app.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    };
    const stop = await app.record();
    await sleep(700);
    for (const words of ['make the chorus louder', 'too muddy']) {
      await combo('k');
      await sleep(600);
      await app.type(words, 60);
      await sleep(900);
      await app.key('Enter', 'Enter');
      await sleep(1500);
    }
    encodeGif(await stop(), 'search', { crop: whole() });
  },
};

try {
  const unknown = [...wanted].filter((n) => !SCENES[n]);
  if (unknown.length) throw new Error(`no such scene: ${unknown.join(', ')}`);
  for (const [name, film] of Object.entries(SCENES)) {
    if (wanted.size > 0 && !wanted.has(name)) continue;
    await app.resize(1280, 800);
    await app.fresh();
    await film();
  }
  if (app.problems.length) console.log('page problems:\n  ' + app.problems.join('\n  '));
} finally {
  await app.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(`done: ${resolve(OUT)}`);
