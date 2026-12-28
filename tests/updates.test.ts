// The update check as the window keeps it: what each answer shows, what a
// failed check leaves alone, what waits while a check is out, and what is
// remembered across launches. The main process's answers are stand-ins.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { boot, sleep, type Booted } from './lib/store-harness';

let b: Booted;
let U: typeof import('../src/state/updates');
before(async () => {
  b = await boot();
  U = await import('../src/state/updates');
});
const us = () => U.useUpdates.getState();

const NOTES = 'https://github.com/Jared-woodruff/J-Master/releases/tag/v3.2.0';
const FILE = { name: 'J-Master-Setup-3.2.0-x64.exe', size: 1000 };
const AVAILABLE = { status: 'available', latest: '3.2.0', date: '2027-02-01', notes: NOTES, file: FILE };
const failed = (reason: string) => ({ status: 'failed', reason, detail: reason });

/** The main process answers each check with the next of these. */
function answers(...queue: unknown[]): { calls: number } {
  const count = { calls: 0 };
  b.bridge.checkUpdate = async () => { count.calls++; return queue.shift(); };
  return count;
}

function reset(over: Record<string, unknown> = {}): void {
  U.useUpdates.setState({
    auto: false, lastCheck: 0, phase: 'idle', checking: false, latest: null, date: null, notes: null, file: null,
    received: 0, readyName: null, readyKind: null, problem: null, ...over,
  });
  b.useStore.setState({ toasts: [] });
}

const FOUND = { phase: 'available', latest: '3.2.0', date: '2027-02-01', notes: NOTES, file: FILE } as const;
const READY = { ...FOUND, phase: 'ready', readyName: FILE.name, readyKind: 'setup', received: FILE.size } as const;

test('a newer release with a signed list is offered, and said', async () => {
  reset();
  answers(AVAILABLE);
  await us().check(false);
  assert.equal(us().phase, 'available');
  assert.equal(us().latest, '3.2.0');
  assert.deepEqual(us().file, FILE);
  assert.equal(us().lastCheck, Date.now());
  assert.equal(us().checking, false);
  assert.deepEqual(b.toasts(), ['[info] J-Master 3.2.0 is out. You can get it under About.']);
});

test('a check that fails keeps an update already found, and the download made of it', async () => {
  reset({ ...FOUND, lastCheck: 5 });
  answers(failed('offline'));
  await us().check(false);
  assert.equal(us().phase, 'available', 'still offered');
  assert.equal(us().latest, '3.2.0');
  assert.equal(us().problem, 'GitHub didn’t answer');
  assert.equal(us().lastCheck, 5, 'out of reach: the next hour tries again');
  assert.deepEqual(b.toasts(), [], 'an automatic check out of reach says nothing');

  reset({ ...READY, lastCheck: 5 });
  answers(failed('unsigned'));
  await us().check(false);
  assert.equal(us().phase, 'ready', 'the verified download stays ready');
  assert.equal(us().readyName, FILE.name);
  assert.equal(us().lastCheck, Date.now());
  assert.deepEqual(b.toasts(), ['[fault] Can’t check for updates. The release list is not signed by Jamware Records, so it was ignored.']);
});

test('with nothing found, a failed check says why, and only a real answer counts as checked', async () => {
  const cases: [string, string, boolean, string | null][] = [
    // reason, words, counts as a check, toast on an automatic check
    ['offline', 'GitHub didn’t answer', false, null],
    ['unreadable', 'What GitHub sent is not a release list', false, null],
    ['missing', 'The latest release has no signed file list', true, null],
    ['unsigned', 'The release list is not signed by Jamware Records, so it was ignored', true, 'fault'],
    ['invalid', 'The release list is signed but damaged, so it was ignored', true, 'fault'],
  ];
  for (const [reason, words, counts, autoToast] of cases) {
    reset({ lastCheck: 5 });
    answers(failed(reason));
    await us().check(false);
    assert.equal(us().phase, 'failed', reason);
    assert.equal(us().problem, words, reason);
    assert.equal(us().lastCheck, counts ? Date.now() : 5, reason);
    assert.deepEqual(b.toasts(), autoToast ? [`[${autoToast}] Can’t check for updates. ${words}.`] : [], reason);

    reset();
    answers(failed(reason));
    await us().check(true);
    assert.equal(b.toasts().length, 1, `${reason}: asked for, so always answered`);
  }
  reset();
  b.bridge.checkUpdate = async () => { throw new Error('the bridge broke'); };
  await us().check(true);
  assert.equal(us().phase, 'failed');
  assert.equal(us().checking, false);
});

test('the same version found again keeps its verified download; a newer one replaces it', async () => {
  reset(READY);
  answers(AVAILABLE);
  await us().check(true);
  assert.equal(us().phase, 'ready');
  assert.equal(us().readyName, FILE.name);
  assert.deepEqual(b.toasts(), [], 'nothing new to say');

  answers({ ...AVAILABLE, latest: '3.2.1', file: { name: 'J-Master-Setup-3.2.1-x64.exe', size: 2000 } });
  await us().check(false);
  assert.equal(us().phase, 'available');
  assert.equal(us().latest, '3.2.1');
  assert.equal(us().readyName, null);
  assert.equal(us().received, 0);
  assert.deepEqual(b.toasts(), ['[info] J-Master 3.2.1 is out. You can get it under About.']);
});

test('up to date clears an earlier offer', async () => {
  reset(READY);
  answers({ status: 'current', latest: '3.1.0' });
  await us().check(true);
  assert.equal(us().phase, 'current');
  assert.equal(us().latest, '3.1.0');
  assert.equal(us().file, null);
  assert.equal(us().readyName, null);
  assert.deepEqual(b.toasts(), ['[run] J-Master is up to date. 3.1.0 is the latest version.']);
  answers({ status: 'current', latest: '3.1.0' });
  await us().check(false);
  assert.equal(b.toasts().length, 1, 'an automatic check that finds nothing says nothing');
});

test('while a check is out, what was found stays shown and nothing else starts', async () => {
  reset(FOUND);
  let answer!: (r: unknown) => void;
  let checks = 0;
  b.bridge.checkUpdate = () => { checks++; return new Promise((ok) => { answer = ok; }); };
  let downloads = 0;
  b.bridge.downloadUpdate = async () => { downloads++; return { status: 'ready', name: FILE.name, kind: 'setup' }; };

  const out = us().check(true);
  assert.equal(us().checking, true);
  assert.equal(us().phase, 'available', 'the offer stays up while the check is out');
  await us().check(true);
  assert.equal(checks, 1, 'one check at a time');
  await us().download();
  assert.equal(downloads, 0, 'no download until the check answers');
  answer(AVAILABLE);
  await out;
  assert.equal(us().checking, false);
  await us().download();
  assert.equal(downloads, 1);
  assert.equal(us().phase, 'ready');
});

test('a download reports progress, lands verified, or goes back to the offer and says why', async () => {
  reset(FOUND);
  let progress: ((p: { received: number }) => void) | null = null;
  let unsubscribed = 0;
  b.bridge.onUpdateProgress = (cb: (p: { received: number }) => void) => { progress = cb; return () => { unsubscribed++; }; };
  b.bridge.downloadUpdate = async () => {
    progress!({ received: 400 });
    assert.equal(us().phase, 'downloading');
    assert.equal(us().received, 400);
    return { status: 'failed', reason: 'mismatch', detail: 'different from the signed release' };
  };
  await us().download();
  assert.equal(us().phase, 'available');
  assert.equal(us().received, 0);
  assert.equal(us().problem, 'The download did not match the signed release, so it was deleted');
  assert.equal(unsubscribed, 1);
  assert.deepEqual(b.toasts(), ['[fault] The download did not match the signed release, so it was deleted.']);

  b.useStore.setState({ toasts: [] });
  b.bridge.downloadUpdate = async () => ({ status: 'failed', reason: 'cancelled', detail: '' });
  await us().download();
  assert.equal(us().problem, null, 'a cancel is not a problem');
  assert.deepEqual(b.toasts(), ['[info] The download was cancelled.']);

  b.useStore.setState({ toasts: [] });
  b.bridge.downloadUpdate = async () => ({ status: 'ready', name: 'J-Master-Setup-3.2.0-x64 (2).exe', kind: 'setup' });
  await us().download();
  assert.equal(us().phase, 'ready');
  assert.equal(us().readyName, 'J-Master-Setup-3.2.0-x64 (2).exe');
  assert.equal(us().readyKind, 'setup');
  assert.deepEqual(b.toasts(), ['[run] J-Master-Setup-3.2.0-x64 (2).exe is in your Downloads folder. It matches the signed release.']);
  assert.equal(unsubscribed, 3);
});

test('install waits for a render, and a file changed since its check is not run', async () => {
  reset(READY);
  b.bridge.installUpdate = async () => 'busy';
  await us().install();
  assert.equal(us().phase, 'ready');
  assert.deepEqual(b.toasts(), ['[warn] Something is still running. Let it finish or stop it, then install.']);

  b.useStore.setState({ toasts: [] });
  b.bridge.installUpdate = async () => 'mismatch';
  await us().install();
  assert.equal(us().phase, 'available', 'offered again, to download afresh');
  assert.equal(us().readyName, null);
  assert.deepEqual(b.toasts(), ['[fault] The downloaded file has changed since it was checked, so it wasn’t run. Download it again.']);

  let runs = 0;
  b.bridge.installUpdate = async () => { runs++; return 'started'; };
  await us().install();
  assert.equal(runs, 0, 'nothing to install once the offer is back');
});

test('the daily check runs only when turned on and due', async () => {
  reset();
  const count = answers({ status: 'current', latest: '3.1.0' }, { status: 'current', latest: '3.1.0' });
  us().checkIfDue();
  await sleep(0);
  assert.equal(count.calls, 0, 'off until turned on');
  us().setAuto(true);
  await sleep(0);
  assert.equal(count.calls, 1, 'turning it on checks at once');
  us().checkIfDue();
  await sleep(0);
  assert.equal(count.calls, 1, 'not due yet');
  b.tick(U.CHECK_EVERY_MS + 1);
  us().checkIfDue();
  await sleep(0);
  assert.equal(count.calls, 2, 'due a day later');
});

test('only the switch and the time of the last check are remembered, and a clock gone back does not hold checks off', async () => {
  reset({ ...READY, auto: true, lastCheck: Date.now() });
  const saved = JSON.parse(b.mem.get('jmaster-updates')!);
  assert.deepEqual(saved.state, { auto: true, lastCheck: Date.now() });

  const restore = async (state: unknown) => {
    reset({ auto: false, lastCheck: 123 });
    b.mem.set('jmaster-updates', JSON.stringify({ state, version: 1 }));
    await U.useUpdates.persist.rehydrate();
    return { auto: us().auto, lastCheck: us().lastCheck, phase: us().phase };
  };
  assert.deepEqual(await restore({ auto: true, lastCheck: Date.now() - 1000 }), { auto: true, lastCheck: Date.now() - 1000, phase: 'idle' });
  assert.deepEqual(await restore({ auto: true, lastCheck: Date.now() + 86_400_000 }), { auto: true, lastCheck: 0, phase: 'idle' });
  assert.deepEqual(await restore({ auto: 'yes', lastCheck: 'soon' }), { auto: false, lastCheck: 0, phase: 'idle' });
  assert.deepEqual(await restore(null), { auto: false, lastCheck: 0, phase: 'idle' });
});
