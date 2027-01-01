// Smoke test of a J-Master build as it ships. Starts it (the build in this
// folder, or a packaged J-Master.exe), loads the test song, masters it to
// WAV, FLAC, MP3 and Opus in memory, drops a picture on it, opens the About
// sheet, and runs the update check against a release server on this machine:
// no release, a sign-in page in GitHub's place, and a list signed by some
// other key must all be refused. CI runs it on x64 and on Windows on ARM.
//
//   node scripts/make-test-song.mjs public/test-song.wav  (once)
//   node scripts/smoke.mjs [--exe path\to\J-Master.exe] [--signed <folder>]
//
// --signed: a folder holding a J-Master-release.json for a newer version,
// signed with the real release key, and the files it lists (made on the
// publisher's PC; the key is nowhere else). The update check must then
// offer that version, refuse a download that differs from the list, and
// accept one that matches.
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, sleep, waitForAnalysis } from './lib/drive-app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const exe = opt('--exe') ? resolve(opt('--exe')) : null;
const signedDir = opt('--signed') ? resolve(opt('--signed')) : null;
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const song = join(ROOT, 'public', 'test-song.wav');
if (!existsSync(song)) {
  console.error('No public/test-song.wav: run node scripts/make-test-song.mjs public/test-song.wav first.');
  process.exit(2);
}

const failures = [];
function check(ok, what, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures.push(what);
}

// ── a release server on this machine ─────────────────────────────────────
const routes = new Map();
const server = createServer((req, res) => {
  const body = routes.get(decodeURIComponent((req.url ?? '').split('?')[0]));
  if (body === undefined) { res.writeHead(404).end('Not Found'); return; }
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length }).end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const LIST = '/releases/latest/download/J-Master-release.json';
process.env.JMASTER_UPDATE_SERVER = `http://127.0.0.1:${server.address().port}`;

/** A list as the release script writes one, signed with `key`. */
function signedList(manifest, key) {
  const context = 'J-Master release manifest v1';
  const signature = sign(null, Buffer.from(manifest, 'utf8'), { key, context: Buffer.from(context, 'utf8') });
  return Buffer.from(JSON.stringify({ manifest, signature: signature.toString('base64'), context }, null, 2));
}

const app = await launchApp({ port: Number(process.env.JMASTER_PORT) || 9260, width: 1280, height: 800, scale: 1, exe });
const updates = (expr) => app.eval(`(async () => { const u = window.__jmaster.updates; ${expr} })()`);
const updateState = () => updates(`const s = u.getState();
  return { phase: s.phase, latest: s.latest, problem: s.problem, file: s.file, readyName: s.readyName };`);

try {
  // ── the build ──────────────────────────────────────────────────────────
  const about = await app.eval('window.jmaster.about()');
  check(about.version === version, 'the build is the version in package.json', `${about.version}, ${about.arch}, ${about.windows}`);
  if (exe) check(about.arch === process.arch, 'the build matches this PC', `${about.arch} on ${process.arch}`);

  // ── a track in, analysed ───────────────────────────────────────────────
  await app.eval(`(async () => {
    const b = window.jmaster, path = ${JSON.stringify(song)};
    b.allowPath(path);
    await window.__jmaster.store.getState().loadFile(b.readFileByPath(path), 'test-song.wav', path);
  })()`);
  await waitForAnalysis(app);
  const src = await app.store(`({ dur: st().source.durationSec, lufs: st().source.lufs, bpm: st().tempo && st().tempo.bpm,
    target: st().targetLufs, ceiling: st().ceilingDb })`);
  check(Math.abs(src.dur - 32) < 0.1, 'the test song loads whole', `${src.dur.toFixed(2)} s`);
  check(Number.isFinite(src.lufs) && src.lufs < -6 && src.lufs > -40, 'its loudness is measured', `${src.lufs.toFixed(1)} LUFS`);
  check(src.bpm && Math.abs(src.bpm - 100) < 1, 'its tempo is found', `${src.bpm} BPM`);

  // ── a master in every format ───────────────────────────────────────────
  const renders = await app.eval(`(async () => {
    const j = window.__jmaster, s = j.store.getState(), e = j.engine, params = j.chainParams();
    const out = {};
    for (const [name, enc] of [
      ['wav', { format: 'wav', bitDepth: 24, mp3Kbps: 320 }],
      ['flac', { format: 'flac', bitDepth: 24, mp3Kbps: 320 }],
      ['mp3', { format: 'mp3', bitDepth: 24, mp3Kbps: 320 }],
      ['opus', { format: 'opus', bitDepth: 24, mp3Kbps: 320, opusKbps: 192 }],
    ]) {
      const r = await e.renderBuffers(e.srcL, e.srcR, params, s.source.lufs, s.source.durationSec, enc);
      out[name] = { bytes: r.data.byteLength, ext: r.ext, lufs: r.stats.integratedLufs, tp: r.stats.truePeakDb };
    }
    return out;
  })()`);
  for (const [name, r] of Object.entries(renders)) {
    check(r.bytes > 100_000, `renders ${name.toUpperCase()}`, `${r.bytes} bytes, ${r.lufs.toFixed(2)} LUFS, ${r.tp.toFixed(2)} dBTP`);
  }
  check(Math.abs(renders.wav.lufs - src.target) < 0.5, 'the WAV master lands on the target', `${renders.wav.lufs.toFixed(2)} for ${src.target}`);
  check(renders.wav.tp <= src.ceiling + 0.05, 'and stays under the ceiling', `${renders.wav.tp.toFixed(2)} dBTP, ceiling ${src.ceiling}`);

  // ── a file let go just as the pointer comes onto something else ────────
  const picture = { items: [], files: [join(ROOT, 'docs', 'assets', 'social-preview.png')], dragOperationsMask: 1 };
  const drag = (type, at) => app.send('Input.dispatchDragEvent', { type, x: Math.round(at.x), y: Math.round(at.y), data: picture });
  const play = await app.box('.playbtn'), headline = await app.box('.overview h1');
  await drag('dragEnter', play);
  await drag('dragOver', play);
  await drag('drop', headline);
  let cover = false;
  for (let i = 0; i < 50 && !cover; i++) { await sleep(100); cover = await app.store('!!st().coverArt'); }
  check(cover, 'a picture dropped while still moving becomes the cover');
  await app.store('(st().clearCover(), 1)');

  // ── About ──────────────────────────────────────────────────────────────
  await app.store('st().openAbout(true)');
  await sleep(600);
  const sheet = await app.eval(`(() => {
    const d = document.querySelector('.dialog.about');
    return d ? d.textContent.replace(/\\s+/g, ' ') : '';
  })()`);
  check(sheet.includes(`Version ${version}`), 'About shows the version');
  check(sheet.includes('8B7D B009 2780 E002 ACD8 7FB8 F457 E824 8036 1760'), 'About shows the signing certificate');
  check(sheet.includes('Report a problem'), 'About offers Report a problem');
  await app.key('Escape', 'Escape');
  await sleep(300);
  check(await app.store('!st().aboutOpen'), 'Esc closes About');

  // ── the update check, refusing what it should ──────────────────────────
  let s;
  await updates('await u.getState().check(true);');
  s = await updateState();
  check(s.phase === 'failed' && /no signed file list/.test(s.problem), 'no release list: nothing offered', s.problem);

  routes.set(LIST, Buffer.from('<html><body>Sign in to continue</body></html>'));
  await updates('await u.getState().check(true);');
  s = await updateState();
  check(s.phase === 'failed' && /not a release list/.test(s.problem), 'a sign-in page: nothing offered, not called a forgery', s.problem);

  const stranger = generateKeyPairSync('ml-dsa-87').privateKey;
  const fake = JSON.stringify({
    app: 'J-Master', version: '99.0.0', tag: 'v99.0.0', date: '2026-12-31',
    files: ['x64', 'arm64'].map((arch) => ({ name: `J-Master-Setup-99.0.0-${arch}.exe`, arch, kind: 'setup', size: 4, sha256: createHash('sha256').update('evil').digest('hex') })),
  });
  routes.set(LIST, signedList(fake, stranger));
  routes.set('/releases/download/v99.0.0/J-Master-Setup-99.0.0-x64.exe', Buffer.from('evil'));
  routes.set('/releases/download/v99.0.0/J-Master-Setup-99.0.0-arm64.exe', Buffer.from('evil'));
  await updates('await u.getState().check(true);');
  s = await updateState();
  check(s.phase === 'failed' && /not signed by Jamware Records/.test(s.problem) && s.latest !== '99.0.0',
    'a list signed by another key: refused', s.problem);
  await updates('await u.getState().download();');
  check((await updateState()).phase !== 'ready', 'and nothing of it is downloaded');

  // ── a real signed list (publisher's PC only) ───────────────────────────
  if (signedDir) {
    const list = readFileSync(join(signedDir, 'J-Master-release.json'));
    const manifest = JSON.parse(JSON.parse(list.toString('utf8')).manifest);
    routes.clear();
    routes.set(LIST, list);
    await updates('await u.getState().check(true);');
    s = await updateState();
    check(s.phase === 'available' && s.latest === manifest.version, `a list signed by Jamware Records: ${manifest.version} offered`, `${s.phase} ${s.problem ?? ''}`);
    const mine = manifest.files.find((f) => f.arch === process.arch && f.kind === (about.portable ? 'portable' : 'setup'));
    const url = `/releases/download/${manifest.tag}/${mine.name}`;
    const real = readFileSync(join(signedDir, mine.name));
    const tampered = Buffer.from(real);
    tampered[tampered.length >> 1] ^= 0xff;
    routes.set(url, tampered);
    await updates('await u.getState().download();');
    s = await updateState();
    check(s.phase === 'available' && /did not match/.test(s.problem ?? ''), 'a download changed by one byte: refused and deleted', s.problem);
    routes.set(url, real);
    await updates('await u.getState().download();');
    s = await updateState();
    check(s.phase === 'ready' && s.readyName === mine.name, 'the real download: verified and ready', s.readyName);
    const titleChip = await app.eval(`(document.querySelector('.titlechip') || {}).textContent || ''`);
    check(titleChip.includes(manifest.version), 'the title bar says so', titleChip.trim());
    routes.set(LIST, Buffer.from('<html><body>Sign in to continue</body></html>'));
    await updates('await u.getState().check(false);');
    s = await updateState();
    check(s.phase === 'ready' && s.readyName === mine.name, 'a later check that fails keeps it ready', `${s.phase} · ${s.problem ?? ''}`);
  }

  check(app.problems.length === 0, 'no errors in the window', app.problems.slice(0, 3).join(' | '));
} catch (err) {
  check(false, 'the run finished', String(err?.stack ?? err));
} finally {
  await app.eval(`window.jmaster.windowControl('close')`).catch(() => {});
  await sleep(1500);
  await app.close();
  server.close();
}

if (signedDir) {
  // The throwaway profile went with the app; nothing was left in Downloads.
  const downloads = join(process.env.USERPROFILE ?? '', 'Downloads');
  if (existsSync(downloads)) {
    const stray = readdirSync(downloads).filter((n) => /^J-Master-(Setup-)?\d+\.\d+\.\d+.*\.download$/.test(n));
    check(stray.length === 0, 'no half-downloaded files left in Downloads', stray.join(', '));
  }
}
console.log(failures.length === 0 ? `\nSmoke test passed (${version}).` : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
