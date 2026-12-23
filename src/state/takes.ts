// TAKES: up to six versions of one song, told apart by letter and never by
// name, heard in step and at one loudness, and each with a stamp that says
// what to do with it. The checks propose the stamp; whoever listens decides.
//
// Nothing here changes the console: a take only goes there when it is
// opened in it, as any file is.
import { create } from 'zustand';
import { engine, type TempoInfo } from '../audio/engine';
import { PRESETS } from '../audio/dsp/params';
import { rideTips } from '../audio/analysis/ride-tips';
import { hookStart, stageOf, startIn, TakesPlayer, type TakePlace } from '../audio/takes-player';
import { judgeTake, keptAs, nextVerdict, type TakeReport, type Verdict } from '../lib/take-verdict';
import { filePathOf } from '../lib/filepath';
import { deriveDiagnosis, partsCheck, rideIssue, tempoCheck, type DiagCheck, type DiagIssue } from './diagnosis';
import { fileErrorText } from './files';
import { useStore } from './store';

export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type Letter = (typeof LETTERS)[number];
export const MAX_TAKES = LETTERS.length;
export const MAX_TAKE_SEC = 15 * 60;

export interface Take {
  id: number;
  letter: Letter;
  /** Gives the take away: only on screen once the names are revealed. */
  name: string;
  /** Waiting its turn, being read, playable with its checks still running, all known. */
  status: 'queued' | 'reading' | 'checking' | 'ready';
  durationSec: number;
  /** Null until it is measured: no take is heard before it can be matched to the others. */
  lufs: number | null;
  wave: { mins: Float32Array; maxs: Float32Array } | null;
  hookSec: number;
  /** What the checks make of it. */
  report: TakeReport | null;
  /** The stamp you gave it; null leaves the checks' own. */
  mine: Verdict | null;
  /** It has been listened to, so its letter means something by now. */
  heard: boolean;
}

export const canHear = (t: Take): boolean => t.lufs !== null;
export const verdictOf = (t: Take): Verdict | null => t.mine ?? t.report?.verdict ?? null;
/** You said so: a stamp the checks proposed is not a take you kept. */
export const isKept = (t: Take): boolean => t.mine === 'master' || t.mine === 'fix';

/**
 * Letters for the takes that can still change theirs, shuffled, so that no
 * letter says which file it is. A take that has been heard or judged keeps
 * its own; the others share what is left, from A on.
 */
export function dealLetters(
  takes: readonly { id: number; letter: Letter | null; settled: boolean }[], random: () => number = Math.random,
): Map<number, Letter> {
  const kept = takes.filter((t) => t.settled && t.letter);
  const open = takes.filter((t) => !kept.includes(t));
  const free = LETTERS.filter((l) => !kept.some((t) => t.letter === l)).slice(0, open.length);
  for (let i = free.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [free[i], free[j]] = [free[j], free[i]];
  }
  return new Map([...kept.map((t) => [t.id, t.letter!] as const), ...open.map((t, i) => [t.id, free[i]] as const)]);
}

/** Quieter than this there is next to nothing in the file: the others are not turned down to it. */
const BLANK_LUFS = -50;

/** The loudness every take is brought down to: the quietest one's. */
export function commonLufs(takes: readonly Pick<Take, 'lufs'>[]): number | null {
  const known = takes.map((t) => t.lufs).filter((l): l is number => l !== null && l > BLANK_LUFS);
  return known.length > 0 ? Math.min(...known) : null;
}

/** The gain that brings a take there. Down, or not at all: turned up, a peak could clip. */
export function levelFor(lufs: number, common: number | null): number {
  return common === null || lufs <= common ? 1 : Math.pow(10, (common - lufs) / 20);
}

type Source = { file: File | null; path: string | null };
export type NewTake = File | { name: string; path: string };

interface TakesState {
  /** In the order of their letters. */
  takes: Take[];
  /** The one let through. */
  selected: number | null;
  place: TakePlace;
  playing: boolean;
  /** The file names are on screen. */
  revealed: boolean;
  /** Counts the times the playhead was put somewhere, for the sheet to draw it again. */
  moves: number;

  add(files: readonly NewTake[]): void;
  pick(): Promise<void>;
  remove(id: number): void;
  clear(): void;
  select(id: number): void;
  /** The next take down the list (or up it). */
  step(by: 1 | -1): void;
  play(): Promise<void>;
  pause(): void;
  toggle(): void;
  setPlace(place: TakePlace): void;
  /** To a moment of the place, s from where it begins. */
  seek(at: number): void;
  nudge(sec: number): void;
  /** To a moment of one take, and to that take. */
  seekTake(id: number, sec: number): void;
  reveal(): void;
  /** Yours to keep, or no longer. */
  keep(id?: number | null): void;
  kill(id?: number | null): void;
  /** The next stamp round. */
  restamp(id: number): void;
  /** Opens a take in the console, as any file. */
  master(id?: number | null): Promise<void>;
  keptToBatch(): void;
}

export const takesPlayer = new TakesPlayer(() => engine.output());

/** Where each take came from; the audio itself is the player's. */
const sources = new Map<number, Source>();
let seq = 1;
let working = false;
/** The console's knobs at rest: a take is judged as it is, not as the console stands. */
const AT_REST = PRESETS.find((p) => p.id === 'flat')!.macros;

const bridge = () => (window as any).jmaster;
const toast = (text: string, kind?: 'run' | 'info' | 'warn' | 'fault') => useStore.getState().pushToast(text, kind);

function bytesOf(src: Source): Promise<ArrayBuffer> {
  return src.path && bridge()?.readFileByPath ? bridge().readFileByPath(src.path) : src.file!.arrayBuffer();
}

/** Something is rendering: nothing is opened or queued under it. */
export const consoleBusy = (s: ReturnType<typeof useStore.getState>): boolean =>
  s.exporting !== null || s.batchRunning || s.albumAssembling !== null;

export const useTakes = create<TakesState>((set, get) => {
  const byId = (id: number | null | undefined) => get().takes.find((t) => t.id === id);
  const patch = (id: number, p: Partial<Take>) =>
    set((s) => ({ takes: s.takes.map((t) => (t.id === id ? { ...t, ...p } : t)) }));
  const inOrder = (takes: Take[]) => takes.sort((a, b) => (a.letter < b.letter ? -1 : 1));

  /** Tells the player what there is to hear: the place in every take, and all of them at one loudness. */
  const sync = (at?: number) => {
    const { takes, place } = get();
    const ready = takes.filter(canHear);
    const common = commonLufs(ready);
    takesPlayer.setLevels(new Map(ready.map((t) => [t.id, levelFor(t.lufs!, common)])));
    takesPlayer.setStage(stageOf(place, ready), at);
    if (at !== undefined) set((s) => ({ moves: s.moves + 1 }));
  };

  /** A file that can't be a take after all. */
  const refuse = (id: number, why: string) => {
    get().remove(id);
    toast(why, 'fault');
  };

  async function read(id: number): Promise<void> {
    const name = byId(id)!.name.toUpperCase();
    patch(id, { status: 'reading' });
    let bytes: ArrayBuffer | null;
    try {
      bytes = await bytesOf(sources.get(id)!);
    } catch (err) {
      if (byId(id)) refuse(id, `CAN'T OPEN ${name} · ${fileErrorText(err)}`);
      return;
    }
    if (!byId(id)) return;
    try {
      let pcm: Awaited<ReturnType<typeof engine.decodeOnly>> | null = await engine.decodeOnly(bytes);
      bytes = null;
      if (!byId(id)) return;
      const { durationSec, clippedRuns } = pcm;
      if (!(durationSec > 0)) throw new Error('nothing in it');
      if (durationSec > MAX_TAKE_SEC) {
        refuse(id, `${name} IS OVER ${MAX_TAKE_SEC / 60} MINUTES · LEFT OUT`);
        return;
      }
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: pcm.l.length, sampleRate: engine.sampleRate });
      buffer.copyToChannel(pcm.l as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(pcm.r as Float32Array<ArrayBuffer>, 1);
      // The one copy that stays is the player's: it is read from there.
      pcm = null;
      const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
      const a = await engine.analyzeBuffers(l, r, clippedRuns);
      if (!byId(id)) return;
      const lane = a.loudness ?? null;
      takesPlayer.load(id, buffer, 0);
      patch(id, { status: 'checking', durationSec, lufs: a.lufs, wave: a.wave ?? null, hookSec: hookStart(durationSec, [], lane) });
      if (get().selected === null) get().select(id);
      sync();

      const sheet = deriveDiagnosis(a.diagnostics, a.balanceOffsetDb, a.checks, durationSec);
      const checks: DiagCheck[] = [...sheet.checks], issues: DiagIssue[] = [...sheet.issues];
      // Without a pulse to follow, the checks that need one are not run.
      const song = await engine.songOf(l, r).catch(() => null);
      if (!byId(id)) return;
      if (song) {
        const tempo: TempoInfo = { firstBeatSec: song.firstBarSec, curve: null, beats: [], downbeat: 0, ...song };
        const stereoSafe = !a.diagnostics.deadChannel && a.diagnostics.corrMean >= 0.5;
        const faults = rideTips(song.sections, song.measures ?? null, lane, AT_REST, engine.sampleRate, stereoSafe)
          .filter((x) => x.fault);
        checks.push(tempoCheck(tempo, null), partsCheck(tempo, faults));
        issues.push(...faults.map(rideIssue));
      }
      const report = judgeTake({
        lufs: a.lufs, durationSec, diagnostics: a.diagnostics, source: a.checks, lane, checks, issues,
        drift: song?.drift ?? null,
      });
      patch(id, {
        status: 'ready', report,
        hookSec: hookStart(durationSec, song?.sections ?? [], lane),
        // Kept before its checks were in: it may want fixes after all.
        mine: byId(id)!.mine === 'master' ? keptAs(report) : byId(id)!.mine,
      });
      sync();
    } catch {
      if (byId(id)) refuse(id, `CAN'T READ ${name} · UNSUPPORTED OR DAMAGED FILE`);
    }
  }

  /** One at a time, and in the order of the letters: the order of the files would give them away. */
  async function work(): Promise<void> {
    if (working) return;
    working = true;
    try {
      for (;;) {
        const next = get().takes.find((t) => t.status === 'queued');
        if (!next) break;
        await read(next.id);
      }
    } finally {
      working = false;
    }
  }

  takesPlayer.onEnded = () => set((s) => ({ playing: false, moves: s.moves + 1 }));

  return {
    takes: [],
    selected: null,
    place: 'time',
    playing: false,
    revealed: false,
    moves: 0,

    add(files) {
      const here = new Set([...sources.values()].map((s) => s.path).filter(Boolean));
      const fresh: { name: string; src: Source }[] = [];
      for (const f of files) {
        const file = f instanceof File ? f : null;
        const path = file ? filePathOf(file) : (f as { path: string }).path;
        if (path && here.has(path)) continue;
        if (path) here.add(path);
        fresh.push({ name: f.name, src: { file, path } });
      }
      if (fresh.length === 0) {
        if (files.length > 0) toast(files.length > 1 ? 'THOSE TAKES ARE HERE ALREADY' : 'THAT TAKE IS HERE ALREADY', 'info');
        return;
      }
      const room = MAX_TAKES - get().takes.length;
      const joining: Take[] = fresh.slice(0, room).map(({ name, src }) => {
        const id = seq++;
        sources.set(id, src);
        return {
          id, name, letter: 'A', status: 'queued', durationSec: 0, lufs: null, wave: null,
          hookSec: 0, report: null, mine: null, heard: false,
        };
      });
      if (fresh.length > joining.length) {
        toast(`SIX TAKES AT A TIME · ${fresh.length - joining.length} LEFT OUT`, 'warn');
      }
      if (joining.length === 0) return;
      const all = [...get().takes, ...joining];
      const letters = dealLetters(all.map((t) => ({
        id: t.id, letter: joining.includes(t) ? null : t.letter, settled: t.heard || t.mine !== null,
      })));
      set({ takes: inOrder(all.map((t) => ({ ...t, letter: letters.get(t.id)! }))) });
      void work();
    },

    async pick() {
      if (bridge()?.pickFiles) {
        let picked: { name: string; path: string }[] | null;
        try {
          picked = await bridge().pickFiles('takes');
        } catch (err) {
          toast(`CAN'T ADD TAKES · ${fileErrorText(err)}`, 'fault');
          return;
        }
        if (picked) get().add(picked);
        return;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = '.wav,.flac,.mp3,.ogg,.opus,.m4a,.aif,.aiff,audio/*';
      input.onchange = () => get().add(Array.from(input.files ?? []));
      input.click();
    },

    remove(id) {
      const { takes, selected } = get();
      const at = takes.findIndex((t) => t.id === id);
      if (at < 0) return;
      const rest = takes.filter((t) => t.id !== id);
      if (rest.length === 0) { get().clear(); return; }
      sources.delete(id);
      set({ takes: rest });
      // What was being listened to is gone: the one that takes its place is next.
      if (selected === id) {
        const next = rest.slice(at).find(canHear) ?? rest.slice(0, at).reverse().find(canHear);
        set({ selected: null });
        if (next) get().select(next.id); else get().pause();
      }
      takesPlayer.drop(id);
      sync();
    },

    clear() {
      sources.clear();
      takesPlayer.clear();
      set((s) => ({ takes: [], selected: null, place: 'time', playing: false, revealed: false, moves: s.moves + 1 }));
    },

    select(id) {
      const t = byId(id);
      if (!t || !canHear(t)) return;
      set({ selected: id });
      takesPlayer.select(id);
      if (get().playing && !t.heard) patch(id, { heard: true });
    },

    step(by) {
      const ready = get().takes.filter(canHear);
      const at = ready.findIndex((t) => t.id === get().selected);
      const next = ready[at < 0 ? 0 : Math.max(0, Math.min(ready.length - 1, at + by))];
      if (next) get().select(next.id);
    },

    async play() {
      if (get().playing) return;
      const t = byId(get().selected);
      if (!t || !canHear(t)) return;
      // One sound at a time.
      const main = useStore.getState();
      if (main.playing) main.togglePlay();
      set({ playing: true });
      if (!t.heard) patch(t.id, { heard: true });
      try {
        await takesPlayer.play();
      } catch (err) {
        set({ playing: false });
        toast(`CAN'T PLAY THE TAKES · ${fileErrorText(err)}`, 'fault');
      }
    },

    pause() {
      takesPlayer.pause();
      if (get().playing) set((s) => ({ playing: false, moves: s.moves + 1 }));
    },

    toggle() {
      if (get().playing) get().pause(); else void get().play();
    },

    setPlace(place) {
      const s = get();
      if (place === 'time' && s.place === 'time') return;
      const t = byId(s.selected);
      // Back to the whole song: at the moment of it that was being heard.
      const at = place === 'time' && t ? Math.max(0, startIn(s.place, t) + takesPlayer.position()) : 0;
      set({ place });
      sync(at);
    },

    seek(at) {
      takesPlayer.go(at);
      set((s) => ({ moves: s.moves + 1 }));
    },

    nudge(sec) {
      get().seek(takesPlayer.position() + sec);
    },

    seekTake(id, sec) {
      const t = byId(id);
      if (!t || !canHear(t)) return;
      const { place, takes } = get();
      const at = Math.min(sec, Math.max(0, t.durationSec - 0.25)) - startIn(place, t);
      // Inside the hook or the ending, to that spot in all of them; anywhere
      // else the place has been left, and it is the whole song again.
      const inside = place === 'time' || (at >= 0 && at <= stageOf(place, takes.filter(canHear)).lengthSec);
      get().select(id);
      if (inside) { get().seek(at); return; }
      set({ place: 'time' });
      sync(at + startIn(place, t));
    },

    reveal() {
      set((s) => ({ revealed: !s.revealed }));
    },

    keep(id = get().selected) {
      const t = byId(id);
      if (t) patch(t.id, { mine: isKept(t) ? null : keptAs(t.report) });
    },

    kill(id = get().selected) {
      const t = byId(id);
      if (t) patch(t.id, { mine: t.mine === 'killed' ? null : 'killed' });
    },

    restamp(id) {
      const t = byId(id);
      const now = t && verdictOf(t);
      if (!t || !now) return;
      const next = nextVerdict(now);
      // All the way round: the checks' own word again.
      patch(id, { mine: next === t.report?.verdict ? null : next });
    },

    async master(id = get().selected) {
      const t = byId(id);
      const main = useStore.getState();
      if (!t || consoleBusy(main)) return;
      const src = sources.get(t.id)!;
      main.openTakes(false);
      await main.loadFile(bytesOf(src), t.name, src.path);
    },

    keptToBatch() {
      const kept = get().takes.filter(isKept);
      const main = useStore.getState();
      if (kept.length === 0 || consoleBusy(main)) return;
      main.openTakes(false);
      main.openBatch(true);
      main.addBatchDroppedFiles(kept.map((t) => {
        const src = sources.get(t.id)!;
        // (Picked in the file dialog, it is a path; BATCH reads it from there.)
        return src.file ?? Object.assign(new File([], t.name), { path: src.path });
      }));
      // (One that is in the queue already isn't queued twice.)
      const n = useStore.getState().batchItems.length - main.batchItems.length;
      toast(n > 0 ? `${n} KEPT TAKE${n > 1 ? 'S' : ''} QUEUED IN BATCH` : 'WHAT YOU KEPT IS IN BATCH ALREADY', n > 0 ? 'run' : 'info');
    },
  };
});

/**
 * What a key does while TAKES is the sheet on top; null when it is none of
 * its business. A letter, or a number, is a take.
 */
export function takeKey(e: { code: string; key: string }): (() => void) | null {
  const s = useTakes.getState();
  // Nothing to play yet, and Space is not for the console behind the sheet.
  if (s.takes.length === 0) return e.code === 'Space' ? () => undefined : null;
  switch (e.code) {
    case 'Space': return s.toggle;
    case 'ArrowLeft': return () => s.nudge(-5);
    case 'ArrowRight': return () => s.nudge(5);
    case 'ArrowUp': return () => s.step(-1);
    case 'ArrowDown': return () => s.step(1);
    case 'Home': return () => s.seek(0);
    case 'End': return () => s.setPlace('end');
  }
  const key = e.key.toUpperCase();
  const letter = /^[1-6]$/.test(key) ? LETTERS[+key - 1] : key;
  const take = s.takes.find((t) => t.letter === letter);
  if (take) return () => s.select(take.id);
  switch (key) {
    case 'S': return () => s.setPlace('time');
    case 'H': return () => s.setPlace('hook');
    // (E is the fifth take's own letter; until there is one it does this too.)
    case 'N': case 'E': return () => s.setPlace('end');
    case 'K': return () => s.keep();
    case 'X': return () => s.kill();
    case 'R': return s.reveal;
  }
  return null;
}

useStore.subscribe((s, was) => {
  // Closed (Esc, a track that arrived, a sheet that took over), the takes
  // stop; and whatever starts the console's own transport stops them too.
  if ((was.takesOpen && !s.takesOpen) || (s.playing && !was.playing)) useTakes.getState().pause();
});
