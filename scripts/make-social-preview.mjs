// Draws the repository's social preview card (docs/assets/social-preview.png,
// 1280 × 640) in the Jamware style, with the app's own fonts. The demo song
// goes into "Master it for me" grey and comes out of it orange, the colours
// for before and after in the app. Both sides are the same part of the song,
// as loud as the running app measures it. Words stay large: most places show
// the card half this size or less. There is no version number on it, so it
// never goes stale. GitHub only takes this image by hand: Settings → General
// → Social preview → Edit.
//
// Prereq: `npm run build`, and ffmpeg on PATH. Needs Microsoft Edge.
// Usage:  node scripts/make-social-preview.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoRaw, demoSong } from './lib/demo-songs.mjs';
import { launchApp, masterReady, openSong, until } from './lib/drive-app.mjs';

const W = 1280, H = 640, SIDE = 56;
const OUT = resolve('docs/assets/social-preview.png');
const fonts = pathToFileURL(resolve('public/fonts/fonts.css')).href;

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!edge) {
  console.error('Microsoft Edge is needed to render the card.');
  process.exit(1);
}

// ── where everything stands ──────────────────────────────────────────────
const BUTTON = { w: 640, h: 172, mid: 458 };
const X0 = (W - BUTTON.w) / 2, X1 = X0 + BUTTON.w;
const BAR = 7, STEP = 12, GAP = 15;           // a bar, one bar to the next, and the air at the button
const BARS = Math.ceil((X0 - GAP) / STEP);    // on each side, out to the card's edge
const TALL = 142;                             // half the height of the loudest one
// The demo's last loud part, a bar for every quarter of a beat at 110 BPM.
const FROM = 53.76, EACH = 60 / 110 / 4;

// ── the song, before and after, out of the app ───────────────────────────
const work = mkdtempSync(join(tmpdir(), 'jmaster-social-'));
try {
  mkdirSync(join(work, 'raw'));
  const raw = await demoRaw(await demoSong(join(work, 'sung.wav'), '--voice'), join(work, 'raw', 'Midnight Static.wav'));
  const app = await launchApp({ width: 1280, height: 800, scale: 1 });
  let levels;
  try {
    await openSong(app, raw);
    await app.clickOn('Master it for me', '.ovhead', { ms: 100 });
    await until(app, 'st().masterItReport && !st().masterItBusy', 'mastered');
    await masterReady(app);
    levels = JSON.parse(await app.eval(`(() => {
      const { engine } = window.__jmaster;
      const level = ({ spb, rms }) => Array.from({ length: ${BARS} }, (_, i) => {
        const at = (k) => Math.round((${FROM} + k * ${EACH}) * 48000 / spb);
        const piece = rms.slice(at(i), at(i + 1));
        return Math.sqrt(piece.reduce((sum, v) => sum + v * v, 0) / piece.length);
      });
      return JSON.stringify({ before: level(engine.waveform.levels[0]), after: level(engine.processedPreview) });
    })()`));
  } finally {
    await app.close();
  }

  // ── the card ───────────────────────────────────────────────────────────
  const loudest = Math.max(...levels.before, ...levels.after);
  const bars = (list, left, name) => list.map((level, i) => {
    const h = Math.round((level / loudest) * TALL);
    return `<rect class="${name}" x="${left + i * STEP}" y="${BUTTON.mid - h}" width="${BAR}" height="${2 * h}"/>`;
  }).join('');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<link rel="stylesheet" href="${fonts}">
<style>
  :root { --ink: #0D0E10; --paper: #FBFAF7; --signal: #FF4D00; --before: #6C7278; --soft: #AFB3B8; }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${W}px; height: ${H}px; background: var(--ink); overflow: hidden; }
  body { position: relative; color: var(--paper); font-family: 'Archivo', sans-serif; -webkit-font-smoothing: antialiased; }
  body > * { position: absolute; white-space: nowrap; }
  svg { inset: 0; }
  .name, h1 { font-weight: 800; font-stretch: 125%; line-height: 1; letter-spacing: -0.02em; text-transform: uppercase; }
  .mark { left: ${SIDE - 1}px; top: 42px; width: 58px; height: 58px; }
  .name { left: ${SIDE + 74}px; top: 52px; font-size: 39px; }
  .free { right: ${SIDE}px; top: 54px; font-size: 31px; font-weight: 600; font-stretch: 108%; line-height: 1.2; }
  h1 { left: ${SIDE - 2}px; top: 139px; font-size: 84.9px; }
  p { left: ${SIDE - 1}px; top: 239px; font-size: 34px; font-weight: 500; font-stretch: 106%; line-height: 1.2; color: var(--soft); }
  .button {
    left: ${X0}px; top: ${BUTTON.mid - BUTTON.h / 2}px; width: ${BUTTON.w}px; height: ${BUTTON.h}px;
    display: grid; place-items: center; background: var(--signal); color: #fff;
    font-size: 69px; font-weight: 700; font-stretch: 104%; letter-spacing: -0.005em;
  }
  .before { fill: var(--before); } .after { fill: var(--signal); }
</style></head>
<body>
  <svg class="mark" viewBox="0 0 64 64" fill="none" stroke="currentColor">
    <circle cx="32" cy="32" r="24" stroke-width="3"/>
    <circle cx="32" cy="32" r="18" stroke-width="1.5"/>
    <circle cx="32" cy="32" r="13" stroke-width="1.5"/>
    <rect x="28" y="28" width="8" height="8" fill="#FF4D00" stroke="none"/>
    <path d="M32 1v4M32 59v4M1 32h4M59 32h4" stroke-width="2"/>
  </svg>
  <span class="name">J-Master</span>
  <span class="free">Free for Windows</span>
  <h1>AI music mastering</h1>
  <p>Open a song from Suno, Udio or anywhere else. Press one button.</p>
  <svg viewBox="0 0 ${W} ${H}">
    ${bars(levels.before, X0 - GAP - BAR - (BARS - 1) * STEP, 'before')}
    ${bars(levels.after, X1 + GAP, 'after')}
  </svg>
  <span class="button">Master it for me</span>
  <svg viewBox="0 0 ${W} ${H}">
    <path transform="translate(${X1 - 44} ${BUTTON.mid + 46}) scale(3.1)" d="M0 0v23.2l5.4-5.1 3.5 8.2 4-1.7-3.5-8.1h7.5z" fill="#FBFAF7" stroke="#0D0E10" stroke-width="1.5"/>
  </svg>
</body></html>`;

  const page = join(work, 'card.html');
  writeFileSync(page, html);
  // The time budget lets the bundled fonts load before the shot is taken.
  execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--virtual-time-budget=6000', `--window-size=${W},${H}`, `--screenshot=${OUT}`, pathToFileURL(page).href], { stdio: 'ignore' });
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`wrote ${OUT}`);
