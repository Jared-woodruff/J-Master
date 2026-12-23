// SIT IN: the song's stems as faders, and what you sing or play over it.
//
// The faders are the track's own corrections: the console keeps them, and
// undoes them. What they move is here: the stems that were read, the takes
// that were recorded, the microphone. None of that is undone, and none of it
// has a sound of its own: the engine holds every lane as a layer over the
// song, and one mix of them is both what plays and what is written.
import { engine } from '../audio/engine';
import { TAKE, sameSound, soundMark, type Layer } from '../audio/layers';
import { laneWave, type Laid, type LaneWave } from '../audio/analysis/stem-fit';
import { oneSound } from '../audio/dsp/sit';
import { inputProblem, type InputDevice } from '../audio/recorder';
import { encodeTake, takePlace } from '../audio/wav';
import {
  APART, MAX_STEMS, REST, ROOM_START, STEM, asVersion, cutRecording, faderOf, isApart, isPartName, lastLaneNumber, nextTakeNumber, punchIn,
  readStemNames, songReplaced, versionOf, withFader,
  type DeskStem, type DeskTake, type Fader, type Faders, type SavedDesk, type Version,
} from '../lib/desk';
import { filePathOf, isAudioName } from '../lib/filepath';
import { unzip, zipEntries, type ZipEntry } from '../lib/unzip';
import { keptRange } from '../audio/dsp/params';
import { baseName, fileErrorText, folderOf } from './files';
import type { JMasterState } from './store';

/** A dropped file, or one that was picked by its path. */
export type DeskFile = File | { name: string; path: string };

export interface DeskState {
  /** SIT IN: the strip under the waveform. */
  deskOpen: boolean;
  deskStems: DeskStem[];
  deskTakes: DeskTake[];
  /** Lanes heard on their own: a way of listening, never in a master. */
  deskSolo: string[];
  /** Every lane as it is drawn, by its id. */
  deskWaves: Readonly<Record<string, LaneWave>>;
  /** Files being read for the desk: how many of them are in, and what is going on. */
  deskReading: { done: number; total: number; name: string } | null;
  /** How loud the song goes into the master with the desk as it is; null when that is its file's own loudness. */
  deskLufs: number | null;

  /** The microphone that is open. */
  deskInput: InputDevice | null;
  deskInputs: InputDevice[];
  deskInputOpening: boolean;
  /** Why none is, when one was asked for. */
  deskInputFault: 'blocked' | 'none' | 'busy' | null;
  /** The one that was chosen (kept between sessions). */
  deskMic: InputDevice | null;
  /** What the TIMING check found each one's figures to be wrong by, s, by its name (kept between sessions). */
  deskTimings: Readonly<Record<string, number>>;
  deskCountIn: boolean;
  /** The tape runs: for a take (you come in at `fromSec`), or for the TIMING check. */
  deskRolling: { kind: 'take' | 'timing'; fromSec: number; /** The beats counted before that, s. */ counts: number[] } | null;

  openDesk(open: boolean): void;
  /** Lays files over the song: its stems (a ZIP of them too), a take of J-Master's own, or any one sound on top. */
  addToDesk(files?: DeskFile[]): Promise<void>;
  /** Takes a stem or a take off again. */
  removeLane(id: string): void;
  removeStems(): void;
  setFader(id: string, patch: Partial<Fader>): void;
  toggleSolo(id: string): void;
  setVersion(version: Version): void;
  /** Opens a microphone: the one named, or the one used last. False when there is none to be had. */
  openMic(id?: string): Promise<boolean>;
  closeMic(): void;
  refreshMics(): Promise<void>;
  setCountIn(on: boolean): void;
  /** Rolls the song and records; or ends the recording under way. */
  recordTake(): Promise<void>;
  checkTiming(): Promise<void>;
}

/** The desk of a song that has just loaded. */
export const EMPTY_DESK = {
  deskStems: [], deskTakes: [], deskSolo: [], deskWaves: {}, deskReading: null, deskLufs: null, deskRolling: null,
} satisfies Partial<DeskState>;

export interface DeskKit {
  /** One undo step before the faders change. */
  record(field: string): void;
  /** Changes the faders as they are now and in every step undo and redo can go to: a lane that arrives or goes does so in all of them. */
  amend(change: (faders: Faders) => Faders): void;
  /** The console as it stands goes to the audio. */
  push(): void;
  /** What is running that a recording would get in the way of (THE EXPORT). */
  busy(s: JMasterState): string | null;
  /** Whatever else sounds, or writes down what the knobs do, ends. */
  hush(): void;
}

type Setter = (p: Partial<JMasterState> | ((s: JMasterState) => Partial<JMasterState>)) => void;
type Getter = () => JMasterState;

/** What the lanes may take up, all together. */
const MOST_BYTES = 1.2e9;
const SILENT = Math.pow(10, -60 / 20);
/** A scrap shorter than this is no take. */
const LEAST_TAKE_SEC = 0.5;

const bytesOf = (l: Layer): number => 2 * (l.l.length + (l.r === l.l ? 0 : l.r.length));
const isSilent = (l: Float32Array, r: Float32Array): boolean => {
  for (const x of [l, r]) for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > SILENT) return false;
  return true;
};
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 'S'}`;
const omit = <T,>(o: Readonly<Record<string, T>>, id: string): Record<string, T> => {
  const { [id]: _gone, ...rest } = o;
  return rest;
};
const bridge = (): any => (window as any).jmaster;
/** What a file is called, wherever it is kept. */
const calledIn = (x: { path: string | null; file?: string; entry?: string }): string => baseName(x.entry ?? x.path ?? x.file ?? '').toLowerCase();
const listed = (names: string[]): string => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} AND ${names.at(-1)}`);
/** Lanes a project came back without: their files are gone, or hold another sound by now. */
function lostWords(lanes: readonly { name: string }[], other: boolean): string {
  const one = lanes.length === 1, those = lanes.length > 3 ? `${lanes.length} STEMS AND TAKES` : listed(lanes.map((x) => x.name));
  return [
    other ? `ANOTHER SOUND IS WHERE ${those} ${one ? 'WAS' : 'WERE'}` : `${those} NOT FOUND WHERE ${one ? 'IT WAS' : 'THEY WERE'}`,
    `${one ? 'ITS FADER MOVES' : 'THEIR FADERS MOVE'} NOTHING UNTIL YOU ADD THE ${one ? 'FILE' : 'FILES'} ${!other ? 'AGAIN' : one ? 'IT WAS' : 'THEY WERE'}`,
  ].join(' · ');
}

/** Something on the desk is still on its way: a master made now would go out without it, or with it as it was. */
export function deskWaits(s: DeskState): string | null {
  if (s.deskRolling) return s.deskRolling.kind === 'take' ? 'THE RECORDING IS STILL RUNNING' : 'THE TIMING CHECK IS STILL RUNNING';
  if (s.deskReading) return 'WHAT GOES OVER THE SONG IS STILL BEING READ';
  const take = s.deskTakes.find((t) => t.status === 'sitting' || t.working);
  return take ? `${take.name} IS STILL BEING WORKED IN` : null;
}

/** Anything of the song's own lies over it, or is about to. */
export const deskInUse = (s: DeskState): boolean => s.deskStems.length > 0 || s.deskTakes.length > 0 || !!s.deskReading;

/** One file to lay over the song, wherever it comes from. */
interface Found {
  /** What it is called, and where it is kept: the file, or its place in a ZIP. */
  name: string;
  file: string;
  path: string | null;
  entry?: string;
  read(): Promise<ArrayBuffer>;
}

/** The sounds in a file: itself, or what a ZIP holds. */
async function soundsIn(f: DeskFile): Promise<Found[]> {
  const dropped = f instanceof Blob ? f : null;
  const path = dropped ? filePathOf(dropped as File) : (f as { path: string }).path;
  const whole = async (): Promise<ArrayBuffer> => (dropped ? dropped.arrayBuffer() : bridge().readFileByPath(path));
  if (!/\.zip$/i.test(f.name)) return [{ name: f.name, file: f.name, path, read: whole }];
  const zip = dropped ?? new Blob([await whole()]);
  // (A Mac's ZIP holds a shadow of every file beside it.)
  return (await zipEntries(zip)).filter((e) => isAudioName(e.name) && !/(^|\/)(__MACOSX\/|\.)/.test(e.name))
    .map((e) => ({ name: e.name, file: f.name, path, entry: e.name, read: () => unzip(zip, e) }));
}

export function createDesk(set: Setter, get: Getter, kit: DeskKit) {
  /** Bumped by whatever makes the reading under way pointless. */
  let run = 0;
  let laneSeq = 0;
  /** Each take as it was recorded. */
  const raws = new Map<string, Layer>();
  /** Each take as it sits in the song: how it was asked for, and where it lies now. */
  const sat = new Map<string, { key: string; layer: Layer; at: number }>();
  /** A project's desk that is still being read: a save meanwhile keeps it. */
  let coming: SavedDesk | null = null;
  /** The microphone is to be closed as soon as the tape has run out. */
  let closing = false;
  /** Bumped when a microphone is asked for, or closed: one still on its way isn't wanted any more. */
  let micAsked = 0;

  const fs = () => engine.sampleRate;
  const laid = () => [...get().deskStems, ...get().deskTakes].reduce((n, x) => n + bytesOf(engine.layer(x.id) ?? raws.get(x.id) ?? NOTHING), 0);
  /** Whether this is the sound that stem, or that take, was made of. */
  const isStem = (x: Pick<DeskStem, 'laid'>, sound: Layer, mark = soundMark(sound)): boolean => x.laid?.length === sound.l.length && sameSound(x.laid.mark, mark);
  const isTake = (t: Pick<DeskTake, 'lengthSec' | 'mark'>, sound: Layer, mark = soundMark(sound)): boolean =>
    Math.abs(t.lengthSec * fs() - sound.l.length) < 2 && sameSound(t.mark, mark);

  // ── takes: worked into the song, and moved with their faders ─────────
  const askedFor = (f: Fader): string => (f.raw ? 'raw' : `room ${f.room ?? ROOM_START}`);
  const placeOf = (t: DeskTake, f: Fader): number => t.at + Math.round(((f.nudge ?? 0) / 1000) * fs());

  let synced: { faders: Faders | null; takes: DeskTake[] | null } = { faders: null, takes: null };
  /** Brings every take in line with its controls, whoever moved them (a hand, an undo, a project). */
  function sync(): void {
    const s = get();
    if (s.faders === synced.faders && s.deskTakes === synced.takes) return;
    synced = { faders: s.faders, takes: s.deskTakes };
    for (const t of s.deskTakes) {
      const mine = sat.get(t.id);
      if (!mine) continue;
      const at = placeOf(t, faderOf(s.faders, t.id));
      if (at === mine.at) continue;
      mine.at = at;
      engine.setLayer({ ...mine.layer, at });
    }
    void work();
  }

  let working = false;
  /** One take after the other; one whose room is still being turned is done again with where it got to. */
  async function work(): Promise<void> {
    if (working) return;
    working = true;
    try {
      for (;;) {
        const s = get();
        const t = s.deskTakes.find((x) => raws.has(x.id) && sat.get(x.id)?.key !== askedFor(faderOf(s.faders, x.id)));
        if (!t) return;
        const f = faderOf(s.faders, t.id), key = askedFor(f), raw = raws.get(t.id)!;
        if (t.status === 'ready' && !t.working) patchTake(t.id, { working: true });
        const from = t.at / fs();
        let got: { layer: Layer; wave: LaneWave };
        try {
          got = await engine.sitTake(raw, {
            room: f.raw ? 0 : f.room ?? ROOM_START, raw: !!f.raw,
            // A file laid on top comes at its own level until it is made to sit.
            songLufs: t.recorded || !f.raw ? engine.loudAround(from, from + t.lengthSec) : null,
          });
        } catch {
          if (raws.get(t.id) !== raw) continue;
          get().pushToast(`${t.name} COULDN'T BE WORKED IN · IT PLAYS AS IT WAS RECORDED`, 'warn');
          got = { layer: raw, wave: laneWave(raw) };
        }
        // Taken off, or another song loaded, meanwhile.
        if (raws.get(t.id) !== raw) continue;
        const at = placeOf(t, faderOf(get().faders, t.id));
        sat.set(t.id, { key, layer: got.layer, at });
        engine.setLayer({ ...got.layer, at });
        set((st) => ({ deskWaves: { ...st.deskWaves, [t.id]: got.wave } }));
        patchTake(t.id, { status: 'ready', working: undefined });
        kit.push();
      }
    } finally {
      working = false;
    }
  }

  const patchTake = (id: string, p: Partial<DeskTake>) =>
    set((st) => ({ deskTakes: st.deskTakes.map((t) => (t.id === id ? { ...t, ...p } : t)) }));

  /** A sound goes on top of the song, and is worked in. */
  function addTake(t: Omit<DeskTake, 'id' | 'status' | 'lengthSec' | 'mark'>, sound: Layer, controls: Partial<Fader> = {}): string {
    const id = `${TAKE}${++laneSeq}`;
    raws.set(id, { ...sound, id, at: t.at });
    if (Object.keys(controls).length > 0) kit.amend((f) => withFader(f, id, controls));
    const lane: DeskTake = { ...t, id, lengthSec: sound.l.length / fs(), mark: soundMark(sound), status: 'sitting' };
    set((st) => ({ deskTakes: [...st.deskTakes, lane] }));
    sync();
    return id;
  }

  // ── stems: read, laid over the song, and what they leave of it ───────
  /** What the stems leave of the song, drawn again after some came or went. */
  async function drawRest(current: () => boolean): Promise<void> {
    if (!deskInUse(get()) && !get().deskRolling) return;
    const wave = await engine.restWave().catch(() => null);
    if (wave && current()) set((st) => ({ deskWaves: { ...st.deskWaves, [REST]: wave } }));
  }

  /** Lays these stems, and gives them their lanes: the one it had, where it had one. */
  function layStems(lanes: DeskStem[], layers: Layer[], waves: LaneWave[]): void {
    const drawn: Record<string, LaneWave> = {};
    lanes.forEach((lane, i) => {
      engine.setLayer({ ...layers[i], id: lane.id });
      drawn[lane.id] = waves[i];
    });
    set((st) => ({
      deskStems: [...st.deskStems.map((x) => lanes.find((y) => y.id === x.id) ?? x), ...lanes.filter((x) => !st.deskStems.some((y) => y.id === x.id))],
      deskWaves: { ...st.deskWaves, ...drawn },
    }));
  }

  /** Why nothing can be laid over the song now; null when it can. */
  function refused(s: JMasterState, what: string): string | null {
    if (!s.loaded || !s.source) return 'LOAD THE SONG FIRST · ITS STEMS AND TAKES GO OVER IT';
    if (s.loading) return 'THE SONG IS STILL LOADING';
    if (s.repairing) return `THE DRIFT REPAIR IS STILL RUNNING · ${what} WHEN IT LANDS`;
    if (s.driftRepair) return 'STEMS AND TAKES GO OVER THE FILE ITSELF · TAKE THE DRIFT REPAIR OFF, OR SAVE IT AS A WAV AND OPEN THAT';
    const busy = kit.busy(s);
    return busy ? `${busy} IS STILL RUNNING · ${what} WHEN IT LANDS` : null;
  }

  /** A run is about to read what lies over the song: nothing of it changes until it has. (The faders were read when it began.) */
  function held(s: JMasterState): boolean {
    const busy = kit.busy(s);
    if (!busy) return false;
    // (Said once, not at every step of a drag.)
    const why = `${busy} IS STILL RUNNING · CHANGE IT WHEN IT LANDS`;
    if (!s.toasts.some((t) => t.text === why)) s.pushToast(why, 'warn');
    return true;
  }

  const slice: DeskState = {
    ...EMPTY_DESK,
    deskOpen: false,
    deskInput: null, deskInputs: [], deskInputOpening: false, deskInputFault: null,
    deskMic: null, deskTimings: {}, deskCountIn: true,

    openDesk(open) {
      if (open === get().deskOpen) return;
      if (open) {
        // One strip at a time under the waveform.
        get().openRide(false);
        set({ deskOpen: true });
        return;
      }
      // Nothing listens, and nothing is left out, out of sight.
      get().closeMic();
      const solo = get().deskSolo.length > 0;
      set({ deskOpen: false, deskSolo: [] });
      if (solo) kit.push();
    },

    async addToDesk(files) {
      const why = refused(get(), 'ADD THEM') ?? (get().deskReading ? 'STILL READING THE LAST ONES · ADD THESE WHEN THEY ARE IN' : null);
      if (why) { get().pushToast(why, 'warn'); return; }
      const source = get().source!;
      if (!files) {
        try {
          files = (await bridge()?.pickFiles?.('stems')) ?? undefined;
        } catch (err) {
          get().pushToast(`CAN'T ADD THEM · ${fileErrorText(err)}`, 'fault');
          return;
        }
        // (Something else may have begun behind the dialog.)
        if (!files || get().source !== source || refused(get(), 'ADD THEM') || get().deskReading) return;
      }
      if (files.length === 0) return;
      const mine = ++run;
      const current = () => mine === run && get().source === source;
      const notes: string[] = [];
      const unread: string[] = [];
      get().openDesk(true);
      set({ deskReading: { done: 0, total: files.length, name: files[0].name } });
      try {
        // What there is, and what of it is here already.
        const found: Found[] = [];
        for (const f of files) {
          try { found.push(...await soundsIn(f)); } catch (err) { unread.push(`${f.name.toUpperCase()} · ${fileErrorText(err)}`); }
          if (!current()) return;
        }
        const keyOf = (x: { file: string; path: string | null; entry?: string }) => `${x.path ?? x.file}|${x.entry ?? ''}`;
        const have = new Set(get().deskStems.filter((x) => !x.missing).map(keyOf));
        const fresh = found.filter((x) => !have.has(keyOf(x)));
        const names = readStemNames(fresh.map((x) => x.name), source.name);

        const lanes: DeskStem[] = [], layers: Layer[] = [];
        // Files a project could not find go back to the lanes that lost them.
        const back: DeskStem[] = [], backLayers: Layer[] = [], home: string[] = [];
        const lostTakes = () => get().deskTakes.filter((t) => t.status === 'missing');
        const lostStems = () => get().deskStems.filter((y) => y.missing && !back.some((z) => z.id === y.id));
        const full = () => get().deskStems.length + lanes.length >= MAX_STEMS;
        let bytes = laid(), silent = 0, over = 0, takes = 0, here = found.length - fresh.length;
        for (let i = 0; i < fresh.length; i++) {
          const x = fresh[i];
          set({ deskReading: { done: i, total: fresh.length, name: baseName(x.name) } });
          if (bytes > MOST_BYTES) { over++; continue; }
          let sound: { l: Float32Array; r: Float32Array };
          let place: ReturnType<typeof takePlace>;
          try {
            const data = await x.read();
            if (!current()) return;
            place = takePlace(data);
            // With every stem's fader taken there is still room for what needs none: a recording, a lane that lost its
            // file, one sound to lay on top. Of the rest nothing more has to be known.
            if (full() && !place && fresh.length > 1 && lostStems().length + lostTakes().length === 0) { over++; continue; }
            sound = await engine.decodeOnly(data);
          } catch (err) {
            if (!current()) return;
            unread.push(`${baseName(x.name).toUpperCase()} · ${fileErrorText(err)}`);
            continue;
          }
          if (!current()) return;
          if (isSilent(sound.l, sound.r)) { silent++; continue; }
          const layer = engine.pack(`${STEM}${laneSeq + 1}`, sound.l, sound.r), mark = soundMark(layer);
          // (One file may lie at several places.)
          const missed = lostTakes().filter((t) => isTake(t, layer, mark));
          if (missed.length > 0) {
            for (const t of missed) {
              raws.set(t.id, { ...layer, id: t.id, at: t.at });
              patchTake(t.id, { status: 'sitting', path: x.entry ? null : x.path });
              home.push(t.name);
            }
            sync();
            bytes += bytesOf(layer);
            continue;
          }
          if (place) {
            // One of ours comes home: it says itself where it goes. One that is there already isn't laid over itself.
            const at = Math.round((place.at * fs()) / place.sampleRate);
            if (get().deskTakes.some((t) => Math.abs(t.at - at) < 2 && isTake(t, layer, mark))) { here++; continue; }
            addTake({ name: `TAKE ${nextTakeNumber(get().deskTakes)}`, path: x.entry ? null : x.path, recorded: true, at }, layer);
            bytes += bytesOf(layer);
            takes++;
            continue;
          }
          const same = lostStems().filter((y) => isStem(y, layer, mark));
          if (same.length > 0) {
            const { missing: _found, entry: _was, ...lane } = same.find((y) => calledIn(y) === calledIn(x)) ?? same[0];
            back.push({ ...lane, file: x.file, path: x.path, ...(x.entry ? { entry: x.entry } : {}) });
            backLayers.push(layer);
            bytes += bytesOf(layer);
            home.push(lane.name);
            continue;
          }
          if (full() && fresh.length > 1) { over++; continue; }
          const id = `${STEM}${++laneSeq}`;
          bytes += bytesOf(layer);
          layers.push(layer);
          lanes.push({ id, name: names[i].name, kind: names[i].kind, file: x.file, path: x.path, ...(x.entry ? { entry: x.entry } : {}) });
        }
        if (here > 0) notes.push(`${here} ${here === 1 ? 'WAS' : 'WERE'} HERE ALREADY`);
        if (silent > 0) notes.push(`${silent} WITH NOTHING ON ${silent === 1 ? 'IT' : 'THEM'} LEFT OUT`);
        if (over > 0) notes.push(`${over} LEFT OUT, THE DESK HOLDS ${MAX_STEMS}`);

        if (back.length > 0) {
          // They lie where they lay: the master is again what it was, to the sample.
          const { fit, waves } = await engine.fitStems(backLayers, back.map((x) => x.laid!));
          if (!current()) return;
          layStems(back, fit.layers, waves);
          if (back.some(isApart)) kit.amend((f) => withFader(f, REST, { mute: true }));
        }
        if (home.length > 0) {
          get().pushToast(`${home.length > 3 ? plural(home.length, 'FILE') : listed(home)} BACK ON ${home.length === 1 ? 'ITS LANE' : 'THEIR LANES'}`, 'run');
        }

        // A mix without the voice holds what its own parts hold: once is enough.
        const parts = [...get().deskStems, ...lanes].filter((s) => s.kind === 'part').length;
        for (let i = lanes.length - 1; i >= 0; i--) {
          if (lanes[i].kind !== 'instrumental' || parts < 2) continue;
          lanes.splice(i, 1); layers.splice(i, 1);
          notes.push('THE INSTRUMENTAL LEFT OUT, ITS PARTS ARE HERE');
        }

        if (lanes.length > 0) {
          set({ deskReading: { done: fresh.length, total: fresh.length, name: 'LAYING THEM OVER THE SONG' } });
          const { fit, waves } = await engine.fitStems(layers);
          if (!current()) return;
          const at = (keep: (i: number) => boolean) => lanes.map((_, i) => i).filter(keep);
          const inIt = at((i) => fit.inSong[i] && !fit.whole[i]), whole = at((i) => fit.whole[i]);
          const not = at((i) => !fit.inSong[i] && !fit.whole[i]);
          const lay = (which: number[], as: (lane: DeskStem) => DeskStem = (lane) => lane) =>
            layStems(which.map((i) => ({ ...as(lanes[i]), laid: { ...fit.laid[i], length: layers[i].l.length, mark: soundMark(layers[i]) } })),
              which.map((i) => fit.layers[i]), which.map((i) => waves[i]));

          if (whole.length > 0) notes.push(lanes.length === 1 ? 'THAT IS THE SONG ITSELF · NOTHING ADDED' : 'THE WHOLE SONG LEFT OUT');
          if (inIt.length > 0 && get().deskStems.length >= MAX_STEMS) {
            // It was let in to see whether it goes on top: it is one more stem.
            notes.push(`${inIt.length} LEFT OUT, THE DESK HOLDS ${MAX_STEMS}`);
          } else if (inIt.length > 0) {
            lay(inIt);
            if (not.length > 0) notes.push(`${not.length} NOT IN THIS SONG LEFT OUT`);
            get().pushToast([`${plural(inIt.length, 'STEM')} LAID OVER THE SONG · REST IS WHAT THEY LEAVE OUT`, ...notes.splice(0)].join(' · '), 'run');
          } else if (fresh.length === 1 && not.length > 0) {
            // One sound that isn't in the song goes on top of it: from the top when it is as long as the song, else from the playhead.
            const lane = lanes[0], long = layers[0].l.length > 0.9 * source.durationSec * fs();
            const from = long ? 0 : Math.round(get().playheadSec * fs());
            addTake({ name: lane.name, path: lane.entry ? null : lane.path, recorded: false, at: from }, layers[0], { raw: true });
            get().pushToast(`${lane.name} LAID ON TOP, FROM ${long ? 'THE TOP' : 'THE PLAYHEAD'} · IT ISN'T IN THIS SONG`, 'run');
          } else if (not.length > 1 && fit.alike > 0.5 && not.filter((i) => isPartName(lanes[i].name)).length > 1 && get().deskStems.length === 0) {
            // The song made again, part by part: its parts can't be turned down in the file, but they can play in its place.
            kit.amend((f) => withFader(f, REST, { mute: true }));
            lay(not, (lane) => ({ ...lane, id: lane.id.replace(STEM, APART) }));
            get().pushToast(`THESE ${not.length} STEMS ARE ANOTHER RENDER OF THE SONG, NOT CUT FROM THIS FILE · THEY PLAY IN ITS PLACE`, 'warn');
          } else if (not.length > 0) {
            get().pushToast(`NOT STEMS OF THIS SONG · NOTHING ADDED${not.length > 1 ? ' · DROP ONE BY ITSELF TO LAY IT ON TOP' : ''}`, 'warn');
          }
        }
        if (takes > 0) get().pushToast(`${plural(takes, 'TAKE')} BACK WHERE ${takes === 1 ? 'IT WAS' : 'THEY WERE'} RECORDED`, 'run');
        if (notes.length > 0) get().pushToast(notes.join(' · '), 'info');
        if (found.length === 0 && unread.length === 0) get().pushToast('NO AUDIO IN THERE', 'warn');
        for (const u of unread.slice(0, 2)) get().pushToast(`CAN'T READ ${u}`, 'fault');
        kit.push();
        await drawRest(current);
      } catch (err) {
        if (current()) get().pushToast(`CAN'T LAY THEM OVER THE SONG · ${fileErrorText(err)}`, 'fault');
      } finally {
        if (mine === run) set({ deskReading: null });
      }
    },

    removeLane(id) {
      const s = get();
      const stem = s.deskStems.find((x) => x.id === id), take = s.deskTakes.find((x) => x.id === id);
      if ((!stem && !take) || held(s)) return;
      raws.delete(id);
      sat.delete(id);
      engine.dropLayer(id);
      const deskStems = s.deskStems.filter((x) => x.id !== id), deskTakes = s.deskTakes.filter((x) => x.id !== id);
      // With the last stem REST is the song again, and stands where the song stood.
      const reset = deskStems.length === 0 ? !!stem || deskTakes.length === 0 : songReplaced(s.deskStems) && !songReplaced(deskStems);
      kit.amend((f) => (reset ? omit(omit(f, id), REST) : omit(f, id)));
      set({ deskStems, deskTakes, deskSolo: s.deskSolo.filter((x) => x !== id), deskWaves: omit(s.deskWaves, id) });
      kit.push();
      if (stem) {
        const source = s.source;
        void drawRest(() => get().source === source);
        get().pushToast(`${stem.name} OFF THE DESK${isApart(stem) || stem.missing || deskStems.length === 0 ? '' : ' · IT IS PART OF REST AGAIN'}`, 'info');
      } else {
        get().pushToast(`${take!.name} OFF THE SONG${take!.path ? ' · ITS FILE STAYS WHERE IT IS' : ''}`, 'info');
      }
    },

    removeStems() {
      const s = get();
      if (s.deskStems.length === 0 || held(s)) return;
      const gone = new Set(s.deskStems.map((x) => x.id));
      for (const id of gone) engine.dropLayer(id);
      const without = <T,>(o: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(o).filter(([id]) => !gone.has(id) && id !== REST)) as Record<string, T>;
      kit.amend(without);
      set({ deskStems: [], deskSolo: s.deskSolo.filter((id) => !gone.has(id)), deskWaves: without(s.deskWaves) });
      kit.push();
      const source = s.source;
      void drawRest(() => get().source === source);
      get().pushToast('STEMS OFF THE DESK · THE FILE PLAYS AGAIN', 'info');
    },

    setFader(id, patch) {
      const s = get();
      const next = withFader(s.faders, id, patch);
      if (JSON.stringify(next[id]) === JSON.stringify(s.faders[id])) return;
      if (('room' in patch || 'nudge' in patch || 'raw' in patch) && held(s)) return;
      kit.record(`fader:${id}:${Object.keys(patch).sort().join()}`);
      set({ faders: next });
      kit.push();
    },

    toggleSolo(id) {
      const s = get();
      const deskSolo = s.deskSolo.includes(id) ? s.deskSolo.filter((x) => x !== id) : [...s.deskSolo, id];
      // REF and HEAR IT are heard alone too: the last one asked for is.
      set({ deskSolo, ...(deskSolo.length > 0 ? { bypass: false, shimmerSolo: false } : {}) });
      kit.push();
    },

    setVersion(version) {
      const s = get();
      if (versionOf(s.deskStems, s.faders) === version) return;
      kit.record('desk-version');
      set({ faders: asVersion(s.deskStems, s.faders, version) });
      kit.push();
    },

    async openMic(id) {
      const s = get();
      if (s.deskRolling) return false;
      const mine = ++micAsked;
      set({ deskInputOpening: true, deskInputFault: null });
      const lost = () => {
        if (get().deskRolling) engine.pause();
        set({ deskInput: null, deskInputFault: 'none' });
        get().pushToast('THE MICROPHONE IS GONE · PLUG IT IN AGAIN, OR CHOOSE ANOTHER', 'fault');
        void get().refreshMics();
      };
      try {
        let wanted = id ?? null;
        if (id === undefined && s.deskMic) {
          // The one used last, by its id or else by its name; not plugged in today, the system's own choice.
          const there = await engine.inputs().catch(() => []);
          // Closed, or another one asked for, meanwhile.
          if (mine !== micAsked) return false;
          wanted = (there.find((x) => x.id === s.deskMic!.id) ?? there.find((x) => x.label === s.deskMic!.label))?.id ?? null;
        }
        const got = await engine.openInput(wanted, lost);
        if (!got || mine !== micAsked) return false;
        const input = { id: got.id, label: got.label };
        set({ deskInput: input, deskInputOpening: false, ...(id !== undefined ? { deskMic: input } : {}) });
        await get().refreshMics();
        return true;
      } catch (err) {
        if (mine !== micAsked) return false;
        const fault = inputProblem(err);
        set({ deskInput: null, deskInputOpening: false, deskInputFault: fault });
        get().pushToast(fault === 'blocked' ? 'WINDOWS KEEPS THE MICROPHONE FROM DESKTOP APPS · ALLOW IT IN ITS PRIVACY SETTINGS'
          : fault === 'none' ? 'NO MICROPHONE FOUND · PLUG ONE IN' : 'THE MICROPHONE WON\'T OPEN · ANOTHER APP MAY BE USING IT', 'fault');
        return false;
      }
    },

    closeMic() {
      // A recording ends first: the last word is still on its way in.
      if (get().deskRolling) { closing = true; engine.pause(); return; }
      closing = false;
      micAsked++;
      engine.closeInput();
      if (get().deskInput || get().deskInputOpening) set({ deskInput: null, deskInputOpening: false });
    },

    async refreshMics() {
      const deskInputs = await engine.inputs().catch(() => []);
      set({ deskInputs });
    },

    setCountIn(on) {
      set({ deskCountIn: on });
    },

    async recordTake() {
      // The key that starts it ends it.
      if (get().deskRolling) { if (get().deskRolling!.kind === 'take') engine.pause(); return; }
      const why = refused(get(), 'RECORD');
      if (why) { get().pushToast(why, 'warn'); return; }
      const source = get().source!;
      get().openDesk(true);
      kit.hush();
      if (!get().deskInput && !(await get().openMic())) return;
      const s = get();
      // Windows may have asked first: what was true then may not be now.
      if (s.source !== source || s.deskRolling || !s.deskInput || refused(s, 'RECORD')) return;
      const rate = fs();
      const [k0, k1] = keptRange({ trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: source.durationSec });
      let sec = s.playheadSec >= k1 - LEAST_TAKE_SEC ? k0 : Math.max(k0, s.playheadSec);
      if (s.loopStartSec !== null && s.loopEndSec !== null && (sec < s.loopStartSec || sec >= s.loopEndSec)) sec = s.loopStartSec;
      const { from, roll, counts } = punchIn(sec * rate, rate, s.tempo, s.deskCountIn);
      set({ deskRolling: { kind: 'take', fromSec: from / rate, counts: counts.map((c) => c / rate) }, playing: true });
      if (!s.deskWaves[REST]) void drawRest(() => get().source === source);
      const label = s.deskInput.label;
      const tape = await engine.record({ roll, counts }, s.deskTimings[label] ?? 0).catch(() => null);
      set({ deskRolling: null, playing: false });
      if (closing) get().closeMic();
      if (get().source !== source) return;
      get().seekSec(Math.max(k0, from / rate));
      if (!tape) { get().pushToast('THE MICROPHONE WASN\'T OPEN · NOTHING RECORDED', 'fault'); return; }

      // From a beat before you came in: a pick-up belongs to what follows it.
      const early = counts.length > 1 ? counts[1] - counts[0] : 0.25 * rate;
      const cuts = cutRecording(tape.l.length, tape.runs, tape.stop, tape.late, Math.max(0, from - early), LEAST_TAKE_SEC * rate);
      const laps = cuts.flatMap((c) => {
        const l = tape.l.subarray(c.a, c.b), r = tape.r === tape.l ? l : tape.r.subarray(c.a, c.b);
        return isSilent(l, r) ? [] : [{ at: c.at, ...oneSound(l, r) }];
      });
      if (laps.length === 0) {
        get().pushToast(cuts.length === 0 ? 'TOO SHORT · NOTHING KEPT' : `NOTHING CAME IN AT ${label.toUpperCase()} · NOTHING KEPT`, 'warn');
        return;
      }
      const song = source.name.replace(/\.[^.]+$/, '');
      const kept = laps.map((lap, i) => {
        const name = `TAKE ${nextTakeNumber(get().deskTakes)}`;
        // A lap each: the last is the one that counts, the others wait.
        const id = addTake({ name, path: null, recorded: true, at: lap.at }, engine.pack('', lap.l, lap.r), i < laps.length - 1 ? { mute: true } : {});
        return { id, name, lap };
      });
      // Sung to one lane alone: it is heard with that lane.
      if (get().deskSolo.length > 0) set((st) => ({ deskSolo: [...st.deskSolo, kept[kept.length - 1].id] }));
      kit.push();

      // On disk before anything else can go wrong.
      let dir: string | null = null, failed: string | null = null;
      for (const { id, name, lap } of kept) {
        try {
          const saved: string | null = await bridge()?.saveTake?.(
            `${song} - ${name[0]}${name.slice(1).toLowerCase()}.wav`, encodeTake(lap.l, lap.r, rate, lap.at, `${name} over ${song}`)) ?? null;
          if (saved) { dir = folderOf(saved); if (get().source === source) patchTake(id, { path: saved }); }
        } catch (err) { failed = fileErrorText(err); }
      }
      const said = kept.length === 1 ? `${kept[0].name} IS IN` : `${kept.length} TAKES, THE LAST ONE IS IN`;
      if (failed) get().pushToast(`${said} · COULDN'T SAVE ${kept.length === 1 ? 'IT' : 'THEM'} · ${failed}`, 'fault');
      else get().pushToast(dir ? `${said} · SAVED IN ${baseName(dir).toUpperCase()}` : said, 'run');
    },

    async checkTiming() {
      if (get().deskRolling) return;
      const why = refused(get(), 'CHECK');
      if (why) { get().pushToast(why, 'warn'); return; }
      const source = get().source!;
      kit.hush();
      if (!get().deskInput && !(await get().openMic())) return;
      const s = get();
      if (s.source !== source || s.deskRolling || !s.deskInput || refused(s, 'CHECK')) return;
      const { label } = s.deskInput, was = s.playheadSec;
      set({ deskRolling: { kind: 'timing', fromSec: 0, counts: [] }, playing: false });
      const off = await engine.checkTiming().catch(() => null);
      set({ deskRolling: null, playing: false });
      if (closing) get().closeMic();
      if (get().source !== source) return;
      get().seekSec(was);
      if (off === null) {
        get().pushToast('THE CLICKS WEREN\'T HEARD · HOLD THE MICROPHONE TO AN EARPIECE AND CHECK AGAIN', 'warn');
        return;
      }
      set((st) => ({ deskTimings: { ...st.deskTimings, [label]: off } }));
      get().pushToast(`TIMING SET · ${label.toUpperCase()} WAS ${Math.abs(Math.round(off * 1000))} ms ${off < 0 ? 'EARLIER' : 'LATER'} THAN IT SAYS`, 'run');
    },
  };

  return {
    slice,
    sync,

    /** A step back, or forward again, that changes how a take sounds waits for a run that is still to read it, as a hand on its knobs does. */
    holds(faders: Faders): boolean {
      const s = get();
      return s.deskTakes.some((t) => {
        const now = faderOf(s.faders, t.id), then = faderOf(faders, t.id);
        return askedFor(now) !== askedFor(then) || placeOf(t, now) !== placeOf(t, then);
      }) && held(s);
    },

    /** Another song: what lay over the last one went with it. */
    clear(): typeof EMPTY_DESK {
      run++;
      raws.clear();
      sat.clear();
      coming = null;
      return EMPTY_DESK;
    },

    /** The desk as a project keeps it: where each lane's file is. */
    toSave(s: JMasterState): SavedDesk | undefined {
      if (coming) return coming;
      const stems = s.deskStems.filter((x) => x.path)
        .map(({ id, name, kind, file, path, entry, laid }) => ({ id, name, kind, file, path, ...(entry ? { entry } : {}), ...(laid ? { laid } : {}) }));
      const takes = s.deskTakes.filter((x) => x.path).map(({ id, name, path, at, lengthSec, mark, recorded }) => ({ id, name, path, at, lengthSec, mark, recorded }));
      if ((stems.length === 0 && takes.length === 0) || !s.source) return undefined;
      return { stems, takes, songLength: Math.round(s.source.durationSec * fs()) };
    },

    /** Lanes a project could not keep: they came from nowhere on disk. */
    homeless: (s: JMasterState): string[] => [...s.deskStems, ...s.deskTakes].filter((x) => !x.path).map((x) => x.name),

    /** Reads a project's desk again, from the files it was made of. The faders are the console's, and in place already. */
    async restore(saved: SavedDesk): Promise<void> {
      const source = get().source;
      if (!source) return;
      if (saved.songLength > 0 && Math.abs(source.durationSec * fs() - saved.songLength) > 0.01 * fs()) {
        get().pushToast('THE SONG\'S FILE CHANGED · ITS STEMS AND TAKES WERE LEFT OUT', 'warn');
        return;
      }
      const mine = ++run;
      const current = () => mine === run && get().source === source;
      laneSeq = Math.max(laneSeq, lastLaneNumber([...saved.stems, ...saved.takes], get().faders));
      coming = saved;
      const total = saved.stems.length + saved.takes.length;
      let done = 0;
      const next = (name: string) => set({ deskReading: { done: done++, total, name } });
      try {
        // A pack is opened once, however many of its files are wanted.
        const packs = new Map<string, Promise<{ zip: Blob; entries: ZipEntry[] }>>();
        const read = async (x: { path: string | null; entry?: string }): Promise<ArrayBuffer> => {
          if (!x.entry) return bridge().readFileByPath(x.path);
          if (!packs.has(x.path!)) {
            packs.set(x.path!, (async () => {
              const zip = new Blob([await bridge().readFileByPath(x.path)]);
              return { zip, entries: await zipEntries(zip) };
            })());
          }
          const { zip, entries } = await packs.get(x.path!)!;
          const e = entries.find((y) => y.name === x.entry);
          if (!e) throw new Error('ENOENT: no such file in the zip');
          return unzip(zip, e);
        };
        // A file that was written over is no longer this song's, however long it is: what lay there is as good as gone.
        const other = new Set<string>();
        const lanes: DeskStem[] = [], layers: Layer[] = [], as: Laid[] = [];
        for (const x of saved.stems) {
          next(x.name);
          let layer: Layer | null = null;
          try {
            const { l, r } = await engine.decodeOnly(await read(x));
            layer = engine.pack(x.id, l, r);
          } catch { /* said below */ }
          if (!current()) return;
          if (!layer) continue;
          if (!isStem(x, layer)) { other.add(x.id); continue; }
          layers.push(layer);
          lanes.push(x);
          as.push(x.laid!);
        }
        if (lanes.length > 0) {
          // Laid as they lay when they were saved: the master is the same to the sample.
          const { fit, waves } = await engine.fitStems(layers, as);
          if (!current()) return;
          layStems(lanes, fit.layers, waves);
        }
        set((st) => ({ deskStems: saved.stems.map((x) => st.deskStems.find((y) => y.id === x.id) ?? { ...x, missing: true }) }));
        // The song itself is only out while something plays in its place.
        if (saved.stems.some(isApart)) kit.amend((f) => withFader(f, REST, { mute: songReplaced(get().deskStems) }));
        for (const t of saved.takes) {
          next(t.name);
          let sound: Layer | null = null;
          try {
            const { l, r } = await engine.decodeOnly(await read(t));
            sound = engine.pack(t.id, l, r, t.at);
          } catch { /* said below */ }
          if (!current()) return;
          if (sound && !isTake(t, sound)) { other.add(t.id); sound = null; }
          if (sound) raws.set(t.id, sound);
          set((st) => ({ deskTakes: [...st.deskTakes, { ...t, status: sound ? 'sitting' as const : 'missing' as const }] }));
        }
        coming = null;
        const lost = [...get().deskStems.filter((x) => x.missing), ...get().deskTakes.filter((x) => x.status === 'missing')];
        if (lost.length > 0) get().openDesk(true);
        for (const changed of [false, true]) {
          const those = lost.filter((x) => other.has(x.id) === changed);
          if (those.length > 0) get().pushToast(lostWords(those, changed), 'fault');
        }
        kit.push();
        await drawRest(current);
      } catch (err) {
        if (current()) get().pushToast(`THE STEMS COULDN'T BE LAID OVER THE SONG · ${fileErrorText(err)}`, 'fault');
      } finally {
        if (mine === run) { coming = null; set({ deskReading: null }); }
      }
    },
  };
}

const NOTHING: Layer = { id: '', l: new Int16Array(0), r: new Int16Array(0), scale: 0, at: 0 };
