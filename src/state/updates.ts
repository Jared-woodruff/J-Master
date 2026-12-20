// The update check, as the window sees it. Off until the person turns it
// on; then once a day, or whenever they ask. The main process does the
// asking and the checking (electron/updates.ts): this keeps the answer and
// says it in the console's words.
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useStore } from './store';

/** What the last answer was. An update once found stays found while the
 * next check is out, and when that check fails. */
export type UpdatePhase = 'idle' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';

type CheckResult =
  | { status: 'current'; latest: string }
  | { status: 'available'; latest: string; date: string; notes: string; file: { name: string; size: number } | null }
  | { status: 'failed'; reason: 'offline' | 'missing' | 'unreadable' | 'unsigned' | 'invalid'; detail: string };

type DownloadResult =
  | { status: 'ready'; name: string; kind: 'setup' | 'portable' }
  | { status: 'failed'; reason: 'nothing' | 'busy' | 'offline' | 'mismatch' | 'cancelled' | 'disk'; detail: string };

/** A day between automatic checks, give or take the hour the app was opened. */
export const CHECK_EVERY_MS = 20 * 60 * 60 * 1000;

interface UpdateState {
  /** Check once a day by itself. Off until the person turns it on. */
  auto: boolean;
  /** When the last check answered (ms since 1970), 0 for never. */
  lastCheck: number;
  phase: UpdatePhase;
  /** A check is out. */
  checking: boolean;
  /** The newest version the last check saw. */
  latest: string | null;
  date: string | null;
  notes: string | null;
  /** The file of the new version for this build (installer or portable). */
  file: { name: string; size: number } | null;
  received: number;
  /** The verified download, by name. */
  readyName: string | null;
  readyKind: 'setup' | 'portable' | null;
  /** What went wrong last, in words. */
  problem: string | null;

  setAuto(on: boolean): void;
  check(manual: boolean): Promise<void>;
  /** The automatic check, when one is due. */
  checkIfDue(): void;
  download(): Promise<void>;
  cancel(): void;
  install(): Promise<void>;
  showInFolder(): void;
}

const bridge = () => (window as any).jmaster as Record<string, any> | undefined;
const toast = (text: string, kind: 'info' | 'run' | 'warn' | 'fault') => useStore.getState().pushToast(text, kind);

const CHECK_PROBLEM: Record<string, string> = {
  offline: 'GITHUB DID NOT ANSWER',
  missing: 'THE LATEST RELEASE HAS NO SIGNED FILE LIST',
  unreadable: 'GITHUB SENT SOMETHING THAT IS NOT A RELEASE LIST',
  unsigned: 'THE RELEASE LIST IS NOT SIGNED BY JAMWARE RECORDS · IGNORED',
  invalid: 'THE RELEASE LIST IS SIGNED BUT DAMAGED · IGNORED',
};

const DOWNLOAD_PROBLEM: Record<string, string> = {
  nothing: 'CHECK FOR UPDATES FIRST',
  busy: 'ALREADY DOWNLOADING',
  offline: 'THE DOWNLOAD STOPPED · GITHUB DID NOT ANSWER',
  mismatch: 'THE DOWNLOAD DID NOT MATCH THE SIGNED RELEASE · DELETED',
  cancelled: 'DOWNLOAD CANCELLED',
  disk: 'THE DOWNLOAD COULD NOT BE SAVED',
};

export const useUpdates = create<UpdateState>()(persist((set, get) => ({
  auto: false,
  lastCheck: 0,
  phase: 'idle',
  checking: false,
  latest: null,
  date: null,
  notes: null,
  file: null,
  received: 0,
  readyName: null,
  readyKind: null,
  problem: null,

  setAuto(on) {
    set({ auto: on });
    if (on) void get().check(false);
  },

  async check(manual) {
    const b = bridge();
    if (!b?.checkUpdate || get().checking || get().phase === 'downloading') return;
    set({ checking: true });
    let r: CheckResult;
    try {
      r = await b.checkUpdate();
    } catch (err) {
      r = { status: 'failed', reason: 'offline', detail: String(err) };
    }
    // Read again: INSTALL can run while the check is out.
    const s = get();
    if (r.status === 'current') {
      set({
        checking: false, phase: 'current', latest: r.latest, date: null, notes: null, file: null,
        readyName: null, readyKind: null, received: 0, problem: null, lastCheck: Date.now(),
      });
      if (manual) toast(`J-MASTER IS UP TO DATE · ${r.latest}`, 'run');
    } else if (r.status === 'available') {
      // A verified download of this very version stays ready.
      const keepReady = s.phase === 'ready' && s.latest === r.latest;
      set({
        checking: false, phase: keepReady ? 'ready' : 'available', latest: r.latest, date: r.date, notes: r.notes,
        file: r.file, problem: null, lastCheck: Date.now(),
        ...(keepReady ? {} : { readyName: null, readyKind: null, received: 0 }),
      });
      if (!keepReady) toast(`J-MASTER ${r.latest} IS OUT · SIGNED BY JAMWARE RECORDS`, 'info');
    } else {
      const words = CHECK_PROBLEM[r.reason] ?? 'UPDATE CHECK FAILED';
      // A list that fails its signature is worth saying even unasked;
      // GitHub out of reach, or a Wi-Fi sign-in page in its place, is not
      // (and the next hour tries again).
      const passing = r.reason === 'offline' || r.reason === 'unreadable';
      // An update already found stays on offer: its list was signed, and the
      // main process still holds it. The failed check only says so.
      const known = s.phase === 'available' || s.phase === 'ready';
      set({ checking: false, problem: words, ...(known ? {} : { phase: 'failed' }), ...(passing ? {} : { lastCheck: Date.now() }) });
      if (manual || r.reason === 'unsigned' || r.reason === 'invalid') {
        toast(`UPDATE CHECK · ${words}`, passing || r.reason === 'missing' ? 'warn' : 'fault');
      }
    }
  },

  checkIfDue() {
    const s = get();
    if (s.auto && Date.now() - s.lastCheck > CHECK_EVERY_MS) void s.check(false);
  },

  async download() {
    const b = bridge();
    const s = get();
    if (!b?.downloadUpdate || s.checking || s.phase !== 'available' || !s.file) return;
    set({ phase: 'downloading', received: 0, problem: null });
    const off = b.onUpdateProgress?.((p: { received: number }) => set({ received: p.received }));
    let r: DownloadResult;
    try {
      r = await b.downloadUpdate();
    } catch (err) {
      r = { status: 'failed', reason: 'offline', detail: String(err) };
    } finally {
      off?.();
    }
    if (r.status === 'ready') {
      set({ phase: 'ready', readyName: r.name, readyKind: r.kind, received: s.file.size });
      toast(`VERIFIED · ${r.name.toUpperCase()} MATCHES THE SIGNED RELEASE`, 'run');
    } else {
      const words = DOWNLOAD_PROBLEM[r.reason] ?? 'THE DOWNLOAD FAILED';
      set({ phase: 'available', received: 0, problem: r.reason === 'cancelled' ? null : words });
      toast(words, r.reason === 'mismatch' ? 'fault' : r.reason === 'cancelled' ? 'info' : 'warn');
    }
  },

  cancel() {
    bridge()?.cancelUpdate?.();
  },

  async install() {
    const b = bridge();
    if (!b?.installUpdate || get().phase !== 'ready') return;
    const r: string = await b.installUpdate().catch(() => 'failed');
    if (r === 'started') {
      toast('INSTALLER STARTED · J-MASTER IS CLOSING', 'run');
    } else if (r === 'busy') {
      toast('FINISH OR STOP THE RENDER FIRST, THEN INSTALL', 'warn');
    } else if (r === 'mismatch') {
      set({ phase: 'available', readyName: null, readyKind: null, received: 0, problem: 'THE DOWNLOADED FILE CHANGED · DOWNLOAD IT AGAIN' });
      toast('THE DOWNLOADED FILE CHANGED SINCE IT WAS CHECKED · NOT RUN', 'fault');
    } else {
      toast('THE INSTALLER DID NOT START', 'warn');
    }
  },

  showInFolder() {
    bridge()?.showUpdate?.();
  },
}), {
  name: 'jmaster-updates',
  version: 1,
  storage: createJSONStorage(() => localStorage),
  partialize: (s) => ({ auto: s.auto, lastCheck: s.lastCheck }) as UpdateState,
  merge: (persisted, current) => {
    const p = (persisted && typeof persisted === 'object' ? persisted : {}) as Partial<UpdateState>;
    const last = typeof p.lastCheck === 'number' && Number.isFinite(p.lastCheck) && p.lastCheck > 0 ? p.lastCheck : 0;
    // A clock that went backwards must not hold off the next check for years.
    return { ...current, auto: p.auto === true, lastCheck: last > Date.now() ? 0 : last };
  },
}));
