// The update check (off until the person turns it on) and "Report a problem".
//
// A check is one request to GitHub for the latest release's own list of
// its files, J-Master-release.json, made from a session of its own: in
// memory, no cookies, no cache, nothing from the window, nothing about the
// person or their music. A new version is offered only when that list is
// signed by a key pinned in the app (release-key.ts), and its installer
// only once the download matches the list byte for byte. Windows does not
// need to trust the publisher's certificate for any of this.
import { app, ipcMain, session, shell, type Session, type WebContents } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, unlinkSync } from 'node:fs';
import { access, mkdir, open, rename, stat, unlink, type FileHandle } from 'node:fs/promises';
import { release as osRelease } from 'node:os';
import { basename, extname, join } from 'node:path';
import { RELEASE_KEYS } from './release-key';
import {
  MANIFEST_NAME, MAX_MANIFEST_BYTES, ManifestError, compareVersions, readManifest,
  type Arch, type Kind, type Release, type ReleaseFile,
} from './release-manifest';

export const REPO = 'https://github.com/Jared-woodruff/J-Master';

/**
 * Where releases come from. The test scripts point this at a server on the
 * same machine (JMASTER_UPDATE_SERVER=http://127.0.0.1:port); nothing else
 * is accepted, and a list from there still needs the real signature.
 */
function server(): string {
  const o = process.env.JMASTER_UPDATE_SERVER;
  return o && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(o) ? o : REPO;
}
const testServer = () => server() !== REPO;

/** Downloads land where the person's browser puts them (a test run keeps them in its own profile). */
function downloadDir(): string {
  return testServer() ? join(app.getPath('userData'), 'downloads') : app.getPath('downloads');
}

/** The portable build runs from a launcher that says so. */
const portable = () => !!process.env.PORTABLE_EXECUTABLE_FILE;
const arch = (): Arch | null => (process.arch === 'x64' || process.arch === 'arm64' ? process.arch : null);
const kind = (): Kind => (portable() ? 'portable' : 'setup');

function windowsName(): string {
  const v = osRelease();
  if (process.platform !== 'win32') return `${process.platform} ${v}`;
  const [major, , build] = v.split('.').map(Number);
  const name = major === 10 ? (build >= 22000 ? 'Windows 11' : 'Windows 10') : 'Windows';
  return `${name} (build ${Number.isFinite(build) ? build : v})`;
}

export interface AboutInfo {
  version: string;
  arch: string;
  /** An x64 build running on an ARM64 PC. */
  emulated: boolean;
  portable: boolean;
  windows: string;
  electron: string;
  chrome: string;
  keys: { name: string; thumbprint: string; issuer: string }[];
}

function about(): AboutInfo {
  return {
    version: app.getVersion(),
    arch: process.arch,
    emulated: app.runningUnderARM64Translation === true,
    portable: portable(),
    windows: windowsName(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    keys: RELEASE_KEYS.map(({ name, thumbprint, issuer }) => ({ name, thumbprint, issuer })),
  };
}

let netSession: Session | null = null;
function updateSession(): Session {
  if (!netSession) {
    netSession = session.fromPartition('jmaster-updates', { cache: false });
    netSession.setUserAgent('J-Master', 'en');
  }
  return netSession;
}

const request = (url: string, signal: AbortSignal) => updateSession().fetch(url, {
  signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
});

class HttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}

/** The body as text, given up on past `max` bytes. */
async function readCapped(res: Response, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > max) throw new ManifestError('unreadable', 'not a release list');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export type CheckResult =
  | { status: 'current'; latest: string }
  | { status: 'available'; latest: string; date: string; notes: string; file: { name: string; size: number } | null }
  | { status: 'failed'; reason: 'offline' | 'missing' | 'unreadable' | 'unsigned' | 'invalid'; detail: string };

/** The newer release the last check found, and the file of it for this build. */
let offered: { release: Release; file: ReleaseFile } | null = null;

async function check(): Promise<CheckResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await request(`${server()}/releases/latest/download/${MANIFEST_NAME}`, ctl.signal);
    if (!res.ok) throw new HttpError(res.status);
    const release = readManifest(await readCapped(res, MAX_MANIFEST_BYTES), RELEASE_KEYS.map((k) => k.pem));
    const a = arch();
    const file = a ? release.files.find((f) => f.arch === a && f.kind === kind()) ?? null : null;
    if (compareVersions(release.version, app.getVersion()) <= 0) {
      offered = null;
      return { status: 'current', latest: release.version };
    }
    offered = file ? { release, file } : null;
    return {
      status: 'available',
      latest: release.version,
      date: release.date,
      notes: `${REPO}/releases/tag/${release.tag}`,
      file: file && { name: file.name, size: file.size },
    };
  } catch (err) {
    if (err instanceof ManifestError) return { status: 'failed', reason: err.problem, detail: err.message };
    if (err instanceof HttpError && err.status === 404) return { status: 'failed', reason: 'missing', detail: err.message };
    return { status: 'failed', reason: 'offline', detail: ctl.signal.aborted ? 'timed out' : String((err as Error)?.message ?? err) };
  } finally {
    clearTimeout(timer);
  }
}

async function sha256Of(path: string): Promise<string | null> {
  try {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

/** The file on disk is exactly the one the signed list describes. */
async function intact(path: string, file: ReleaseFile): Promise<boolean> {
  try {
    if ((await stat(path)).size !== file.size) return false;
  } catch {
    return false;
  }
  return (await sha256Of(path)) === file.sha256;
}

const exists = (p: string) => access(p).then(() => true, () => false);

/** `name` in `dir`, numbered " (2)", " (3)"… past files already there; never one of theirs. */
async function freeName(dir: string, name: string): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; n < 100; n++) {
    const full = join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    if (!(await exists(full))) return full;
  }
  throw new Error('no free file name');
}

async function createNew(dir: string, name: string): Promise<{ path: string; handle: FileHandle }> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) {
    const path = join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    try {
      return { path, handle: await open(path, 'wx') };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 99) throw err;
    }
  }
}

class MismatchError extends Error {}

export type DownloadResult =
  | { status: 'ready'; name: string; kind: Kind }
  | { status: 'failed'; reason: 'nothing' | 'busy' | 'offline' | 'mismatch' | 'cancelled' | 'disk'; detail: string };

let downloading: AbortController | null = null;
/** Bytes in flight: removed if the app quits before they are whole. */
const inFlight = new Set<string>();
/** The verified download, ready to install or show. */
let ready: { path: string; file: ReleaseFile } | null = null;

async function download(sender: WebContents): Promise<DownloadResult> {
  const o = offered;
  if (!o) return { status: 'failed', reason: 'nothing', detail: 'no newer release found' };
  if (downloading) return { status: 'failed', reason: 'busy', detail: 'already downloading' };
  const ctl = new AbortController();
  downloading = ctl;
  let part: string | null = null;
  let handle: FileHandle | null = null;
  try {
    if (ready && ready.file.sha256 === o.file.sha256 && await intact(ready.path, o.file)) {
      return { status: 'ready', name: basename(ready.path), kind: o.file.kind };
    }
    const dir = downloadDir();
    await mkdir(dir, { recursive: true });
    // Downloaded before and still whole: nothing to fetch.
    const earlier = join(dir, o.file.name);
    if (await intact(earlier, o.file)) {
      ready = { path: earlier, file: o.file };
      return { status: 'ready', name: o.file.name, kind: o.file.kind };
    }
    ({ path: part, handle } = await createNew(dir, `${o.file.name}.download`));
    inFlight.add(part);
    const res = await request(`${server()}/releases/download/${o.release.tag}/${o.file.name}`, ctl.signal);
    if (!res.ok || !res.body) throw new HttpError(res.status);
    const hash = createHash('sha256');
    let received = 0;
    let told = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.byteLength;
      if (received > o.file.size) throw new MismatchError('longer than the signed release');
      hash.update(chunk);
      // What is hashed must be what is on disk: a short write is a disk fault.
      const { bytesWritten } = await handle.write(chunk);
      if (bytesWritten !== chunk.byteLength) throw Object.assign(new Error('short write'), { code: 'EIO' });
      const now = Date.now();
      if (now - told > 150 && !sender.isDestroyed()) {
        told = now;
        sender.send('jmaster:updateProgress', { received, total: o.file.size });
      }
    }
    await handle.close();
    handle = null;
    if (received !== o.file.size || hash.digest('hex') !== o.file.sha256) {
      throw new MismatchError('different from the signed release');
    }
    const final = await freeName(dir, o.file.name);
    await rename(part, final);
    inFlight.delete(part);
    part = null;
    ready = { path: final, file: o.file };
    return { status: 'ready', name: basename(final), kind: o.file.kind };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code ?? '';
    const detail = String((err as Error)?.message ?? err);
    if (ctl.signal.aborted) return { status: 'failed', reason: 'cancelled', detail };
    if (err instanceof MismatchError) return { status: 'failed', reason: 'mismatch', detail };
    if (/^E(NOSPC|ACCES|PERM|BUSY|ROFS|EXIST|NOENT|IO)$/.test(code)) return { status: 'failed', reason: 'disk', detail };
    return { status: 'failed', reason: 'offline', detail };
  } finally {
    downloading = null;
    if (handle) await handle.close().catch(() => {});
    if (part) {
      inFlight.delete(part);
      await unlink(part).catch(() => {});
    }
  }
}

export type InstallResult = 'started' | 'busy' | 'missing' | 'mismatch' | 'failed';

async function install(isBusy: () => boolean, close: () => void): Promise<InstallResult> {
  const r = ready;
  if (!r || r.file.kind !== 'setup') return 'missing';
  if (isBusy()) return 'busy';
  // Checked again right before it runs: the file is still the signed one.
  if (!(await intact(r.path, r.file))) {
    ready = null;
    return 'mismatch';
  }
  if ((await shell.openPath(r.path)) !== '') return 'failed';
  // The installer asks to close a running J-Master; closing first spares that.
  setTimeout(close, 400);
  return 'started';
}

/** A new issue on GitHub with the versions filled in: nothing else, no audio, no paths. */
function reportProblem(): void {
  const build = `${app.getVersion()} · ${process.arch}${portable() ? ' portable' : ''}`;
  const q = new URLSearchParams({
    template: 'bug_report.yml',
    version: build,
    windows: windowsName() + (app.runningUnderARM64Translation ? ' · ARM64 PC' : ''),
  });
  void shell.openExternal(`${REPO}/issues/new?${q.toString()}`);
}

export function registerUpdates(opts: { isBusy: () => boolean; close: () => void }): void {
  let checking: Promise<CheckResult> | null = null;
  ipcMain.handle('jmaster:about', () => about());
  ipcMain.handle('jmaster:checkUpdate', () => (checking ??= check().finally(() => { checking = null; })));
  ipcMain.handle('jmaster:downloadUpdate', (e) => download(e.sender));
  ipcMain.on('jmaster:cancelUpdate', () => downloading?.abort());
  ipcMain.handle('jmaster:installUpdate', () => install(opts.isBusy, opts.close));
  ipcMain.on('jmaster:showUpdate', () => { if (ready) shell.showItemInFolder(ready.path); });
  ipcMain.on('jmaster:reportProblem', () => reportProblem());
  app.on('will-quit', () => {
    downloading?.abort();
    for (const p of inFlight) {
      try { unlinkSync(p); } catch { /* already gone */ }
    }
    inFlight.clear();
  });
}
