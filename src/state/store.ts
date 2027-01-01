import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  ChainParams, FadeCurve, MacroValues, MonitorMode, PRESETS, PLATFORMS,
  defaultParams, defaultAdvEq, AdvEqBand, MATCH_EQ_CENTERS, keptRange,
  type ClipMode, type SourceFix,
} from '../audio/dsp/params';
import {
  engine, MeterFrame, SourceInfo, ExportStats, ExportProgress,
  type MasterEstimate, type RenderReport, AUTO_SOLVE_MAX_SEC } from '../audio/engine';
import type { TempoInfo } from '../audio/engine';
import { readTags, type SongTags } from '../audio/tags';
import { coverFrom, coverOf, fileFieldsOf, fromFileOf, metaWith, typedCover, typedMeta, type CoverArt, type FromFile } from './from-file';
import {
  EXPORT_RATES,
  type EncodeOptions, type ExportFormat, type ExportBitDepth, type ExportRate, type DitherKind, type TrackTags,
} from '../audio/encode';
import { filePathOf } from '../lib/filepath';
import { bpmText, mmss } from '../lib/tempo-text';
import { lufsText } from '../lib/level-text';
import { buildReport } from '../lib/report';
import {
  ConsoleSnapshot, ConsoleState, TrackCorrections, UserPreset, StemTrims, SliderFixes,
  NO_CORRECTIONS, NEUTRAL_MACROS, MACRO_RANGE, AMOUNT_RANGE,
  scaleMacros, findPreset, presetGenre, soundAtRest, soundStep, styledMacros, heldTo, fixesIn, ownSliders,
  num, cleanAdvEq, cleanConsole, cleanCorrections, cleanSnapshot, cleanUserPreset, cleanMeta, yearOf,
} from './console';
import {
  DiagIssue, DiagCheck, DriftRepair, deriveDiagnosis, tempoCheck, partsCheck, rideIssue, fixApplied, silenceOut, silenceBack,
} from './diagnosis';
import { loudnessIn, ownTarget, styleChanged, styleIn } from './changes';
import { FIRST_TABS, STEPS, stepOf, type Place, type StepId } from '../lib/places';
import { VIDEO_LOOKS, VIDEO_SHAPES, type VideoLook, type VideoShape } from '../lib/video-picture';
import {
  masterFileName, withFormatExt, companionFileName, folderOf, isPath, baseName, isNetworkPath, fileErrorText, asSentence,
  asciiFileName, latin1, ean13, ISRC_RE, buildCue, buildManifest, type CueTrack,
  CD_MAX_TRACKS, CD_MIN_TRACK_SEC, CD_MAX_SEC, CD_FRAME_SAMPLES,
} from './files';
import { debouncedStorage } from './storage';
import { RidePass } from './ride-pass';
import {
  fitRides, layShape, mapRides, rideAt, rideClamp, riddenKeys, sameLane, shiftLane, shiftRides,
  type RideKey, type RideLane, type Rides,
} from '../audio/dsp/ride';
import { mixFor } from '../audio/layers';
import { cleanDesk, deskLost, deskMix, deskSummary, lostText, versionName, versionOf, type SavedDesk } from '../lib/desk';
import { createDesk, deskInUse, deskWaits, listed, plural, type DeskState } from './desk';
import { rideTips, tipLaid, tipWhere, type RideTip } from '../audio/analysis/ride-tips';
import { suits, type Suit } from '../audio/analysis/suits';
import { RIDE_NAME } from '../lib/ride-view';
import { songFeel, suggestOrder, type SongFeel } from '../lib/running-order';
import {
  planAlbum, planLevels, cleanTrim, cleanJoin, cleanGap, cleanFade, fadeIndexFrame, readFloatWav, pcmPieces, SongChain,
  FADE_MAX_SEC, FADE_MIN_SEC, RECORD_RANGE_DB,
  type AlbumJoin, type JoinKind, type LevelMode, type LevelTrack, type PlannedJoin,
} from '../lib/album-join';
import {
  HOUSE_MAX, HOUSE_NAME, cleanHouse, cleanHouseName, cleanSong, houseAverage, houseFit, houseInText, matchDelta, sameSong,
  type HouseSong, type HouseSound, type MatchFit,
} from '../lib/house-sound';

// The pure parts live in their own modules; these names are what the
// components have always imported from here.
export { findPreset, summarizeMacros } from './console';
export type { ConsoleSnapshot, ConsoleState, UserPreset } from './console';
export { fixApplied } from './diagnosis';
export type { DiagIssue, DiagCheck, DriftRepair } from './diagnosis';
export { masterFileName, withFormatExt, companionFileName, ean13, ISRC_RE } from './files';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'run' | 'warn' | 'fault';
}

type Slot = 'A' | 'B';

function captureSound(s: JMasterState): ConsoleSnapshot {
  return {
    macros: { ...s.macros },
    sliderFixes: { ...s.sliderFixes },
    targetLufs: s.targetLufs,
    ceilingDb: s.ceilingDb,
    presetId: s.presetId,
    lastPresetId: s.lastPresetId,
    presetAmount: s.presetAmount,
    platformId: s.platformId,
    clipMode: s.clipMode,
    advEq: s.advEq.map((b) => ({ ...b })),
    stems: { ...s.stems },
  };
}

function captureCorrections(s: JMasterState): TrackCorrections {
  return {
    balanceDb: s.balanceDb,
    bassMono: s.bassMono,
    sourceFix: s.sourceFix,
    matchEqGains: [...s.matchEqGains],
    airRestore: s.airRestore,
    airRestoreHz: s.airRestoreHz,
    deshimmer: s.deshimmer,
    trimStartSec: s.trimStartSec,
    trimEndSec: s.trimEndSec,
    fadeInSec: s.fadeInSec,
    fadeOutSec: s.fadeOutSec,
    fadeInCurve: s.fadeInCurve,
    fadeOutCurve: s.fadeOutCurve,
    rides: s.rides,
    faders: s.faders,
  };
}

function captureConsole(s: JMasterState): ConsoleState {
  const sound = captureSound(s);
  return {
    ...captureCorrections(s),
    macros: sound.macros,
    sliderFixes: sound.sliderFixes!,
    targetLufs: sound.targetLufs,
    ceilingDb: sound.ceilingDb,
    presetId: sound.presetId,
    lastPresetId: s.lastPresetId,
    presetAmount: s.presetAmount,
    platformId: sound.platformId,
    clipMode: s.clipMode,
    advEq: sound.advEq!,
    stems: sound.stems!,
  };
}

/** The sound as it goes along to another song, in both sets of settings: without what this song's fixes made of it. */
function soundForNext(s: JMasterState): Pick<JMasterState, 'macros' | 'sliderFixes' | 'snapshots'> {
  const slot = (snap: ConsoleSnapshot | null) => snap && { ...snap, macros: ownSliders({ ...s, ...soundPatch(snap) }), sliderFixes: {} };
  return { macros: ownSliders(s), sliderFixes: {}, snapshots: { A: slot(s.snapshots.A), B: slot(s.snapshots.B) } };
}

/** The store fields a sound snapshot sets (an A/B slot coming in). */
function soundPatch(snap: ConsoleSnapshot) {
  return {
    macros: { ...snap.macros },
    sliderFixes: { ...snap.sliderFixes },
    targetLufs: snap.targetLufs,
    ceilingDb: snap.ceilingDb,
    presetId: snap.presetId,
    ...(snap.lastPresetId !== undefined ? { lastPresetId: snap.lastPresetId } : snap.presetId ? { lastPresetId: snap.presetId } : {}),
    presetAmount: snap.presetAmount ?? 1,
    platformId: snap.platformId,
    clipMode: snap.clipMode ?? 'off',
    advEq: snap.advEq ? snap.advEq.map((b) => ({ ...b })) : defaultAdvEq(),
    stems: snap.stems ? { ...snap.stems } : { bass: 0, drums: 0, vocal: 0, air: 0 },
  };
}

interface HistoryEntry {
  snap: ConsoleState;
  /** Which control produced the entry — continuous gestures collapse. */
  field: string;
  at: number;
  /** Kept as the entry moves between undo and redo: one step, one id. */
  id: number;
  /** The A/B slot the step was made in: undoing it goes back there first. */
  slot: Slot;
  /** What had been done to the song before the step: undone, that is how it stands again. */
  work: Work;
  /**
   * The genre tag to put back with `snap`, for steps that set it (a style,
   * "Master it for me"). The tag isn't console state, so without this an undo
   * would leave the style's genre in the export metadata.
   */
  genre?: string;
  /** The same for what "Master it for me" says it did, for the steps that set or clear it. */
  report?: MasterItReport | null;
}

let historySeq = 0;

const undoStack: HistoryEntry[] = [];
const redoStack: HistoryEntry[] = [];
const HISTORY_MAX = 100;
const GESTURE_MS = 800;

/** What a file drag over the window carries (types only; names arrive on drop). */
export interface FileDragInfo {
  count: number;
  images: number;
  zips: number;
}

type Setter = (p: Partial<JMasterState> | ((s: JMasterState) => Partial<JMasterState>)) => void;
type Getter = () => JMasterState;

/**
 * A tempo analysis arrives: the grid, the click (which follows the tracked
 * beats when the tempo drifts), and what the checks say about it.
 */
function applyTempo(t: TempoInfo | null, set: Setter, get: Getter): void {
  set({ tempo: t });
  // With the song's parts known, they can be held against each other.
  const faults = rideTipsOf(get()).filter((x) => x.fault);
  set((s) => ({
    diagChecks: [
      ...s.diagChecks.filter((c) => c.id !== 'tempo' && c.id !== 'parts'),
      ...(t ? [tempoCheck(t, s.driftRepair), partsCheck(t, faults)] : []),
    ],
    diagIssues: [...s.diagIssues.filter((i) => i.action.type !== 'ride'), ...faults.map(rideIssue)],
  }));
  engine.setClickBeats(t?.drift ? t.beats : null, t?.downbeat ?? 0);
  pushParams(get);
}

/**
 * A word about something that was done, for when it can't be seen where the
 * person is: on the screens named it shows by itself, and a message on top
 * would only cover it.
 */
function sayUnless(get: Getter, seen: readonly Place[], text: string, kind: Toast['kind'] = 'run'): void {
  if (!seen.includes(get().place)) get().pushToast(text, kind);
}

/** What undo, redo and "Undo everything" go back to, moved along with the song under it. */
function moveHistory(move: (c: ConsoleState) => ConsoleState, set: Setter): void {
  const report = (r: MasterItReport | null): MasterItReport | null => r && { ...r, before: { ...r.before, console: move(r.before.console) } };
  for (const e of [...undoStack, ...redoStack]) {
    e.snap = move(e.snap);
    if (e.report) e.report = report(e.report);
  }
  set((s) => ({ masterItReport: report(s.masterItReport) }));
}

/**
 * A different take of the same track now plays (a drift repair, or the
 * file back again): the source and its checks change, while the console,
 * the playhead, the loop and the trim stay on the same moments of the music.
 */
function swapTake(
  info: SourceInfo,
  repair: DriftRepair | null,
  at: { playSec: number; loop: [number, number] | null; trim: [number, number]; playing: boolean },
  map: (sec: number) => number,
  set: Setter,
  get: Getter,
): void {
  const { issues, checks } = deriveDiagnosis(info.diagnostics, info.balanceOffsetDb, info.checks, info.durationSec);
  // What can be gone back to was set on the last take: its trims and rides
  // move to the same moments of this one.
  moveHistory((c) => fitToTrack(atMoments(c, map), info.durationSec), set);
  set((st) => {
    const trimStartSec = Math.max(0, Math.min(info.durationSec, at.trim[0]));
    const trimEndSec = at.trim[1] > 0 ? Math.max(trimStartSec, Math.min(info.durationSec, at.trim[1])) : 0;
    const half = ((trimEndSec || info.durationSec) - trimStartSec) / 2;
    return {
      source: info,
      driftRepair: repair,
      tempo: null,
      playing: false,
      playheadSec: at.playSec,
      loopStartSec: at.loop ? at.loop[0] : null,
      loopEndSec: at.loop ? at.loop[1] : null,
      trimStartSec,
      trimEndSec,
      fadeInSec: Math.min(st.fadeInSec, half),
      fadeOutSec: Math.min(st.fadeOutSec, half),
      rides: fitRides(mapRides(st.rides, map), info.durationSec),
      diagIssues: issues,
      diagChecks: checks,
    };
  });
  // The worklet starts the new take stopped at zero with no loop, still
  // holding the last take's settings. It holds a seek inside the trim it
  // has, so the new take's trim goes over first: the playhead then lands on
  // the same moment of the music, not on the last take's trim edge.
  pushParams(get);
  engine.seekSec(at.playSec);
  if (at.loop) engine.setLoop(at.loop[0], at.loop[1]);
  if (at.playing) get().togglePlay();
}

/** Where the listener is in the last take (playhead, loop, trim, transport), mapped into the new one. */
function listenerIn(
  s: JMasterState, map: (sec: number) => number,
): { playSec: number; loop: [number, number] | null; trim: [number, number]; playing: boolean } {
  return {
    playSec: map(s.playheadSec),
    loop: s.loopStartSec !== null && s.loopEndSec !== null ? [map(s.loopStartSec), map(s.loopEndSec)] : null,
    trim: [s.trimStartSec > 0 ? map(s.trimStartSec) : 0, s.trimEndSec > 0 ? map(s.trimEndSec) : 0],
    playing: s.playing,
  };
}

/** A run is reading the queue: its order, levels and joins stay as they are until it ends. */
const queueLocked = (s: JMasterState): boolean => s.batchRunning || s.albumAssembling !== null;

/** The queue in the order of these ids; null when they aren't the songs in it. */
function inOrder(items: BatchItem[], ids: number[]): BatchItem[] | null {
  const byId = new Map(items.map((it) => [it.id, it]));
  const out = ids.map((id) => byId.get(id)).filter((it): it is BatchItem => !!it);
  return out.length === items.length && new Set(ids).size === items.length ? out : null;
}

/** Something long is running that a new track or project would pull the ground from under: what, as a clause. */
function busyWith(s: JMasterState): string | null {
  if (s.exporting) return s.exporting.video ? 'The video is still being made' : 'The export is still running';
  if (s.batchRunning) return 'The list of songs is still being mastered';
  if (s.albumAssembling) return 'The CD image is still being made';
  if (s.deskRolling) return s.deskRolling.kind === 'take' ? 'The recording is still running' : 'The timing check is still running';
  return null;
}

/** A master can't go out while the open song, or the sound a list shares, is about to change. */
function heldBack(get: Getter): boolean {
  const s = get();
  const why = s.loading ? 'A song is still being opened'
    : s.repairing ? 'The tempo is still being steadied'
    : s.masterItBusy ? 'The open song is still being listened to'
    : deskWaits(s);
  if (why) s.pushToast(`${why}. Try again when that is done.`, 'warn');
  return !!why;
}

/** The same, for whoever renders from outside the store. */
export const masterHeldBack = (): boolean => heldBack(useStore.getState);

/** A master is about to go out without stems or recordings whose files are gone. It isn't held back, but it is said. */
export function sayLost(get: Getter, queued = false): void {
  const s = get();
  if (queued && !(s.trackPath && s.batchItems.some((it) => batchSources.get(it.id)?.path === s.trackPath))) return;
  const text = lostText(deskLost(s.deskStems, s.deskTakes, s.faders));
  if (text) s.pushToast(text, 'warn');
}

/** What was worked out for a queue that has just gained or lost a song. */
const NEW_QUEUE = { albumOrder: null, albumOrderWas: null, albumResult: null } as const;

/** A song that is to be mastered again. */
const undone = (it: BatchItem): BatchItem =>
  ({ ...it, status: 'pending', pct: 0, phase: '', outLufs: undefined, short: undefined, outPath: undefined });

/** The first songs of a list: with no sound set yet there is none to give them all, so each gets what suits it. */
const newList = (s: JMasterState): Partial<JMasterState> => (s.batchItems.length === 0 ? { batchSuits: soundAtRest(s) && !s.houseEvery } : {});

/** Cover art from a project: a real image of a sane size, or nothing. */
function cleanCover(raw: unknown): JMasterState['coverArt'] {
  const c = raw as { mime?: unknown; name?: unknown; width?: unknown; height?: unknown; b64?: unknown; ofFile?: unknown } | null;
  if (!c || typeof c.b64 !== 'string' || typeof c.mime !== 'string' || !/^image\/(jpeg|png|webp)$/.test(c.mime)) return null;
  // 12 MB of base64 is 9 MB of image: far past anything the app itself embeds.
  if (c.b64.length > 12 * 1024 * 1024) return null;
  try {
    const data = b64ToBytes(c.b64);
    if (data.length === 0) return null;
    return {
      mime: c.mime, data,
      name: typeof c.name === 'string' ? c.name.slice(0, 200) : 'cover',
      width: num(c.width, 1, 20000, 0), height: num(c.height, 1, 20000, 0),
      ...(c.ofFile === true ? { ofFile: true as const } : {}),
    };
  } catch {
    return null;
  }
}

async function openProject(jsonText: string, token: number, set: Setter, get: Getter): Promise<void> {
  try {
    const proj = JSON.parse(jsonText) as ProjectFile;
    if (proj.app !== 'J-Master') throw new Error('not a J-Master project');
    const bridge = (window as any).jmaster;
    // A project names an audio file; one that names a project would open itself for ever.
    const track = proj.track && typeof proj.track.name === 'string' && !/\.jmaster$/i.test(proj.track.name)
      ? { name: proj.track.name, path: typeof proj.track.path === 'string' ? proj.track.path : null }
      : null;
    const projConsole = cleanConsole(proj.console, captureConsole(get()));
    const savedRepair = cleanRepair(proj.track?.repair);
    const savedDesk = cleanDesk(proj.desk);
    const savedScale = [0.25, 0.5, 2, 4].find((k) => k === proj.track?.tempoScale) ?? 1;
    const savedWork = cleanWork(proj.track?.work);
    // Presets the project's console or queue refer to come along with it.
    const incoming = (Array.isArray(proj.presets) ? proj.presets : [])
      .map((u) => cleanUserPreset(u, NEUTRAL_MACROS)).filter((u): u is UserPreset => !!u);
    let bytes: ArrayBuffer | null = null;
    if (track?.path && bridge?.readFileByPath) {
      set({ loadingName: track.name });
      bytes = await (bridge.readFileByPath(track.path) as Promise<ArrayBuffer>).catch(() => null);
      if (token !== loadToken) return;
      if (!bytes) get().pushToast(`Can’t find this project’s song, ${track.name}. Open it from where it is now.`, 'fault');
    } else if (track) {
      get().pushToast(`Open ${track.name} to go on with this project.`, 'info');
    }
    // Audio first, so loadFile's per-track resets don't clobber the console.
    let trackLoaded = false;
    if (track && bytes) {
      ownSettings = true;
      const opened = get().loadFile(bytes, track.name, track.path);
      ownSettings = false;
      const song = loadToken;
      await opened;
      if (song !== loadToken) return;
      trackLoaded = get().trackPath === track.path;
      if (trackLoaded && savedScale !== 1) {
        // Usually ahead of the analysis, which then arrives already read this way.
        const t = engine.setTempoScale(savedScale);
        if (t) applyTempo(t, set, get);
      }
    } else set(NOTHING_OPENING);
    // From here on nothing can come in between: what was there before goes.
    coversAsked++;
    dropRide(set);
    set({ matchRef: null });
    pendingProject = null;
    if (incoming.length > 0) {
      set((s) => ({
        userPresets: [...s.userPresets, ...incoming.filter((u) => !s.userPresets.some((p) => p.id === u.id))],
      }));
    }
    // Until its track is loaded, the project keeps that track (a save
    // still names it) and its per-track corrections for when it arrives.
    if (track && !trackLoaded) {
      pendingProject = {
        track, tempoScale: savedScale, corrections: cleanCorrections(projConsole), repair: savedRepair, desk: savedDesk, work: savedWork,
      };
    }
    const fmt = proj.export?.format;
    const batchDir = typeof proj.batch?.dir === 'string' && !isNetworkPath(proj.batch.dir) ? proj.batch.dir : null;
    const base = captureConsole(get());
    const meta = { ...get().meta, ...cleanMeta(proj.meta) };
    set({
      snapshots: {
        A: cleanSnapshot(proj.snapshots?.A, base),
        B: cleanSnapshot(proj.snapshots?.B, base),
      },
      activeSlot: proj.activeSlot === 'B' ? 'B' : 'A',
      // Its own year, for as long as it is open; only one that was typed is kept for the next songs.
      meta,
      fromFile: { ...fromFileOf(meta, proj.fromFile), title: trackLoaded ? get().fromFile.title : undefined },
      yearTyped: proj.yearTyped === true,
      // A damaged cover costs the cover, not the project.
      coverArt: cleanCover(proj.cover),
      exportFormat: fmt === 'flac' || fmt === 'mp3' || fmt === 'opus' ? fmt : 'wav',
      exportBitDepth: proj.export?.bitDepth === 16 ? 16 : proj.export?.bitDepth === 32 ? 32 : 24,
      exportMp3Kbps: ([192, 256, 320] as const).find((k) => k === proj.export?.mp3Kbps) ?? 320,
      exportOpusKbps: ([128, 192, 256] as const).find((k) => k === proj.export?.opusKbps) ?? 192,
      exportRate: EXPORT_RATES.find((r) => r === proj.export?.rate) ?? get().exportRate,
      exportDither: proj.export?.dither === 'shaped' ? 'shaped' : 'tpdf',
      ...(typeof proj.album?.upc === 'string' ? { albumUpc: proj.album.upc.replace(/\D/g, '').slice(0, 13) } : {}),
      ...(typeof proj.album?.gapSec === 'number' ? { albumGapSec: num(proj.album.gapSec, 0, 5, 2) } : {}),
      // A project from before these existed was made each to the target, with gaps.
      albumLevels: proj.album?.levels === 'record' ? 'record' : 'target',
      albumJoin: proj.album?.join === 'fade' ? 'fade' : 'gap',
      ...(typeof proj.album?.fadeSec === 'number' ? { albumFadeSec: cleanFade(num(proj.album.fadeSec, FADE_MIN_SEC, FADE_MAX_SEC, 4)) } : {}),
      // A network folder from a shared file is never written to unasked.
      batchDir: batchDir ?? get().batchDir,
    });
    const src = get().source;
    const applied: ConsoleState = trackLoaded && src
      ? fitToTrack(projConsole, src.durationSec)
      // No track of its own on the console: the sound applies, the
      // corrections wait for theirs.
      : { ...projConsole, ...NO_CORRECTIONS };
    applyConsole(applied, set, get);
    // Undo belongs to a console's own history: a project starts a new one.
    undoStack.length = 0;
    redoStack.length = 0;
    set({ undoDepth: 0, redoDepth: 0, masterItReport: null, work: trackLoaded ? savedWork : untouched(get()) });
    batchSources.clear();
    const items: BatchItem[] = [];
    for (const it of Array.isArray(proj.batch?.items) ? proj.batch.items : []) {
      if (typeof it?.path !== 'string' || typeof it.name !== 'string') continue;
      const id = batchSeq++;
      batchSources.set(id, { path: it.path });
      items.push({
        id, name: it.name, status: 'pending', pct: 0, phase: '',
        presetId: typeof it.presetId === 'string' ? it.presetId : null,
        isrc: typeof it.isrc === 'string' ? it.isrc.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) : undefined,
        ...(typeof it.fixesEnabled === 'boolean' ? { fixesEnabled: it.fixesEnabled } : {}),
        ...(cleanTrim(it.trimDb) ? { trimDb: cleanTrim(it.trimDb) } : {}),
        ...(cleanJoin(it.join) ? { join: cleanJoin(it.join) } : {}),
      });
    }
    set({ batchItems: items, batchSuits: proj.batch?.suits === true, ...NEW_QUEUE });
    void scanBatchItems(set, get);
    get().pushToast('Project opened', 'run');
    if (trackLoaded && savedRepair) rerunRepair(savedRepair, projConsole, set, get);
    if (trackLoaded && savedDesk) void desk.restore(savedDesk);
  } catch {
    set(NOTHING_OPENING);
    get().pushToast('Can’t read this project. The file is damaged, or it isn’t a J-Master project.', 'fault');
  }
}

/** A console with its cuts and rides put where `map` says their moments are. */
function atMoments(c: ConsoleState, map: (sec: number) => number): ConsoleState {
  return {
    ...c,
    trimStartSec: c.trimStartSec > 0 ? map(c.trimStartSec) : 0,
    trimEndSec: c.trimEndSec > 0 ? map(c.trimEndSec) : 0,
    rides: mapRides(c.rides, map),
  };
}

/** A console's trim and fades, held inside a track of this length. */
function fitToTrack(c: ConsoleState, durationSec: number): ConsoleState {
  const trimStartSec = Math.max(0, Math.min(durationSec - 0.1, c.trimStartSec));
  const trimEndSec = c.trimEndSec > 0 && c.trimEndSec < durationSec ? Math.max(trimStartSec + 0.1, c.trimEndSec) : 0;
  const half = ((trimEndSec || durationSec) - trimStartSec) / 2;
  return {
    ...c, trimStartSec, trimEndSec,
    fadeInSec: Math.min(c.fadeInSec, half),
    fadeOutSec: Math.min(c.fadeOutSec, half),
    rides: fitRides(c.rides, durationSec),
  };
}

/** What a song sounds like in numbers: its spectrum in 30 bands (dB), its loudness, its width. */
export interface SoundProfile { bands: number[]; lufs: number; sideRatioDb: number }

export type BatchStatus = 'pending' | 'working' | 'done' | 'failed';

export interface BatchItem {
  id: number;
  name: string;
  status: BatchStatus;
  pct: number;
  phase: string;
  /** A style picked for this song; without one it gets what the list gives them all. */
  presetId?: string | null;
  /** The style that suits it, once somebody has listened. */
  suits?: Suit;
  /** ISRC for CD/album assembly (12 chars, e.g. AUJMW2600001). */
  isrc?: string;
  /** Background pre-scan results: of its file, also while it is open with a steadied tempo. */
  scanned?: boolean;
  lufs?: number;
  durationSec?: number;
  balanceOffsetDb?: number;
  fixes?: DiagIssue[];
  /** Its tick, once somebody has pressed it: until then its fixes go in. */
  fixesEnabled?: boolean;
  /** Its spectrum, loudness and width: what a reference song or your own releases are fitted to. */
  profile?: SoundProfile;
  /** Its pace, tone and edges: what a running order goes by. */
  feel?: SongFeel;
  /** The hand's own say on where it lands, dB. */
  trimDb?: number;
  /** How it goes into the song after it, where that isn't as the album has it. */
  join?: AlbumJoin;
  outLufs?: number;
  /** It came out quieter than asked: the peak limit was reached first. */
  short?: boolean;
  outPath?: string;
  error?: string;
}

let batchScanRunning = false;

// Non-serializable per-item file sources live outside the store.
const batchSources = new Map<number, { path?: string; file?: File }>();
let batchSeq = 1;
let batchCancelled = false;

/** Whether a queued song is the one that is open. */
const isOpen = (s: JMasterState, item: BatchItem): boolean => !!s.trackPath && batchSources.get(item.id)?.path === s.trackPath;

/**
 * The open song goes out of a list as it stands: somebody has worked on it,
 * or it has what no other song there gets (a steadied tempo, something laid
 * over it).
 */
const openStands = (s: JMasterState): boolean => worked(s) === 'yes' || !!s.driftRepair || deskPlays(s);

/** The queued song that goes out as its console has it. Any other one, open or not, gets what the list gives its songs. */
export const asItStands = (s: JMasterState, item: BatchItem): boolean => isOpen(s, item) && openStands(s);

/** A fix for one of a song's problems, applied to a set of chain params. */
function applyFixToParams(p: ChainParams, fix: DiagIssue, balanceOffsetDb: number): void {
  const a = fix.action;
  switch (a.type) {
    case 'bassMono': p.bassMono = true; break;
    case 'width': p.width = Math.min(p.width, a.value); break;
    case 'smooth': p.smooth = Math.max(p.smooth, a.value); break;
    case 'balance': p.balanceDb = Math.max(-3, Math.min(3, +(-balanceOffsetDb).toFixed(1))); break;
    case 'sourceFix': p.sourceFix = a.mode; break;
    case 'restoreAir': p.airRestore = a.amount; p.airRestoreHz = a.hz; break;
    case 'deshimmer': p.deshimmer = a.amount; break;
    case 'trim': p.trimStartSec = a.startSec; p.trimEndSec = a.endSec; break;
    case 'fadeIn': p.fadeInSec = Math.max(p.fadeInSec, a.sec); break;
    case 'fadeOut': p.fadeOutSec = Math.max(p.fadeOutSec, a.sec); break;
    // A queued track's scan doesn't look at its parts.
    case 'ride': break;
  }
}

/** The fixes a list puts into a song. What changes the music itself is for you to decide, in the song. */
export const itemFixes = (item: BatchItem): DiagIssue[] => (item.fixes ?? []).filter((f) => f.recommended);

/**
 * The console for one batch or album track. The sound (macros, EQ, target,
 * a per-track preset) carries over. The corrections don't: they are fixes
 * to the loaded track's own faults, so every other track starts clean and
 * takes only the fixes its own scan found. The loaded track renders as the
 * console has it, or like the others while nobody has worked on it.
 */
function trackParams(s: JMasterState, base: ChainParams, item: BatchItem): ChainParams {
  const stands = asItStands(s, item);
  let p: ChainParams = stands
    ? { ...base }
    : {
        ...base, ...ownSliders(s),
        balanceDb: 0, bassMono: false, sourceFix: 'none',
        // A curve that came onto the open song by itself is fitted to it already, and stays.
        matchEqGains: isOpen(s, item) ? base.matchEqGains : [],
        airRestore: 0, deshimmer: 0, trimStartSec: 0, trimEndSec: 0, fadeInSec: 0, fadeOutSec: 0,
        rides: {}, mix: null, soloMix: null,
      };
  const own = itemStyle(s, item);
  if (own) {
    const { preset, amount, picked } = own;
    p = {
      ...p, ...heldTo(amount === 1 ? preset.macros : scaleMacros(preset.macros, amount), stands ? fixesIn(s) : {}),
      ...(picked ? { targetLufs: preset.targetLufs, ceilingDb: preset.ceilingDb } : {}),
    };
  }
  if (!stands && (item.fixesEnabled ?? true)) for (const fix of itemFixes(item)) applyFixToParams(p, fix, item.balanceOffsetDb ?? 0);
  // Every new song is matched to your own releases: each one by its own measure.
  if (!stands && p.matchEqGains.length === 0 && s.houseEvery && item.profile) {
    p.matchEqGains = [...(houseFit(s.houseSound.songs, item.profile)?.deltaGains ?? [])];
  }
  // Where it lands: its own trim, and its place under the loudest song when
  // the record keeps its levels. With neither, the target is left alone.
  if (s.albumLevels === 'record' || item.trimDb) {
    const lands = landingsOf(s, base.targetLufs).get(item.id);
    if (lands !== undefined && lands !== null) p.targetLufs = lands;
  }
  return p;
}

/** A queued song that is to have the style that suits it: each is to have its own, and none is picked for it. */
export const getsSuited = (s: JMasterState, item: BatchItem): boolean =>
  s.batchSuits && !findPreset(s, item.presetId) && !asItStands(s, item);

/**
 * The style a queued song gets of its own, and how much of it: the one picked
 * for it, or the one that suits it. Null is the settings as they stand. A
 * picked one brings its loudness along; how loud a list with a style for each
 * song is, the list says.
 */
export function itemStyle(
  s: JMasterState, item: BatchItem,
): { preset: NonNullable<ReturnType<typeof findPreset>>; amount: number; picked: boolean } | null {
  const own = findPreset(s, item.presetId);
  if (own) return { preset: own, amount: 1, picked: true };
  if (!item.suits || !getsSuited(s, item)) return null;
  const preset = findPreset(s, item.suits.presetId);
  return preset ? { preset, amount: item.suits.amount, picked: false } : null;
}

/** What the levels go by for a queued song: one that goes out as it stands is measured, a repair and its desk included. */
function levelTrackOf(s: JMasterState, item: BatchItem): LevelTrack {
  const stands = asItStands(s, item);
  return {
    lufs: stands ? s.deskLufs ?? s.source?.lufs : item.lufs, trimDb: item.trimDb, ownTarget: findPreset(s, item.presetId)?.targetLufs,
    // Looked at, and there was nothing to measure.
    unreadable: !stands && !!item.scanned && (item.lufs === undefined || item.durationSec === undefined),
  };
}

/**
 * A run's landings, settled before its first render: a song that joins the
 * queue meanwhile moves nobody's level.
 */
let runLandings: Map<number, number | null> | null = null;
let landingsFor: { deps: unknown[]; at: Map<number, number | null> } | null = null;

/** Where each queued song is set to land, by its id. Worked out once for as long as nothing it hangs on changes. */
function landingsOf(s: JMasterState, target: number): Map<number, number | null> {
  if (runLandings) return runLandings;
  const deps = [s.batchItems, s.albumLevels, target, s.trackPath, s.source, s.deskLufs, s.userPresets, openStands(s)];
  if (!landingsFor || deps.some((dep, i) => dep !== landingsFor!.deps[i])) {
    const lands = planLevels(s.albumLevels, target, s.batchItems.map((it) => levelTrackOf(s, it)));
    landingsFor = { deps, at: new Map(s.batchItems.map((it, i) => [it.id, lands[i]])) };
  }
  return landingsFor.at;
}

/** What a match curve was fitted to: one reference song, or your own releases. */
export interface MatchOrigin { kind: 'track' | 'house'; name: string }

/**
 * Kept by the curve itself, so an undo, a redo and an A/B all still know. A
 * curve nobody here fitted (it came with a project) has no entry.
 */
const curveFrom = new Map<string, MatchOrigin>();

function nameCurve(gains: readonly number[], from: MatchOrigin): void {
  const key = gains.join(',');
  curveFrom.delete(key);
  curveFrom.set(key, from);
  if (curveFrom.size > 500) curveFrom.delete(curveFrom.keys().next().value!);
}

export function matchOrigin(gains: readonly number[]): MatchOrigin | null {
  return gains.length > 0 ? curveFrom.get(gains.join(',')) ?? null : null;
}

/** The curve on the console is your own releases'. In a project nothing says so, but it is what fits the song to them. */
function fromHouse(s: JMasterState, item: BatchItem): boolean {
  const from = matchOrigin(s.matchEqGains);
  if (from) return from.kind === 'house';
  const fit = item.profile && houseFit(s.houseSound.songs, item.profile);
  return !!fit && s.matchEqGains.length > 0 && fit.deltaGains.every((g, i) => Math.abs(g - s.matchEqGains[i]) < 0.05);
}

/** Whether a queued track goes out matched to your own releases: it does, it will once its scan is in, or it doesn't. */
export function houseNote(s: JMasterState, item: BatchItem): 'fitted' | 'waits' | null {
  // The open song has the curve that is on its console.
  if (isOpen(s, item) && (s.matchEqGains.length > 0 || openStands(s))) return fromHouse(s, item) ? 'fitted' : null;
  if (!s.houseEvery || s.houseSound.songs.length === 0) return null;
  return item.profile ? 'fitted' : item.scanned ? null : 'waits';
}

/** How long a queued track runs once its trims are taken; undefined until its length is known. */
export function keptItemSec(s: JMasterState, item: BatchItem): number | undefined {
  // (A drift repair plays in place of the loaded file, at its own length.)
  const sec = asItStands(s, item) ? s.source?.durationSec : item.durationSec;
  return sec === undefined ? undefined : keptLength(trackParams(s, chainParamsFrom(s), item), sec);
}

/** One song as the album has it. */
export interface AlbumRow {
  id: number;
  name: string;
  /** How loud it comes in, LUFS; undefined until it has been measured. */
  lufs?: number;
  /** How long it runs on the disc, its trims taken. */
  keptSec?: number;
  /** Where it is set to land, LUFS; null while that can't be said. */
  lands: number | null;
  trimDb: number;
  /** What lies between it and the next one; null after the last. */
  join: PlannedJoin | null;
  /** Its file can't be read. */
  unreadable: boolean;
}

export interface AlbumView {
  rows: AlbumRow[];
  /** One between every two songs. */
  joins: PlannedJoin[];
  /** Gaps in, overlaps out; as far as it has been measured. */
  runtimeSec: number;
  /** Songs still to be measured. */
  waiting: number;
}

let albumFor: { deps: unknown[]; view: AlbumView } | null = null;

/**
 * The album as it stands: every song, where it lands and how it goes into
 * the next. The same object for as long as nothing it hangs on changes, so
 * the sheet doesn't redraw with every meter frame.
 */
export function albumView(s: JMasterState): AlbumView {
  const deps = [
    s.batchItems, s.albumLevels, s.albumJoin, s.albumGapSec, s.albumFadeSec, s.targetLufs,
    s.trimStartSec, s.trimEndSec, s.source, s.trackPath, s.driftRepair, s.deskLufs, s.deskStems, s.faders, s.userPresets, openStands(s),
  ];
  if (!albumFor || deps.some((dep, i) => dep !== albumFor!.deps[i])) {
    const songs = s.batchItems.map((it) => ({ ...levelTrackOf(s, it), keptSec: keptItemSec(s, it), join: it.join }));
    const plan = planAlbum(songs, {
      levels: s.albumLevels, target: s.targetLufs, join: s.albumJoin, gapSec: s.albumGapSec, fadeSec: s.albumFadeSec,
    });
    albumFor = {
      deps,
      view: {
        rows: s.batchItems.map((it, i) => ({
          id: it.id, name: itemName(s, it), lufs: songs[i].lufs, keptSec: songs[i].keptSec,
          lands: plan.lands[i], trimDb: it.trimDb ?? 0, join: plan.joins[i] ?? null, unreadable: !!songs[i].unreadable,
        })),
        joins: plan.joins, runtimeSec: plan.runtimeSec, waiting: plan.waiting,
      },
    };
  }
  return albumFor.view;
}

/** The album's running time as far as it has been measured: gaps count, overlaps count once. */
export function albumRuntimeSec(s: JMasterState): number {
  return albumView(s).runtimeSec;
}

interface FileSource { path?: string; file?: File }
type FileAudio = Awaited<ReturnType<typeof engine.decodeOnly>>;

/** A queued song's file, read and decoded. */
async function fileAudio(src: FileSource, onDecode?: () => void): Promise<FileAudio & { tags: SongTags }> {
  const bridge = (window as any).jmaster;
  const bytes: ArrayBuffer = src.path ? await bridge.readFileByPath(src.path) : await src.file!.arrayBuffer();
  onDecode?.();
  // (Before the decoder, which takes the bytes away.)
  const tags = readTags(bytes);
  return { ...await engine.decodeOnly(bytes), tags };
}

/**
 * A batch or album track's audio: when it is the loaded track and a drift
 * repair plays in place of that file, the repair (with its own loudness);
 * otherwise the file.
 */
async function itemAudio(s: JMasterState, src: FileSource, onDecode?: () => void): Promise<FileAudio & { lufs?: number; tags?: SongTags }> {
  if (s.driftRepair && src.path && src.path === s.trackPath) {
    const cur = engine.currentAudio();
    if (cur) return cur;
  }
  return fileAudio(src, onDecode);
}

/**
 * A queued song as its settings send it into the chain. The loaded one may
 * have something laid over it (its flicker taken out, stems, a take), which
 * goes in first, mixed where the solve mixes it; no other song has.
 */
async function itemInput(
  s: JMasterState, src: { path?: string }, plain: { l: Float32Array; r: Float32Array; lufs: number }, params: ChainParams,
): Promise<{ l: Float32Array; r: Float32Array; lufs: number; params: ChainParams }> {
  const mixed = src.path && src.path === s.trackPath && mixFor(params) ? await engine.inputFor(params) : null;
  return mixed ?? { ...plain, params };
}

export interface ExportHistoryEntry {
  name: string;
  path: string | null;
  format: string;
  bytes: number;
  lufs: number;
  truePeakDb: number;
  when: string;
}

/** The last export, kept for its report. */
export interface LastExport {
  fileName: string;
  /** Folder the master was saved in (null in the browser preview). */
  dir: string | null;
  title: string;
  sourceName: string;
  when: string;
  stats: ExportStats;
  report: RenderReport | null;
  console: ConsoleState;
  /** The releases its match curve was fitted to, by the name you gave them, when that is where it came from. */
  house?: string | null;
  /** What was done to its stems, and what was recorded over it; empty when it is the file as it came. */
  desk?: string[];
  presetName: string | null;
  source: { lufs: number; truePeakDb: number; lra: number; sampleRate: number; bitDepth: number | null; durationSec: number };
  tempoBpm: number;
  repaired: boolean;
  meta: JMasterState['meta'];
}

/** .jmaster project document (version 2; version 1 files open as they were). */
interface ProjectFile {
  app: 'J-Master';
  fileVersion: 1 | 2;
  savedAt: string;
  /**
   * `repair`: a drift repair to re-run when the project opens, with the
   * length of the file it was made for (another file is left alone). The
   * console's cuts and rides are where they are in the file, not in the
   * repair: they move along when it is re-run. `work`: what has been done to
   * the song (before 3.4 it isn't said).
   */
  track: { name: string; path: string | null; repair?: SavedRepair; tempoScale?: number; work?: Work } | null;
  console: ConsoleState;
  snapshots: { A: ConsoleSnapshot | null; B: ConsoleSnapshot | null };
  activeSlot: Slot;
  meta: JMasterState['meta'];
  yearTyped?: boolean;
  export: {
    format: ExportFormat; bitDepth: ExportBitDepth; mp3Kbps: 192 | 256 | 320; opusKbps: 128 | 192 | 256;
    rate?: ExportRate; dither?: DitherKind;
  };
  batch: { dir: string | null; suits?: boolean; items: { name: string; path: string | null; presetId: string | null; isrc?: string; fixesEnabled?: boolean; trimDb?: number; join?: AlbumJoin }[] };
  album?: { upc: string; gapSec: number; levels?: LevelMode; join?: JoinKind; fadeSec?: number };
  /** The user presets this console and queue refer to. */
  presets?: UserPreset[];
  cover?: { mime: string; name: string; width: number; height: number; b64: string; ofFile?: true } | null;
  /** Which of the details came out of the song's file. */
  fromFile?: string[];
  /** Vocals, drums, bass: the files of the stems and recordings laid over the track. How loud each is, the console says. */
  desk?: SavedDesk;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Set while a load is asked for that brings a project's own settings: nothing is fixed or matched over them. */
let ownSettings = false;
/** The newest thing that was asked to be opened, a song or a project: whatever was asked for before it is dropped. */
let loadToken = 0;
let opens = 0;
/** How many songs and projects were asked for so far: whoever must look first what there is to open can tell if it still counts. */
export const opensAsked = (): number => opens;
/** The same for the cover: of two pictures, the last one chosen stays, however long the first takes to read. */
let coversAsked = 0;
const NOTHING_OPENING = { loading: false, loadingName: null, loadPhase: null } as const;
/** Bumps per repair and per load: only the latest repair may land or clear the progress. */
let repairToken = 0;
/** A project opened without its audio: what to restore once it's loaded. */
let pendingProject: {
  track: { name: string; path: string | null };
  /** The project's reading of the tempo (double or half time), for when the track arrives. */
  tempoScale: number;
  corrections: TrackCorrections;
  /** The project's drift repair, re-run when its own track arrives. */
  repair: SavedRepair | null;
  /** Its stems and takes, laid over it again then. */
  desk: SavedDesk | null;
  work: Work;
} | null = null;

/** What has been done to a project's song. One from before 3.4 doesn't say: it goes out as it was left. */
function cleanWork(raw: unknown): Work {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sound = (v: unknown): Worked => (v === 'no' || v === 'loudness' ? v : 'yes');
  return { song: r.song !== false, A: sound(r.A), B: sound(r.B) };
}

interface SavedRepair {
  targetBpm: number;
  /** The file's length when it was repaired; null in a project that didn't record it. */
  fileSec?: number | null;
  /** The project's cuts and rides are in the file's seconds. Before 3.4 they were in the repair's, and nothing said so. */
  times?: 'file';
}

/** A drift repair from a project file: a plain tempo in a sane range (and a length), or null. */
function cleanRepair(raw: unknown): SavedRepair | null {
  const r = raw as { targetBpm?: unknown; fileSec?: unknown; times?: unknown } | null;
  const bpm = r?.targetBpm;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm < 40 || bpm > 300) return null;
  const sec = r?.fileSec;
  return {
    targetBpm: bpm, fileSec: typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? sec : null,
    ...(r?.times === 'file' ? { times: 'file' } : {}),
  };
}

/** The repair to save: the one being stretched, else the one in place (null without either). */
function repairToSave(s: JMasterState): SavedRepair | null {
  const bpm = s.repairing?.targetBpm ?? s.driftRepair?.targetBpm;
  if (bpm === undefined || !s.source) return null;
  return { targetBpm: bpm, fileSec: s.driftRepair?.originalDurationSec ?? s.source.durationSec, times: 'file' };
}

/**
 * A project's repair, re-run on the file it was made for: the same file
 * analyzes the same, so the same tempo gives the same stretch. A file of
 * another length is another take, and is left as it is. `saved`: the cuts
 * and rides as the project has them.
 */
function rerunRepair(repair: SavedRepair, saved: TrackCorrections, set: Setter, get: Getter): void {
  const src = get().source;
  if (!src) return;
  if (repair.fileSec != null && Math.abs(src.durationSec - repair.fileSec) > 0.01) {
    get().pushToast('The song’s file has changed since its tempo was steadied, so it plays as it came.', 'warn');
    return;
  }
  void get().repairDrift(repair.targetBpm);
  // Both wait for the tempo, but only one of them then has a song to stretch:
  // these are in place by the time that is done and they move along with it.
  // (Whatever becomes of them, a project can be saved.)
  if (repair.times !== 'file') timesInFile = putInFile(repair.targetBpm, saved, set, get).catch(() => undefined);
}

/** Settles once the cuts and rides of a project from before 3.4 are in the file's seconds: until then a save waits, one at a time. */
let timesInFile: Promise<void> = Promise.resolve();
let saveWaits = false;

/**
 * The cuts and rides of a project from before 3.4, in the repaired song's
 * seconds there, put where they are in the file. What you changed while the
 * tempo was being measured is where you put it; the rest still moves, also
 * in the steps that can be undone.
 */
async function putInFile(targetBpm: number, saved: TrackCorrections, set: Setter, get: Getter): Promise<void> {
  const was = get();
  const map = await engine.momentsOf(targetBpm).catch(() => null);
  const s = get();
  if (!map || !s.source || s.source !== was.source) return;
  const { durationSec } = s.source;
  const there = atMoments({ ...captureConsole(s), ...saved }, map);
  const put = (c: ConsoleState): ConsoleState => {
    const rides = Object.fromEntries((Object.keys(c.rides) as RideKey[])
      .map((k) => [k, c.rides[k] === was.rides[k] ? there.rides[k] : c.rides[k]]).filter(([, lane]) => lane));
    const own = (['trimStartSec', 'trimEndSec', 'fadeInSec', 'fadeOutSec'] as const).filter((k) => c[k] === was[k]).map((k) => [k, there[k]]);
    return fitToTrack({ ...c, ...Object.fromEntries(own), rides }, durationSec);
  };
  moveHistory(put, set);
  const { trimStartSec, trimEndSec, fadeInSec, fadeOutSec, rides } = put(captureConsole(s));
  set({ trimStartSec, trimEndSec, fadeInSec, fadeOutSec, rides });
  pushParams(get);
}

/** Bumped by every stop, so an audition still rendering never starts late. */
let auditionToken = 0;

function stopStaleAudition(get: Getter): void {
  const a = get().audition;
  if (a.active || a.busy) get().stopAudition();
}

export interface MasterItReport {
  presetId: string;
  presetName: string;
  /** Why this style: a sentence. */
  why: string;
  /** How much of it went in, and why it was held back when it was. */
  amount: number;
  eased: string | null;
  /** The fixes it put in, by their issues' ids. */
  fixed: string[];
  /** The loudness it set, LUFS. */
  targetLufs: number;
  /** How things stood before: what "Undo everything" goes back to. */
  before: { console: ConsoleState; genre: string; slot: Slot; work: Work };
  /** The genre tag it set. */
  genre: string;
  /** The style and the loudness, as they were when they were switched off: switched on, they come back the same. */
  parked: {
    style?: Pick<ConsoleState, 'macros' | 'presetId' | 'lastPresetId' | 'presetAmount'> & { genre: string };
    loudness?: Pick<ConsoleState, 'targetLufs' | 'ceilingDb' | 'platformId'>;
  };
}

/** What has been done to a song since it was opened: nothing, only how loud it goes out, or more than that. */
export type Worked = 'no' | 'loudness' | 'yes';

/**
 * The same by what it was done to: the song itself (its problems, its ends,
 * its lines, a curve), which is there in A and in B, and the sound that each
 * of the two gives it.
 */
export interface Work extends Record<Slot, Worked> { song: boolean }

/** What has been done to the open song, in the settings that are lit. */
export const worked = (s: Pick<JMasterState, 'work' | 'activeSlot'>): Worked => (s.work.song ? 'yes' : s.work[s.activeSlot]);

/** Nothing yet. The other settings, picked for it by hand, are as much as they differ from the ones it is opened in. */
function untouched(s: JMasterState): Work {
  const { A, B } = s.snapshots, there = s.activeSlot === 'A' ? B : A;
  const other: Worked = there ? soundStep(captureSound(s), there) : 'no';
  return { song: false, A: s.activeSlot === 'A' ? 'no' : other, B: s.activeSlot === 'B' ? 'no' : other };
}

/** The settings in `slot` are made these: whatever has been done to these has been done to them. A project that waits for its song has them too. */
function workCopied(slot: Slot, { work, activeSlot }: JMasterState): Pick<JMasterState, 'work'> {
  const copied = (w: Work): Work => ({ ...w, [slot]: w[activeSlot] });
  if (pendingProject) pendingProject.work = copied(pendingProject.work);
  return { work: copied(work) };
}

/** Taken back to how it stood in `slot` at an earlier time. What has become of the other settings since is theirs. */
const workAsOf = (was: Work, slot: Slot, now: Work): Work => ({ ...now, song: was.song, [slot]: was[slot] });

export interface JMasterState extends TrackCorrections, DeskState {
  /** Where you are: the overview, or a tab of one of the four steps. */
  place: Place;
  /** The tab each step was last on, and opens on again. */
  lastTab: Readonly<Record<StepId, Place>>;
  /** The meters stand beside the song (kept between sessions). */
  metersOpen: boolean;
  loaded: boolean;
  loading: boolean;
  /** File name of the load in flight (drives the loading veil). */
  loadingName: string | null;
  loadError: string | null;
  source: SourceInfo | null;
  /** Filesystem path of the loaded audio (Electron), for project files. */
  trackPath: string | null;
  /** Playback loop region (session-only). */
  loopStartSec: number | null;
  loopEndSec: number | null;
  /** Recently loaded audio files (Electron only: needs a filesystem path). */
  recentFiles: { name: string; path: string }[];
  keysOpen: boolean;
  /** The About sheet: versions, updates, signing, report a problem. */
  aboutOpen: boolean;
  /** The command palette (Ctrl+K). */
  paletteOpen: boolean;
  /** Front-cover art embedded into export tags (session + project file). */
  coverArt: CoverArt | null;
  /** What the details took from the open song's own file. */
  fromFile: FromFile;
  userPresets: UserPreset[];
  /** Built-in styles pinned to the top of the list. */
  favourites: string[];
  /** The preset the console was last set from, for "modified" + revert. */
  lastPresetId: string | null;
  /** How much of the preset is dialled in (1 = as written). */
  presetAmount: number;
  /** Extra formats saved beside every export, from the same render. */
  exportExtras: ExportFormat[];
  /** Where the last export's companions went (names or paths). */
  exportExtrasSaved: string[];

  macros: MacroValues;
  /** What this song's fixes need of the style's sliders. */
  sliderFixes: SliderFixes;
  presetId: string | null;
  platformId: string | null;
  targetLufs: number;
  ceilingDb: number;
  /** The peak clipper ahead of the limiter. */
  clipMode: ClipMode;
  bypass: boolean;
  /** Monitor matrix (preview-only): mono fold, side solo, or one channel. */
  monitor: MonitorMode;
  /** Platform whose loudness normalization playback imitates (null = off). */
  normPreview: string | null;
  /** Which analyser the meters rack shows. */
  meterView: 'spectrum' | 'scope' | 'loudness';
  /** Spectrum drawn with a 4.5 dB/octave tilt, so a balanced mix reads level. */
  spectrumSlope: boolean;
  limiterDelta: boolean;
  /** Hearing only what "Remove shimmer" takes away. */
  shimmerSolo: boolean;
  /** Where the search for shimmer stands, and how far along it is (0..1): the setting is heard once it is 'ready'. */
  shimmerState: 'none' | 'finding' | 'ready' | 'failed';
  shimmerPct: number;
  advEq: AdvEqBand[];
  stems: StemTrims;
  /** Which side of "Match a song" shows: one song, or your own releases. */
  matchMode: 'track' | 'house';
  matchRef: {
    name: string; lufs: number; sideRatioDb: number;
    /** The reference's own spectrum, so the curve can be re-fitted per track. */
    bands: number[];
    deltaGains: number[]; suggestedWidth: number;
  } | null;
  matchLoading: boolean;
  /** The loaded track's own profile, once "Match a song" has asked for it. */
  srcProfile: SoundProfile | null;
  /** Your own releases as numbers, under the name you gave them (kept between sessions). */
  houseSound: HouseSound;
  /** Every new song: what is loaded or queued takes its own curve from your own releases. */
  houseEvery: boolean;
  /** Releases being measured for it. */
  houseReading: { done: number; total: number; name: string } | null;
  /** What "Master it for me" did and why, for the overview. */
  masterItReport: MasterItReport | null;
  /**
   * What somebody has done to this song. While that is nothing, whatever is
   * set was left from the song before it, or went in by itself on opening
   * because you asked for that on every song. Undo and projects keep it.
   */
  work: Work;
  masterItBusy: boolean;
  audition: { active: boolean; mode: 'codec' | 'master'; busy: boolean };
  metronome: boolean;
  gridEnabled: boolean;
  loudnessLane: boolean;
  /** Tempo lane on the waveform (shown when the tempo drifts). */
  tempoLane: boolean;
  /** Recording is on: while the song plays, a knob that is touched writes its ride. */
  rideArmed: boolean;
  /** The knob the strip and its fader show. */
  rideLane: RideKey;
  /** Where the pass being recorded holds each knob it has (offsets); null when none is being recorded. */
  rideHold: Partial<Record<RideKey, number>> | null;
  /** The waveform keeps the playhead in view while playing. */
  followPlayhead: boolean;
  tempo: TempoInfo | null;
  /** A request for the waveform to frame a stretch of the track. */
  waveFocus: { startSec: number; endSec: number; seq: number } | null;
  /**
   * The drift repair playing in place of the file (the engine holds both):
   * the steady tempo, the drift it removed, and the file's own length.
   */
  driftRepair: DriftRepair | null;
  /** A repair being stretched. */
  repairing: { targetBpm: number; pct: number } | null;
  repairOpen: boolean;

  diagIssues: DiagIssue[];
  diagChecks: DiagCheck[];
  autoFix: boolean;

  /** A/B console snapshots for loudness-matched comparisons. */
  activeSlot: Slot;
  snapshots: { A: ConsoleSnapshot | null; B: ConsoleSnapshot | null };

  playing: boolean;
  playheadSec: number;
  meters: MeterFrame | null;
  /** Where an export of the console as it stands would land (null while it is being worked out). */
  masterEstimate: MasterEstimate | null;

  theme: 'plate' | 'paper';
  waveView: 'wave' | 'spec';
  /** A master, or a video of it, on its way to the disk. */
  exporting: (ExportProgress & { video?: true }) | null;
  exportStats: ExportStats | null;
  exportSavedTo: string | null;
  exportFormat: ExportFormat;
  exportBitDepth: ExportBitDepth;
  exportRate: ExportRate;
  videoShape: VideoShape;
  videoLook: VideoLook;
  exportDither: DitherKind;
  exportMp3Kbps: 192 | 256 | 320;
  exportOpusKbps: 128 | 192 | 256;
  exportHistory: ExportHistoryEntry[];
  lastExport: LastExport | null;
  processedView: boolean;
  /** The choice behind it, kept between tracks and sessions (a very long track opens without). */
  masterView: boolean;
  /** How the master is drawn beside the song: over it (false), or apart (true). */
  outSplit: boolean;
  /** Mirror of engine.previewPending, so the UI re-renders when it flips. */
  previewPending: boolean;
  /** The last solve came back with nothing. */
  previewFailed: boolean;
  /** Where the last solve landed when that was short of the target; null when it got there. */
  landedShort: number | null;
  /** Shared release metadata written into exports (title is per-track). */
  meta: { artist: string; album: string; year: string; genre: string; catalog: string; comment: string };
  /** The year was typed in. One that wasn't is this year's at every start. */
  yearTyped: boolean;
  toasts: Toast[];

  batchOpen: boolean;
  batchItems: BatchItem[];
  /** Each song of the list gets the style that suits it; otherwise they all get the settings as they stand. */
  batchSuits: boolean;
  batchRunning: boolean;
  batchDir: string | null;

  /** Compare versions: versions of one song side by side (their state is in state/takes). */
  takesOpen: boolean;

  albumOpen: boolean;
  albumUpc: string;
  /** How loud the queued songs land beside each other, under Several songs and on the album. */
  albumLevels: LevelMode;
  /** What lies between two songs, unless a song has its own way into the next. */
  albumJoin: JoinKind;
  albumGapSec: number;
  albumFadeSec: number;
  albumAssembling: { phase: string; pct: number } | null;
  albumResult: {
    imagePath: string;
    /** Null when the image was made and only its list of tracks couldn't be written. */
    cuePath: string | null;
    totalMin: number;
    /**
     * What each song really came out at, by its id: `reached` is false when
     * the limiter ran out of loudness before the target; `pulledDb` is how
     * far the overlap before it had to give way to stay under the ceiling.
     */
    landed?: Record<number, { lufs: number; reached: boolean; pulledDb: number }>;
  } | null;
  /** A running order on offer: the queue's songs in it, where each stands now, and why it goes there. */
  albumOrder: { id: number; was: number; reason: string; energy: number }[] | null;
  /** The order as it was before a suggested one was taken (ids), for the way back. */
  albumOrderWas: number[] | null;

  /** Accepts a pending read so load order follows request order. */
  loadFile(data: ArrayBuffer | Promise<ArrayBuffer>, name: string, path?: string | null): Promise<void>;
  /** Goes to a place. What only runs while its tab is in view (a recording, a solo, an audition) ends there. */
  go(place: Place): void;
  /** Goes to a step, on the tab it was last on. */
  goStep(step: StepId): void;
  setMetersOpen(open: boolean): void;
  setMacro(key: keyof MacroValues, value: number): void;
  setRideArmed(on: boolean): void;
  setRideLane(key: RideKey): void;
  /**
   * Turns a knob as it is shown, its ride included, from `from` to `value`:
   * while recording is on and the song plays it writes the ride; a knob that
   * rides takes its whole line along; any other is simply set.
   */
  turnKnob(key: RideKey, value: number, from?: number): void;
  /** A knob and its ride set together: a module switched out of the chain, or back in. */
  setModule(key: keyof MacroValues, value: number, lane: RideLane | undefined): void;
  /** A knob's line, as drawn on the strip; everything under one `gesture` is one undo step. */
  drawRide(key: RideKey, lane: RideLane | undefined, gesture: string): void;
  /** Takes a knob's ride off, or every one. */
  clearRide(key?: RideKey): void;
  /** Lays a suggested ride, or takes it off again. */
  toggleRideTip(tip: RideTip): void;
  applyPreset(id: string): void;
  /** How much of the current preset to dial in: 0 = none of it, 1 = as written, up to 1.5. */
  setPresetAmount(amount: number): void;
  applyPlatform(id: string): void;
  nudgeTarget(delta: number): void;
  nudgeCeiling(delta: number): void;
  setClipMode(mode: ClipMode): void;
  setFade(which: 'in' | 'out', sec: number): void;
  setFadeCurve(which: 'in' | 'out', curve: FadeCurve): void;
  /** Start and end: where the kept part starts or ends, in seconds of the track. */
  setTrim(which: 'start' | 'end', sec: number): void;
  clearTrim(): void;
  setAirRestore(amount: number): void;
  setDeshimmer(amount: number): void;
  setShimmerSolo(on: boolean): void;
  setSourceFix(mode: SourceFix): void;
  setBassMono(on: boolean): void;
  setBypass(on: boolean): void;
  setMonitor(mode: MonitorMode): void;
  setNormPreview(platformId: string | null): void;
  setMeterView(view: JMasterState['meterView']): void;
  setSpectrumSlope(on: boolean): void;
  setLimiterDelta(on: boolean): void;
  setBalance(db: number): void;
  autoCenter(): void;
  setMetronome(on: boolean): void;
  setGridEnabled(on: boolean): void;
  setLoudnessLane(on: boolean): void;
  setTempoLane(on: boolean): void;
  setFollowPlayhead(on: boolean): void;
  /** Re-reads the tempo at double or half time. */
  rescaleTempo(factor: 2 | 0.5): void;
  /** Frames [startSec, endSec] on the waveform. */
  focusWave(startSec: number, endSec: number): void;
  openRepair(open: boolean): void;
  /** Stretches the track onto one steady tempo, pitch unchanged; the file stays for revertRepair. */
  repairDrift(targetBpm: number): Promise<void>;
  cancelRepair(): void;
  /** Puts the file back in place of its repair, at once. */
  revertRepair(): void;
  /** Saves the repaired track as a 32-bit float WAV. */
  saveRepairedWav(): Promise<void>;
  switchSlot(slot: Slot): void;
  /** Copies the active console into the other slot. */
  copyToOtherSlot(): void;
  setAutoFix(on: boolean): void;
  /** "Fix all": every fix that is recommended and not in yet, as one undo step. Says what it put in. */
  applyDiagFixes(): string[];
  fixIssue(id: string): void;
  /** Takes a fix out again. */
  unfixIssue(id: string): void;
  undoDepth: number;
  redoDepth: number;
  undo(): void;
  redo(): void;
  saveProject(): Promise<void>;
  setMatchMode(mode: JMasterState['matchMode']): void;
  /** Analyzes a reference track: the dropped file, or one picked now. */
  loadReference(dropped?: File): Promise<void>;
  /** Measures your own releases: the dropped files, or some picked now. Resolves when they are in. */
  addHouseSongs(dropped?: File[]): Promise<void>;
  /** Leaves what is still to be measured; what is in stays. */
  stopHouseReading(): void;
  removeHouseSong(song: HouseSong): void;
  nameHouse(name: string): void;
  setHouseEvery(on: boolean): void;
  /** Matches this song to your own releases: their curve, and the loudness and width that go with it. */
  applyHouse(): Promise<void>;
  /** A file drag hovering the window (null when none). */
  fileDrag: FileDragInfo | null;
  setFileDrag(info: FileDragInfo | null): void;
  /** Phase of the load in flight, for the loading veil. */
  loadPhase: string | null;
  applyMatch(): void;
  clearMatch(): void;
  setAdvBand(index: number, patch: Partial<AdvEqBand>): void;
  resetAdvEq(): void;
  setStem(lane: 'bass' | 'drums' | 'vocal' | 'air', db: number): void;
  startAudition(): Promise<void>;
  setAuditionMode(mode: 'codec' | 'master'): void;
  stopAudition(): void;
  openAlbum(open: boolean): void;
  setAlbumUpc(upc: string): void;
  setAlbumGap(sec: number): void;
  setItemIsrc(id: number, isrc: string): void;
  setAlbumLevels(mode: LevelMode): void;
  /** What every join is that has nothing of its own. */
  setAlbumJoin(kind: JoinKind): void;
  setAlbumFade(sec: number): void;
  setItemTrim(id: number, db: number): void;
  /** How this song goes into the next one; null puts it back to the album's way. */
  setItemJoin(id: number, join: AlbumJoin | null): void;
  /** Every join back to the album's way. */
  clearItemJoins(): void;
  /** Works out a running order and puts it on offer; nothing moves. */
  suggestAlbumOrder(): void;
  applyAlbumOrder(): void;
  dismissAlbumOrder(): void;
  /** Back to the order from before the suggested one. */
  undoAlbumOrder(): void;
  /** Moves a song this many places down the queue (up when negative), as far as there are places. */
  moveBatchItem(id: number, delta: number): void;
  removeBatchItem(id: number): void;
  assembleAlbum(): Promise<void>;
  masterIt(): Promise<void>;
  /** Back to before "Master it for me", whatever was done since, the genre tag with it. One step, which can be undone. */
  undoMasterIt(): void;
  /** One thing it did, out of the master or back in: a fix by its issue's id, 'style' or 'loudness'. */
  setChange(id: string, on: boolean): void;
  togglePlay(): void;
  stop(): void;
  seekSec(sec: number): void;
  /** Loops the section at `atSec` (default: playhead); same section again clears. */
  toggleLoop(atSec?: number): void;
  /** Loops any stretch of the track. */
  setLoopRange(startSec: number, endSec: number): void;
  clearLoop(): void;
  pruneRecentFile(path: string): void;
  openKeys(open: boolean): void;
  openAbout(open: boolean): void;
  openPalette(open: boolean): void;
  /** Downscales to ≤1000 px JPEG and stores it for embedding on export. */
  /** `ofSong`: it came with the open song, and goes with it. */
  setCoverFromFile(file: File, ofSong?: boolean): Promise<void>;
  clearCover(): void;
  /** Saves the console as a user preset (same name overwrites). */
  saveUserPreset(name: string): void;
  deleteUserPreset(id: string): void;
  /** Pins a style (yours or a built-in one) to the top of the list, or lets it go. */
  toggleFavourite(id: string): void;
  /** Re-applies the preset the console was last set from. */
  revertPreset(): void;
  toggleExportExtra(format: ExportFormat): void;
  setTheme(theme: 'plate' | 'paper'): void;
  setWaveView(view: 'wave' | 'spec'): void;
  /** The last export's result is read: the form again. */
  clearExport(): void;
  setExportFormat(format: ExportFormat): void;
  setExportBitDepth(depth: ExportBitDepth): void;
  setExportRate(rate: ExportRate): void;
  setVideo(patch: { videoShape: VideoShape } | { videoLook: VideoLook }): void;
  setExportDither(kind: DitherKind): void;
  setExportMp3Kbps(kbps: 192 | 256 | 320): void;
  setExportOpusKbps(kbps: 128 | 192 | 256): void;
  setProcessedView(on: boolean): void;
  setOutSplit(on: boolean): void;
  toggleItemFixes(id: number): void;
  setMeta(field: keyof JMasterState['meta'], value: string): void;
  /** Measures the open song's own balance for “Match a song”, once. */
  measureSong(): Promise<void>;
  startExport(fileName: string, title: string): void;
  /** Saves a spec sheet of the last export beside it. */
  saveReport(): Promise<void>;

  openTakes(open: boolean): void;
  openBatch(open: boolean): void;
  addBatchFiles(): Promise<void>;
  addBatchDroppedFiles(files: File[]): void;
  setBatchItemPreset(id: number, presetId: string | null): void;
  setBatchSuits(on: boolean): void;
  clearBatch(): void;
  chooseBatchDir(): Promise<void>;
  startBatch(): Promise<void>;
  cancelBatch(): void;

  pushToast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: number): void;
}

export function encodeOptionsFrom(s: JMasterState): EncodeOptions {
  return {
    format: s.exportFormat,
    bitDepth: s.exportBitDepth,
    mp3Kbps: s.exportMp3Kbps,
    opusKbps: s.exportOpusKbps,
    sampleRate: s.exportRate,
    dither: s.exportDither,
  };
}

export function tagsFrom(
  s: JMasterState,
  title: string,
  trackNumber?: number,
  trackTotal?: number,
  isrc?: string,
): TrackTags {
  return {
    title: title || undefined,
    artist: s.meta.artist || undefined,
    album: s.meta.album || undefined,
    year: s.meta.year || undefined,
    genre: s.meta.genre || undefined,
    catalog: s.meta.catalog || undefined,
    comment: s.meta.comment || undefined,
    isrc: isrc && ISRC_RE.test(isrc) ? isrc : undefined,
    trackNumber,
    trackTotal,
    picture: s.coverArt
      ? {
          mime: s.coverArt.mime, data: s.coverArt.data,
          width: s.coverArt.width, height: s.coverArt.height,
        }
      : undefined,
  };
}

let toastSeq = 1;

/** A phase after a colon: "Track 2 of 9: measuring the loudness". */
const midSentence = (phase: string): string => phase.charAt(0).toLowerCase() + phase.slice(1);

/** The formats as people write them. */
const FORMAT_NAME: Readonly<Record<string, string>> = { wav: 'WAV', flac: 'FLAC', mp3: 'MP3', opus: 'Opus' };

export function chainParamsFrom(s: JMasterState): ChainParams {
  const base = defaultParams();
  return {
    ...base,
    tone: s.macros.tone,
    shape: s.macros.shape,
    air: s.macros.air,
    character: s.macros.character,
    density: s.macros.density,
    impact: s.macros.impact,
    width: s.macros.width,
    targetLufs: s.targetLufs,
    ceilingDb: s.ceilingDb,
    clipMode: s.clipMode,
    fadeInSec: s.fadeInSec,
    fadeOutSec: s.fadeOutSec,
    fadeInCurve: s.fadeInCurve,
    fadeOutCurve: s.fadeOutCurve,
    trimStartSec: s.trimStartSec,
    trimEndSec: s.trimEndSec,
    bypass: s.bypass,
    limiterDelta: s.limiterDelta,
    shimmerSolo: s.shimmerSolo,
    monitor: s.monitor,
    monitorGainDb: normPreviewGainDb(s),
    smooth: s.macros.smooth,
    balanceDb: s.balanceDb,
    bassMono: s.bassMono,
    sourceFix: s.sourceFix,
    matchEqGains: s.matchEqGains,
    advEq: s.advEq,
    airRestore: s.airRestore,
    airRestoreHz: s.airRestoreHz,
    deshimmer: s.deshimmer,
    rides: s.rides,
    ...deskParams(s),
    stemBassDb: s.stems.bass,
    stemDrumsDb: s.stems.drums,
    stemVocalDb: s.stems.vocal,
    stemAirDb: s.stems.air,
    metronome: s.metronome,
    gridBpm: s.tempo?.bpm ?? 0,
    // Click counts beats from the first bar so accents land on downbeats.
    gridFirstBeatSec: s.tempo?.firstBarSec ?? s.tempo?.firstBeatSec ?? 0,
  };
}

/** The name a master is made from: the file's own, and which version of it the desk plays. */
export const masterSourceName = (s: JMasterState): string =>
  versionName(s.source?.name ?? '', versionOf(s.deskStems.filter((x) => !x.missing), s.faders));

/** The title of a master until another is typed: the one in the song's file, or what the file is called. */
export const titleOf = (name: string, tags: { title?: string }, version: Parameters<typeof versionName>[1] = null): string =>
  (tags.title ? versionName(`${tags.title}.x`, version) : name).replace(/\.[^.]+$/, '');
export const masterTitle = (s: JMasterState): string =>
  titleOf(masterSourceName(s), s.fromFile, versionOf(s.deskStems.filter((x) => !x.missing), s.faders));

/** The name a queued song goes out under: the loaded one by the version of it that the desk plays. */
const itemName = (s: JMasterState, item: BatchItem): string =>
  (s.trackPath && batchSources.get(item.id)?.path === s.trackPath ? masterSourceName(s) || item.name : item.name);

/** The desk changes what is mastered: a fader is moved, a lane is out, a take is in. */
export const deskPlays = (s: JMasterState): boolean => deskParams(s).mix !== null;

/** What the desk makes of the song: the mix that is mastered, and the one that is only listened to. */
function deskParams(s: JMasterState): Pick<ChainParams, 'mix' | 'soloMix'> {
  if (s.deskStems.length === 0 && s.deskTakes.length === 0) return { mix: null, soloMix: null };
  const stems = s.deskStems.filter((x) => !x.missing), takes = s.deskTakes.filter((x) => x.status === 'ready');
  return {
    mix: deskMix(stems, takes, s.faders),
    soloMix: s.deskSolo.length > 0 ? deskMix(stems, takes, s.faders, s.deskSolo) : null,
  };
}

/**
 * Playback gain that imitates a platform's loudness normalization: a master
 * louder than the platform's reference is turned down by the difference.
 * Quieter masters play as mastered (turning down is all that is counted on;
 * boosting depends on each service's peak rules).
 */
export function normPreviewGainDb(s: { normPreview: string | null; targetLufs: number; landedShort: number | null }): number {
  if (!s.normPreview) return 0;
  const p = PLATFORMS.find((x) => x.id === s.normPreview);
  return p ? Math.min(0, p.targetLufs - masterLufs(s)) : 0;
}

/**
 * How loud the master is, as far as anyone knows: the target, or what the
 * last solve measured when the ceiling holds it short of that. (Kept while
 * the next solve runs, so nothing jumps back to the target and out again.)
 */
export function masterLufs(s: { targetLufs: number; landedShort: number | null }): number {
  return s.landedShort === null ? s.targetLufs : Math.min(s.targetLufs, s.landedShort);
}

function pushParams(get: Getter): void {
  // Whoever moved the faders (an undo, a project), the takes go where they say.
  desk.sync();
  // The engine keeps the master solved for whatever the console holds. While
  // a ride is being recorded it only plays: the knobs stand where the hand
  // has them, and the master is worked out once the pass has landed.
  const p = chainParamsFrom(get());
  if (ridePass.running) engine.updateParams(ridePass.over(p), true);
  else engine.updateParams(p);
}

// ── Part by part: recording ─────────────────────────────────────────────
/** The pass being recorded, if one is. Outside the store: it grows with every move of the hand. */
export const ridePass = new RidePass();
let ridePassSeq = 0;
/** The playhead of the last meter frame, to tell a lap from a step forward. */
let ridePassHead = 0;
/** The drag on the ride strip that made the last undo step: the rest of it belongs to that step. */
let rideGesture = '';

/**
 * The running pass lands: what it wrote becomes the ride, in one undo step.
 * `toSec`: where the song had got to, when the caller knows better than the
 * audio's clock (a lap or the track has just ended).
 */
function landRide(set: Setter, get: Getter, toSec?: number): void {
  if (!ridePass.running) return;
  const s = get();
  const end = keptRange({
    trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: s.source?.durationSec ?? 0,
  })[1];
  const keys = ridePass.keys;
  const rides = ridePass.land(s.rides, toSec ?? engine.heardSec(), end);
  if (keys.some((k) => !sameLane(rides[k], s.rides[k]))) {
    record(get, `ride-pass:${++ridePassSeq}`);
    set({ rides, rideHold: null });
  } else {
    set({ rideHold: null });
  }
  pushParams(get);
}

/** The rides with one knob's line replaced, or taken off. */
function withLane(rides: Rides, key: RideKey, lane: RideLane | undefined): Rides {
  const out = { ...rides };
  if (lane && lane.length >= 2) out[key] = lane; else delete out[key];
  return out;
}

/** A suggested ride laid into a knob's line, or taken out of it again. */
function layTip(tip: RideTip, lane: RideLane | undefined, songSec: number, on: boolean): RideLane | undefined {
  for (const [a, b] of tip.stretches) lane = layShape(tip.key, lane, a, b, on ? tip.offset : 0, tip.rampSec, songSec);
  return lane;
}

/** The undo step for these fixes going in or out: every one its own, and two of them are a slider's. */
const fixStep = (issues: readonly DiagIssue[]): string =>
  `${issues.some(({ action: a }) => a.type === 'width' || a.type === 'smooth') ? 'sliderfix' : 'diagfix'}:${++fixSeq}`;

/** Puts these fixes in where they aren't yet, as one undo step. The names of the ones it put in. */
function putFixesIn(issues: readonly DiagIssue[], set: Setter, get: Getter, byItself = false): string[] {
  const s = get();
  const src = s.source;
  if (!src) return [];
  const todo = issues.filter((i) => !fixApplied(i, s, src.balanceOffsetDb));
  if (todo.length > 0) {
    landRide(set, get);
    record(get, fixStep(todo), { byItself });
  }
  // Two of them work through a slider of the style's, and stay in whichever
  // style is picked: also where the one in force has seen to it already.
  const sliderFixes = { ...s.sliderFixes }, styled = styledMacros(s);
  for (const { action: a } of issues) if (a.type === 'width' || a.type === 'smooth') sliderFixes[a.type] = a.value;
  set({ sliderFixes });
  if (todo.length === 0) return [];
  for (const { action: a } of todo) {
    switch (a.type) {
      case 'bassMono':
        set({ bassMono: true });
        break;
      case 'width':
        // As narrow as it needs; narrower where the style has it so.
        set((st) => ({ macros: { ...st.macros, width: Math.min(a.value, styled.width) } }));
        break;
      case 'balance':
        set({ balanceDb: Math.max(-3, Math.min(3, +(-src.balanceOffsetDb).toFixed(1))) });
        break;
      case 'smooth':
        set((st) => ({ macros: { ...st.macros, smooth: Math.max(a.value, styled.smooth) } }));
        break;
      case 'sourceFix':
        set({ sourceFix: a.mode });
        break;
      case 'restoreAir':
        set({ airRestore: a.amount, airRestoreHz: a.hz });
        break;
      case 'deshimmer':
        set({ deshimmer: a.amount });
        break;
      case 'trim': {
        const ends = silenceOut(a, get());
        const half = keptLength(ends, src.durationSec) / 2;
        set((st) => ({ ...ends, fadeInSec: Math.min(st.fadeInSec, half), fadeOutSec: Math.min(st.fadeOutSec, half) }));
        break;
      }
      case 'fadeIn':
        set((st) => ({ fadeInSec: Math.max(st.fadeInSec, a.sec) }));
        break;
      case 'fadeOut':
        set((st) => ({ fadeOutSec: Math.max(st.fadeOutSec, Math.min(a.sec, keptLength(st, src.durationSec) / 2)) }));
        break;
      case 'ride': {
        // Sized for the knob as it stands now, which may have been turned since the check.
        const tip = rideTipsOf(get()).find((x) => x.id === a.tip.id) ?? a.tip;
        set((st) => ({ rides: withLane(st.rides, tip.key, layTip(tip, st.rides[tip.key], src.durationSec, true)), rideLane: tip.key }));
        break;
      }
    }
  }
  pushParams(get);
  return todo.map((i) => i.fixLabel);
}

/** A fix goes out again: its setting back to where the style has it, or to rest where that would still be the fix. */
function takeFixOut(issue: DiagIssue, set: Setter, get: Getter): void {
  const s = get();
  if (!s.source || !fixApplied(issue, s, s.source.balanceOffsetDb)) return;
  landRide(set, get);
  record(get, fixStep([issue]));
  const a = issue.action;
  switch (a.type) {
    case 'bassMono': set({ bassMono: false }); break;
    case 'width':
    case 'smooth': {
      const { [a.type]: _, ...sliderFixes } = s.sliderFixes;
      const styled = { ...s, macros: styledMacros(s) };
      const at = (fixApplied(issue, styled, 0) ? NEUTRAL_MACROS : styled.macros)[a.type];
      set({ sliderFixes, macros: { ...s.macros, [a.type]: at } });
      break;
    }
    case 'balance': set({ balanceDb: 0 }); break;
    case 'sourceFix': set({ sourceFix: 'none' }); break;
    case 'restoreAir': set({ airRestore: 0 }); break;
    case 'deshimmer': set({ deshimmer: 0, shimmerSolo: false }); break;
    case 'trim': set(silenceBack(a, s)); break;
    case 'fadeIn': set({ fadeInSec: 0 }); break;
    case 'fadeOut': set({ fadeOutSec: 0 }); break;
    case 'ride':
      set((st) => ({ rides: withLane(st.rides, a.tip.key, layTip(a.tip, st.rides[a.tip.key], s.source!.durationSec, false)) }));
      break;
  }
  pushParams(get);
}
let fixSeq = 0;

/** A pass that belongs to a track or a console that is gone. */
function dropRide(set: Setter): void {
  if (!ridePass.running) return;
  ridePass.clear();
  set({ rideHold: null });
}

/** Where a knob stands at a moment of the song, its ride included. Volume's own knob is always at zero. */
export function riddenValue(s: Pick<JMasterState, 'macros' | 'rides' | 'rideHold'>, key: RideKey, sec: number): number {
  const base = key === 'level' ? 0 : s.macros[key];
  return rideClamp(key, base + (s.rideHold?.[key] ?? rideAt(s.rides[key], sec)));
}

let tipsFor: { deps: unknown[]; tips: RideTip[] } = { deps: [], tips: [] };
/** What the song's own parts suggest riding, from the knobs as they stand. */
export function rideTipsOf(s: JMasterState): RideTip[] {
  const deps = [s.source, s.tempo, s.macros.air, s.macros.smooth, s.macros.width, s.sourceFix];
  if (deps.some((d, i) => d !== tipsFor.deps[i]) || tipsFor.deps.length === 0) {
    const d = s.source?.diagnostics;
    tipsFor = {
      deps,
      tips: s.source && s.tempo
        ? rideTips(s.tempo.sections, s.tempo.measures ?? null, engine.loudnessLane, s.macros, engine.sampleRate,
          !!d && !d.deadChannel && d.corrMean >= 0.5 && s.sourceFix === 'none')
        : [],
    };
  }
  return tipsFor.tips;
}

/**
 * A queued track's diagnosis, from its decoded audio, and what it sounds
 * like: its profile and its feel. The last two are extras: a song that
 * can't be read that way is still diagnosed.
 */
async function diagnoseItem(
  l: Float32Array, r: Float32Array, durationSec: number, clippedRuns?: number,
): Promise<Required<Pick<BatchItem, 'lufs' | 'balanceOffsetDb' | 'fixes' | 'suits'>> & Pick<BatchItem, 'profile' | 'feel'>> {
  const a = await engine.analyzeBuffers(l, r, clippedRuns);
  const { issues } = deriveDiagnosis(a.diagnostics, a.balanceOffsetDb, a.checks, durationSec);
  const p = await engine.profileBuffers(l, r).catch(() => null);
  const song = await engine.songOf(l, r).catch(() => null);
  return {
    lufs: a.lufs, balanceOffsetDb: a.balanceOffsetDb, fixes: issues,
    profile: p ? { bands: Array.from(p.bands), lufs: p.lufs, sideRatioDb: p.sideRatioDb } : undefined,
    feel: (song && songFeel(song.bpm, song.measures, durationSec)) ?? undefined,
    suits: suits({ bands: p?.bands ?? null, bpm: song?.bpm ?? 0, lufs: a.lufs, truePeakDb: a.truePeakDb, lra: a.lra, cutoffHz: a.checks.cutoffHz }),
  };
}

/** The style that suits the open song, from what is known of it already; nothing when another one has taken its place. */
async function suitsOpen(get: Getter): Promise<Suit | undefined> {
  const source = get().source;
  if (!source) return undefined;
  const tempo = await engine.requestTempo();
  const prof = await engine.requestSourceProfile();
  if (get().source !== source) return undefined;
  return suits({
    bands: prof?.bands ?? null, bpm: tempo?.bpm ?? 0,
    lufs: source.lufs, truePeakDb: source.truePeakDb, lra: source.lra, cutoffHz: source.checks.cutoffHz,
  });
}

/**
 * A run listens to this one itself: the scan hasn't got to it, or its file
 * couldn't be read then. (Not to one that is open with a steadied tempo: what
 * goes out there isn't the file.)
 */
const unheard = (s: JMasterState, item: BatchItem): boolean =>
  !(isOpen(s, item) && s.driftRepair) && (!item.scanned || item.durationSec === undefined);

/**
 * What a run finds out about such a song, so that it comes out the same
 * however early the run was started: its fixes, and the style that suits it.
 * A song that can't be measured is mastered without.
 */
const heardInRun = (audio: FileAudio): Promise<Partial<BatchItem>> =>
  diagnoseItem(audio.l, audio.r, audio.durationSec, audio.clippedRuns)
    .then((d) => ({ ...d, scanned: true, durationSec: audio.durationSec }), () => ({}));

/**
 * Measures every queued song nobody has measured yet (the scan is still on
 * its way, or an earlier run turned it away), for a plan that needs them all
 * before anything renders. With `strict` a song that can't be read ends it,
 * by its number; without, that song is marked and the others go on.
 */
async function measureQueue(
  set: Setter, get: Getter, onSong: (nth: number, of: number, id: number) => void,
  { strict = false, stopped = () => false }: { strict?: boolean; stopped?: () => boolean } = {},
): Promise<void> {
  const missing = albumView(get()).rows
    .map((r, i) => ({ id: r.id, no: i + 1, known: r.lufs !== undefined && r.keptSec !== undefined }))
    .filter((r) => !r.known);
  for (let k = 0; k < missing.length && !stopped(); k++) {
    const { id, no } = missing[k];
    onSong(k + 1, missing.length, id);
    const patch = (p: Partial<BatchItem>) => set((st) => ({
      // One that failed in an earlier run keeps saying so until its turn comes.
      batchItems: st.batchItems.map((it) => (it.id === id
        ? { ...it, ...p, ...(it.status === 'pending' ? { phase: '', error: p.error } : {}) } : it)),
    }));
    try {
      const src = batchSources.get(id);
      if (!src) throw new Error('its file is no longer in the list');
      const { l, r, durationSec, clippedRuns } = await fileAudio(src);
      const item = get().batchItems.find((it) => it.id === id);
      // The scan got there first.
      if (!item || (item.lufs !== undefined && item.durationSec !== undefined)) continue;
      const found = await diagnoseItem(l, r, durationSec, clippedRuns).catch(() => null);
      patch(found
        ? { ...found, scanned: true, durationSec }
        // Without a diagnosis it still has a length and a loudness.
        : { lufs: await engine.measureLufs(l, r), durationSec });
    } catch (err) {
      if (strict) throw new Error(`track ${no}: ${fileErrorText(err)}`);
      patch({ scanned: true, error: 'Can’t read this file' });
    }
  }
}

/**
 * Background pre-scan: analyze queued batch tracks for loudness + fixes. A
 * song that a run got to first is measured too (the album goes by it), and
 * its row keeps saying what became of it.
 */
async function scanBatchItems(set: Setter, get: Getter): Promise<void> {
  if (batchScanRunning) return;
  batchScanRunning = true;
  const patch = (id: number, found: Partial<BatchItem>, said: Pick<BatchItem, 'phase' | 'error'>) =>
    set((st) => ({
      batchItems: st.batchItems.map((it) => (it.id === id ? { ...it, ...found, ...(it.status === 'pending' ? said : {}) } : it)),
    }));
  try {
    for (;;) {
      // A run diagnoses what it renders itself; the scan picks up again
      // when it ends (see startBatch).
      if (get().batchRunning || get().albumAssembling) break;
      const item = get().batchItems.find((it) => !it.scanned);
      if (!item) break;
      const src = batchSources.get(item.id);
      try {
        if (!src) throw new Error('its file is no longer in the list');
        patch(item.id, {}, { phase: 'Listening' });
        const { l, r, durationSec, clippedRuns } = await fileAudio(src);
        const d = await diagnoseItem(l, r, durationSec, clippedRuns);
        const still = get().batchItems.find((it) => it.id === item.id);
        // Rendered meanwhile by a run: its own diagnosis stands.
        if (!still || still.scanned) continue;
        patch(item.id, { ...d, scanned: true, durationSec }, { phase: '', error: undefined });
      } catch {
        patch(item.id, { scanned: true }, { phase: '', error: 'Can’t read this file' });
      }
    }
  } finally {
    batchScanRunning = false;
  }
}

/**
 * The loaded track's own profile, measured once for "Match a song". Null when
 * it can't be, or when another track has taken its place meanwhile.
 */
async function sourceProfile(set: Setter, get: Getter): Promise<SoundProfile | null> {
  const source = get().source;
  if (!source) return null;
  if (!get().srcProfile) {
    const p = await engine.requestSourceProfile().catch(() => null);
    if (!p || get().source !== source) return null;
    // Asked for twice at once: the first answer stands, as one object.
    if (!get().srcProfile) set({ srcProfile: { bands: Array.from(p.bands), lufs: p.lufs, sideRatioDb: p.sideRatioDb } });
  }
  return get().srcProfile;
}

/** What a curve was fitted to, inside a sentence. */
const originText = (from: MatchOrigin): string => (from.kind === 'house' ? houseInText(from.name) : from.name);

/** A fit goes into the chain: its curve, and the loudness and width that go with it, as one step. */
function applyFit(fit: MatchFit, lufs: number, from: MatchOrigin, set: Setter, get: Getter): void {
  landRide(set, get);
  record(get, 'match');
  nameCurve(fit.deltaGains, from);
  set((st) => ({
    matchEqGains: [...fit.deltaGains],
    targetLufs: Math.max(-24, Math.min(-6, +lufs.toFixed(1))),
    macros: heldTo({ ...st.macros, width: fit.suggestedWidth }, fixesIn(st)),
    presetId: null,
    platformId: null,
  }));
  pushParams(get);
  sayUnless(get, ['match'], `Matched to ${originText(from)}`);
}

/**
 * A reference stays loaded across tracks, so its curve is re-fitted to the
 * new one; an applied match takes the new curve (the width stays yours).
 */
async function refitMatch(source: SourceInfo, apply: boolean, set: Setter, get: Getter): Promise<void> {
  const ref = get().matchRef;
  if (!ref) return;
  const src = await sourceProfile(set, get);
  if (!src || get().source !== source || get().matchRef !== ref) return;
  const fit = matchDelta(ref.bands, ref.sideRatioDb, src);
  set({ matchRef: { ...ref, ...fit } });
  if (!apply || goesOutAsItWas(`matched to ${ref.name}`, get)) return;
  nameCurve(fit.deltaGains, { kind: 'track', name: ref.name });
  set({ matchEqGains: [...fit.deltaGains] });
  pushParams(get);
  get().pushToast(`This song is matched to ${ref.name} too`, 'info');
}

/** The song that has just loaded is going out already, without what was to be done to it: a console that changed under it would lie. */
function goesOutAsItWas(done: string, get: Getter): boolean {
  const busy = busyWith(get());
  if (busy) get().pushToast(`${busy}, so this song wasn’t ${done}.`, 'warn');
  return !!busy;
}

/**
 * Every new song: the track that has just loaded takes its own curve from
 * your own releases, as a step of its own. Its loudness and width stay where
 * the console has them, and a curve that got there first stands.
 */
async function fitNewTrack(source: SourceInfo, set: Setter, get: Getter): Promise<void> {
  const src = await sourceProfile(set, get);
  const s = get();
  if (s.source !== source || !s.houseEvery || s.matchEqGains.length > 0) return;
  const name = s.houseSound.name;
  const fit = src && houseFit(s.houseSound.songs, src);
  if (!fit) {
    if (s.houseSound.songs.length > 0) get().pushToast(`This song couldn’t be measured, so it wasn’t matched to ${houseInText(name)}.`, 'warn');
    return;
  }
  if (goesOutAsItWas(`matched to ${houseInText(name)}`, get)) return;
  record(get, 'house', { byItself: true });
  nameCurve(fit.deltaGains, { kind: 'house', name });
  set({ matchEqGains: [...fit.deltaGains] });
  pushParams(get);
  get().pushToast(`Matched to ${houseInText(name)}. Ctrl+Z takes it off.`, 'run');
}

/** Releases waiting to be measured. */
const houseQueue: { name: string; read: () => Promise<ArrayBuffer> }[] = [];
/** Bumped by a stop: what is being measured then is not taken in. */
let houseRun = 0;

/** Measures the waiting releases one after another; what is added meanwhile joins the run. */
async function readHouse(set: Setter, get: Getter): Promise<void> {
  if (get().houseReading) return;
  const run = ++houseRun;
  const unread: string[] = [], silent: string[] = [];
  let done = 0, added = 0, again = 0, over = 0;
  for (let job = houseQueue.shift(); job; job = houseQueue.shift()) {
    if (get().houseSound.songs.length >= HOUSE_MAX) {
      over = 1 + houseQueue.length;
      houseQueue.length = 0;
      break;
    }
    set({ houseReading: { done, total: done + 1 + houseQueue.length, name: job.name } });
    try {
      const { l, r } = await engine.decodeOnly(await job.read());
      const p = await engine.profileBuffers(l, r);
      if (run !== houseRun) return;
      const song = cleanSong({ name: job.name, bands: Array.from(p.bands), lufs: p.lufs, sideRatioDb: p.sideRatioDb });
      if (!song) silent.push(job.name);
      else if (get().houseSound.songs.some((x) => sameSong(x, song))) again++;
      else {
        set((s) => ({ houseSound: { ...s.houseSound, songs: [...s.houseSound.songs, song] } }));
        added++;
      }
    } catch {
      if (run !== houseRun) return;
      unread.push(job.name);
    }
    done++;
  }
  set({ houseReading: null });
  const name = houseInText(get().houseSound.name);
  const said = [
    ...(added > 0 ? [`${plural(added, 'song')} added to ${name}.`] : []),
    ...(again > 0 ? [added > 0 ? `${again} ${again === 1 ? 'was' : 'were'} there already.` : `${plural(again, 'song')} ${again === 1 ? 'is' : 'are'} in ${name} already.`] : []),
    ...(over > 0 ? [`${over} ${over === 1 ? 'was' : 'were'} left out: there is room for ${HOUSE_MAX} songs.`] : []),
  ];
  // All of them in, and in plain sight: nothing more to say.
  if (said.length > 0 && (again + over > 0 || get().place !== 'match')) get().pushToast(said.join(' '), over > 0 ? 'warn' : added > 0 ? 'run' : 'info');
  const list = (names: string[]) => `${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ''}`;
  const leftOut = (names: string[]) => (names.length > 1 ? 'They were left out.' : 'It was left out.');
  if (unread.length > 0) get().pushToast(`Can’t read ${list(unread)}. ${leftOut(unread)}`, 'fault');
  if (silent.length > 0) get().pushToast(`There is nothing to measure in ${list(silent)}. ${leftOut(silent)}`, 'warn');
}

/** Records the pre-change console state; continuous knob gestures collapse. */
let historySet: Setter | null = null;
/** Set while one action ("Master it for me") makes several changes under a single entry. */
let historyHeld = false;
/** Steps that only say how loud a song goes out, which a list shares. */
const LOUDNESS_STEPS = new Set(['platform', 'target', 'ceiling', 'clip']);
/** Steps on the sound, which A and B each have their own of. (A slider that is switched on with its line says so itself.) */
const SOUND_STEPS = new Set(['preset', 'amount', 'revert', 'macro', 'module', 'adveq', 'adveq-reset', 'stem']);
/** Steps on the song that go through its sound as well: fixes that are a slider's, a match with its loudness, "Master it for me" and what is switched in its report. */
const BOTH_STEPS = new Set(['sliderfix', 'match', 'masterit', 'masterit-out', 'change']);

/** What has been done to the song once this step is made. */
function workAfter(work: Work, slot: Slot, field: string): Work {
  const [kind] = field.split(':');
  if (LOUDNESS_STEPS.has(kind)) return work[slot] === 'yes' ? work : { ...work, [slot]: 'loudness' };
  const sound = SOUND_STEPS.has(kind);
  return { ...work, ...(sound || BOTH_STEPS.has(kind) ? { [slot]: 'yes' } : {}), ...(sound ? {} : { song: true }) };
}

/** `byItself`: not an edit of yours, but what every song gets on opening because you asked for it. */
function record(get: Getter, field: string, opts: { genre?: boolean; report?: boolean; byItself?: boolean } = {}): void {
  if (historyHeld) return;
  const now = Date.now();
  const top = undoStack[undoStack.length - 1];
  if (top && top.field === field && top.slot === get().activeSlot && now - top.at < GESTURE_MS) {
    top.at = now;
    // Still a new edit: what could be redone before it can't be after.
    if (redoStack.length > 0) {
      redoStack.length = 0;
      historySet?.({ redoDepth: 0 });
    }
    return;
  }
  const { work, activeSlot: slot } = get();
  undoStack.push({
    snap: captureConsole(get()), field, at: now, id: ++historySeq, slot, work,
    ...(opts.genre ? { genre: get().meta.genre } : {}),
    ...(opts.report ? { report: get().masterItReport } : {}),
  });
  // What went in by itself only comes out again by hand: to go back past it is work on the song.
  if (opts.byItself) for (const e of undoStack) e.work = { ...e.work, song: true };
  else historySet?.({ work: workAfter(work, slot, field) });
  if (undoStack.length > HISTORY_MAX) undoStack.shift();
  redoStack.length = 0;
  historySet?.({ undoDepth: undoStack.length, redoDepth: 0 });
}

/**
 * What the other stack keeps when `entry` is applied: the state it replaces.
 * Its time is zero, so the next edit never folds into a step that came off
 * the other stack (it used to, within 800 ms of a redo).
 */
function swapEntry(entry: HistoryEntry, get: Getter): HistoryEntry {
  return {
    snap: captureConsole(get()), field: entry.field, at: 0, id: entry.id, slot: entry.slot, work: get().work,
    ...(entry.genre !== undefined ? { genre: get().meta.genre } : {}),
    ...(entry.report !== undefined ? { report: get().masterItReport } : {}),
  };
}

/** Several changes as one step: a single entry in the history for all of them. */
function asOneStep(field: string, opts: { genre?: boolean; report?: boolean }, set: Setter, get: Getter, change: () => void): void {
  landRide(set, get);
  record(get, field, opts);
  historyHeld = true;
  try { change(); } finally { historyHeld = false; }
}

function applyEntry(entry: HistoryEntry, set: Setter, get: Getter): void {
  applyConsole(entry.snap, set, get);
  set((s) => ({ work: workAsOf(entry.work, entry.slot, s.work) }));
  if (entry.genre !== undefined) {
    const genre = entry.genre;
    set((s) => ({ meta: { ...s.meta, genre } }));
  }
  if (entry.report !== undefined) set({ masterItReport: entry.report });
}

function applyConsole(snap: ConsoleState, set: Setter, get: Getter): void {
  set({
    ...soundPatch(snap),
    lastPresetId: snap.lastPresetId,
    balanceDb: snap.balanceDb,
    bassMono: snap.bassMono,
    sourceFix: snap.sourceFix,
    matchEqGains: [...snap.matchEqGains],
    airRestore: snap.airRestore,
    airRestoreHz: snap.airRestoreHz,
    deshimmer: snap.deshimmer,
    // With nothing taken away there is nothing of it to hear.
    shimmerSolo: snap.deshimmer > 0 && get().shimmerSolo,
    trimStartSec: snap.trimStartSec,
    trimEndSec: snap.trimEndSec,
    fadeInSec: snap.fadeInSec,
    fadeOutSec: snap.fadeOutSec,
    fadeInCurve: snap.fadeInCurve,
    fadeOutCurve: snap.fadeOutCurve,
    rides: snap.rides,
    faders: snap.faders,
  });
  pushParams(get);
}

/** The length of the part a trim keeps (the whole track without one). */
function keptLength(s: { trimStartSec: number; trimEndSec: number }, durationSec: number): number {
  return (s.trimEndSec > 0 ? Math.min(s.trimEndSec, durationSec) : durationSec) - Math.min(s.trimStartSec, durationSec);
}

const settingsStorage = debouncedStorage<JMasterState>();

/** The desk's side of the store: stems and recordings (state/desk.ts). */
let desk: ReturnType<typeof createDesk>;

export const useStore = create<JMasterState>()(persist((set, get) => {
  historySet = set;
  desk = createDesk(set, get, {
    record: (field) => record(get, field),
    amend: (change) => {
      for (const e of [...undoStack, ...redoStack]) e.snap = { ...e.snap, faders: change(e.snap.faders) };
      set((s) => ({ faders: change(s.faders) }));
    },
    push: () => pushParams(get),
    busy: busyWith,
    hush: () => { landRide(set, get); stopStaleAudition(get); },
  });
  engine.onMeters((m) => {
    // Sent before the last play, pause, stop or seek reached the audio: its
    // levels are real, but where it says the transport is, is a move behind.
    // (The timing check rolls a song nobody hears.)
    if (m.stale || get().deskRolling?.kind === 'timing') { set({ meters: m }); return; }
    if (ridePass.running) {
      const st = get();
      // The song came to its end, or a loop came round: that was the pass.
      // (Paused by something else, it lands where the song was heard to.)
      const [, end] = keptRange({ trimStartSec: st.trimStartSec, trimEndSec: st.trimEndSec, songLengthSec: st.source?.durationSec ?? 0 });
      // A volume set before the song starts waits for it.
      if (!m.playing) { if (st.playing) landRide(set, get, m.playhead / engine.sampleRate >= end - 0.05 ? end : undefined); }
      else if (m.playhead < ridePassHead) landRide(set, get, st.loopEndSec ?? undefined);
      else { const at = engine.heardSec(); if (at !== null) ridePass.hear(at); }
    }
    ridePassHead = m.playhead;
    set({
      meters: m,
      playing: m.playing,
      // (A recording is counted in from before the song begins.)
      playheadSec: Math.max(0, m.playhead / engine.sampleRate),
    });
  });

  /** What ends when its tab is left: nothing records, listens or plays on out of sight. */
  const leave = (place: Place): void => {
    if (place === 'time') { landRide(set, get); set({ rideArmed: false }); }
    else if (place === 'parts') get().leaveDesk();
    else if (place === 'problems') get().setShimmerSolo(false);
    else if (place === 'export') get().clearExport();
  };

  return {
    ...desk.slice,

    place: 'start' as const,
    lastTab: FIRST_TABS,
    metersOpen: false,

    loaded: false,
    loading: false,
    loadingName: null,
    loadPhase: null,
    fileDrag: null,
    loadError: null,
    source: null,
    trackPath: null,
    loopStartSec: null,
    loopEndSec: null,
    recentFiles: [],
    keysOpen: false,
    aboutOpen: false,
    paletteOpen: false,
    coverArt: null,
    fromFile: {},
    userPresets: [],
    favourites: [],
    lastPresetId: 'flat',
    presetAmount: 1,
    exportExtras: [],
    exportExtrasSaved: [],

    macros: { ...NEUTRAL_MACROS },
    sliderFixes: {},
    presetId: 'flat',
    platformId: null,
    targetLufs: -14,
    ceilingDb: -1,
    clipMode: 'off' as const,
    ...NO_CORRECTIONS,
    matchEqGains: [],
    bypass: false,
    limiterDelta: false,
    shimmerSolo: false,
    shimmerState: 'none' as const,
    shimmerPct: 0,
    monitor: 'stereo' as const,
    normPreview: null,
    meterView: 'spectrum' as const,
    spectrumSlope: true,
    advEq: defaultAdvEq(),
    stems: { bass: 0, drums: 0, vocal: 0, air: 0 },
    matchMode: 'track' as const,
    matchRef: null,
    matchLoading: false,
    srcProfile: null,
    houseSound: { name: HOUSE_NAME, songs: [] },
    houseEvery: false,
    houseReading: null,
    masterItReport: null,
    work: { song: false, A: 'no', B: 'no' },
    masterItBusy: false,
    audition: { active: false, mode: 'codec' as const, busy: false },
    metronome: false,
    gridEnabled: true,
    loudnessLane: true,
    tempoLane: true,
    rideArmed: false,
    rideLane: 'level' as const,
    rideHold: null,
    followPlayhead: true,
    tempo: null,
    waveFocus: null,
    driftRepair: null,
    repairing: null,
    repairOpen: false,
    activeSlot: 'A' as const,
    snapshots: { A: null, B: null },
    diagIssues: [],
    diagChecks: [],
    autoFix: false,
    undoDepth: 0,
    redoDepth: 0,

    playing: false,
    playheadSec: 0,
    meters: null,
    masterEstimate: null,

    theme: 'plate',
    waveView: 'wave',
    exporting: null,
    exportStats: null,
    exportSavedTo: null,
    exportFormat: 'wav',
    exportBitDepth: 24,
    exportRate: 48000,
    videoShape: 'wide',
    videoLook: 'cover',
    exportDither: 'tpdf',
    exportMp3Kbps: 320,
    exportOpusKbps: 192 as const,
    exportHistory: [],
    lastExport: null,
    processedView: true,
    masterView: true,
    outSplit: true,
    previewPending: false,
    previewFailed: false,
    landedShort: null,
    meta: {
      artist: '',
      album: '',
      year: String(new Date().getFullYear()),
      genre: '',
      catalog: '',
      comment: 'Mastered with J-Master · JMW Software',
    },
    yearTyped: false,
    toasts: [],

    batchOpen: false,
    batchItems: [],
    batchRunning: false,
    batchDir: null,
    batchSuits: false,

    takesOpen: false,

    albumOpen: false,
    albumUpc: '',
    albumLevels: 'target',
    albumJoin: 'gap',
    albumGapSec: 2,
    albumFadeSec: 4,
    albumAssembling: null,
    albumResult: null,
    albumOrder: null,
    albumOrderWas: null,

    async loadFile(data, name, path = null) {
      // A render, a batch or a CD image is reading the console and the
      // queue as they stand: nothing new loads under it.
      const busy = busyWith(get());
      if (busy) {
        void Promise.resolve(data).catch(() => undefined);
        get().pushToast(`${busy}. Open the file when it is done.`, 'warn');
        return;
      }
      // Latest REQUEST wins, so the token is taken now, before the bytes
      // arrive: a big file dropped first must not overtake a small file
      // dropped after it just because it took longer to read.
      const token = ++loadToken, ofProject = ownSettings;
      // (The song a project brings belongs to the same request.)
      if (!ofProject) opens++;
      set({ loading: true, loadError: null, loadingName: name, loadPhase: 'Opening the file' });
      let bytes: ArrayBuffer;
      try {
        bytes = await data;
      } catch (err) {
        if (token !== loadToken) return;
        set(NOTHING_OPENING);
        if (path && /ENOENT|no such file/i.test(String((err as Error)?.message ?? err))) get().pruneRecentFile(path);
        get().pushToast(`Can’t open ${name}: ${fileErrorText(err)}.`, 'fault');
        return;
      }
      if (token !== loadToken) return;
      if (name.toLowerCase().endsWith('.jmaster')) {
        await openProject(new TextDecoder().decode(bytes), token, set, get);
        return;
      }
      // (Before the decoder, which takes the bytes away.)
      const tags = readTags(bytes);
      try {
        // The engine asks, right before it installs the track, whether this
        // is still the load the console is waiting for.
        const source = await engine.loadFile(bytes, name, (phase) => {
          if (token === loadToken) set({ loadPhase: phase });
        }, () => token === loadToken);
        if (token !== loadToken || !source) return;
        const { issues, checks } = deriveDiagnosis(source.diagnostics, source.balanceOffsetDb, source.checks, source.durationSec);
        repairToken++;
        dropRide(set);
        // A new song is met on the overview.
        leave(get().place);
        // The corrections were the last track's own: this one starts clean.
        // (A reference still loaded keeps its place: its curve is re-fitted.)
        const hadMatch = get().matchEqGains.length > 0 && !!get().matchRef && matchOrigin(get().matchEqGains)?.kind !== 'house';
        // The track a project was waiting for: its corrections return, and
        // its drift repair too once it is that same file. Any other track
        // is not the project's, and takes nothing from it.
        const project = !ofProject && pendingProject?.track.name === name ? pendingProject : null;
        pendingProject = null;
        // (That project's sound is on the console already.)
        const sound = project ? {} : soundForNext(get());
        // A project has its own details; any other song brings what its file says, where nothing was typed.
        const saved = !!project || ofProject;
        const { meta, fromFile } = saved
          ? { meta: get().meta, fromFile: { ...get().fromFile, title: tags.title } } : metaWith(get().meta, get().fromFile, tags);
        // The year of a project that was open is not the next song's.
        if (!saved && !get().yearTyped) meta.year = yearOf(meta.year, false).year;
        set({
          ...sound,
          place: 'start',
          loaded: true, ...NOTHING_OPENING, source, trackPath: path,
          meta, fromFile, albumResult: null, ...(saved ? {} : { coverArt: typedCover(get().coverArt) }),
          playing: false, playheadSec: 0,
          loopStartSec: null, loopEndSec: null, monitor: 'stereo', bypass: false, limiterDelta: false, shimmerSolo: false,
          tempo: null, metronome: false,
          ...NO_CORRECTIONS, matchEqGains: [], srcProfile: null, rideArmed: false, ...desk.clear(),
          diagIssues: issues, diagChecks: checks,
          driftRepair: null, repairing: null, repairOpen: false,
          masterItReport: null, lastExport: null, landedShort: null, work: untouched({ ...get(), ...sound }),
        });
        // Undo belongs to a track: stepping back past a load would bring
        // the previous track's corrections onto this one.
        undoStack.length = 0;
        redoStack.length = 0;
        set({ undoDepth: 0, redoDepth: 0 });
        if (project) {
          const c = fitToTrack({ ...captureConsole(get()), ...project.corrections }, source.durationSec);
          set({
            ...project.corrections, trimStartSec: c.trimStartSec, trimEndSec: c.trimEndSec, fadeInSec: c.fadeInSec, fadeOutSec: c.fadeOutSec, rides: c.rides,
            work: project.work,
          });
          if (project.tempoScale !== 1) engine.setTempoScale(project.tempoScale);
        }
        // Your own releases take every new track while their switch is on, but
        // never one a project brought: that comes as it was saved.
        const forHouse = get().houseEvery && get().houseSound.songs.length > 0 && !project && !ofProject;
        if (get().matchRef) void refitMatch(source, hadMatch && !project && !forHouse, set, get);
        if (forHouse) void fitNewTrack(source, set, get);
        if (!saved && !get().coverArt) {
          void coverOf(tags).then((cover) => { if (cover && get().source === source && !get().coverArt) set({ coverArt: cover }); });
        }
        document.title = `${name} · J-Master`;
        if (path) {
          set((st) => ({
            recentFiles: [{ name, path }, ...st.recentFiles.filter((r) => r.path !== path)].slice(0, 6),
          }));
        }
        pushParams(get);
        if (project?.desk) void desk.restore(project.desk);
        // A set of an hour is not rendered whole just for having been opened:
        // its master waits to be asked for.
        const showMaster = get().masterView && source.durationSec <= AUTO_SOLVE_MAX_SEC;
        set({ processedView: showMaster });
        if (showMaster) engine.scheduleProcessedPreview(chainParamsFrom(get()), 100);
        else engine.releasePreview();
        if (source.repairedSamples > 0) {
          get().pushToast(`The file had ${plural(source.repairedSamples, 'broken sample')} in it. ${source.repairedSamples === 1 ? 'It was' : 'They were'} silenced.`, 'warn');
        }
        // A project's saved settings are not to be second-guessed.
        if (get().autoFix && !project && !ofProject) {
          const done = putFixesIn(get().diagIssues.filter((i) => i.recommended), set, get, true);
          if (done.length > 0) get().pushToast(`${plural(done.length, 'problem')} fixed on opening. Clean up shows ${done.length === 1 ? 'it' : 'them'}.`, 'run');
        }
        // Tempo detection runs in the background; the grid appears when ready.
        void engine.requestTempo().then((t) => {
          if (get().source === source) applyTempo(t, set, get);
        });
        if (project?.repair) rerunRepair(project.repair, project.corrections, set, get);
      } catch (err) {
        if (token !== loadToken) return;
        set({ ...NOTHING_OPENING, loadError: String(err) });
        get().pushToast(`Can’t read ${name}. The file is damaged, or of a kind J-Master doesn’t know.`, 'fault');
      }
    },

    go(place) {
      const s = get();
      // A render reads the settings as they stand: nothing else is in reach until it lands.
      if (place === s.place || s.exporting) return;
      // Every place but the overview is about a song.
      if (place !== 'start' && !s.loaded) return;
      // Mid-load the engine already holds the new song's samples while the
      // screen still shows the old one's loudness: nothing to export yet.
      if ((place === 'export' || place === 'video') && s.loading) return;
      leave(s.place);
      const step = stepOf(place);
      set((st) => ({ place, ...(step ? { lastTab: { ...st.lastTab, [step.id]: place } } : {}) }));
      if (place === 'match') {
        const house = s.houseSound.songs.length > 0 || !!s.houseReading;
        // Where the curve in the chain came from; failing that, the side with
        // something in it; with both or neither, where it was left.
        get().setMatchMode(matchOrigin(s.matchEqGains)?.kind
          ?? (house === !!s.matchRef ? s.matchMode : house ? 'house' : 'track'));
      }
    },

    goStep(id) {
      const step = STEPS.find((x) => x.id === id);
      if (step) get().go(stepOf(get().place)?.id === id ? get().place : get().lastTab[id]);
    },

    setMetersOpen(open) {
      set({ metersOpen: open });
    },

    setMacro(key, value) {
      const [lo, hi] = MACRO_RANGE[key];
      const v = Math.max(lo, Math.min(hi, value));
      if (Math.abs(get().macros[key] - v) < 1e-9) return;
      record(get, `macro:${key}`);
      set((s) => ({ macros: { ...s.macros, [key]: v }, presetId: null }));
      pushParams(get);
    },

    setRideArmed(on) {
      if (!get().loaded) return;
      // What is recorded is recorded in view.
      if (on) get().go('time'); else landRide(set, get);
      set({ rideArmed: on && get().place === 'time' });
    },

    setRideLane(key) {
      set({ rideLane: key });
    },

    turnKnob(key, value, from) {
      const s = get();
      const v = rideClamp(key, value);
      const base = key === 'level' ? 0 : s.macros[key];
      // (Volume has no knob of its own to be set with, so while recording is on
      // it can be put where the ride is to start before the song does.)
      if (s.rideArmed && s.loaded && (s.playing || key === 'level')) {
        const at = engine.heardSec() ?? (s.playing ? null : s.playheadSec);
        if (at === null) return;
        ridePass.move(key, at, v - base);
        set({ rideHold: ridePass.holds(), rideLane: key });
        pushParams(get);
        return;
      }
      // One level for the whole song is what the target is for.
      if (key === 'level') return;
      const lane = s.rides[key];
      if (!lane) { get().setMacro(key, v); return; }
      // It rides already: the whole line comes along with the hand. What the
      // knob itself has no room for, the line takes.
      const by = v - (from ?? riddenValue(s, key, s.playheadSec));
      if (Math.abs(by) < 1e-6) return;
      const next = Math.max(MACRO_RANGE[key][0], Math.min(MACRO_RANGE[key][1], base + by));
      const rest = base + by - next;
      record(get, `macro:${key}`);
      set((st) => ({
        ...(next === base ? {} : { macros: { ...st.macros, [key]: next }, presetId: null }),
        ...(Math.abs(rest) > 1e-9 ? { rides: withLane(st.rides, key, shiftLane(key, lane, rest)) } : {}),
      }));
      pushParams(get);
    },

    setModule(key, value, lane) {
      landRide(set, get);
      const s = get();
      const [lo, hi] = MACRO_RANGE[key];
      const v = Math.max(lo, Math.min(hi, value));
      if (v === s.macros[key] && sameLane(lane, s.rides[key])) return;
      record(get, `module:${key}`);
      set((st) => ({
        ...(v === st.macros[key] ? {} : { macros: { ...st.macros, [key]: v }, presetId: null }),
        ...(sameLane(lane, st.rides[key]) ? {} : { rides: withLane(st.rides, key, lane), work: { ...st.work, song: true } }),
      }));
      pushParams(get);
    },

    drawRide(key, lane, gesture) {
      if (sameLane(get().rides[key], lane)) return;
      if (gesture !== rideGesture || !undoStack.some((e) => e.field === `ride-draw:${gesture}`)) {
        landRide(set, get);
        record(get, `ride-draw:${gesture}`);
        rideGesture = gesture;
      } else if (redoStack.length > 0) {
        redoStack.length = 0;
        set({ redoDepth: 0 });
      }
      set((st) => ({ rides: withLane(st.rides, key, lane) }));
      pushParams(get);
    },

    clearRide(key) {
      landRide(set, get);
      const s = get();
      const gone = key ? (s.rides[key] ? [key] : []) : riddenKeys(s.rides);
      if (gone.length === 0) return;
      record(get, `ride-clear:${++ridePassSeq}`);
      const rides = { ...s.rides };
      for (const k of gone) delete rides[k];
      set({ rides });
      pushParams(get);
      sayUnless(get, ['time'], `${listed(gone.map((k) => RIDE_NAME[k]))} no longer ${gone.length > 1 ? 'change' : 'changes'} over time. Ctrl+Z brings it back.`, 'info');
    },

    toggleRideTip(tip) {
      landRide(set, get);
      const s = get();
      if (!s.source) return;
      const on = !tipLaid(tip, s.rides);
      record(get, `ride-tip:${++ridePassSeq}`);
      set({
        rides: withLane(s.rides, tip.key, layTip(tip, s.rides[tip.key], s.source.durationSec, on)),
        rideLane: tip.key,
      });
      pushParams(get);
      sayUnless(get, ['time'], on ? `${tip.does} from ${tipWhere(tip)}` : `${RIDE_NAME[tip.key]} is as it was from ${tipWhere(tip)}`, on ? 'run' : 'info');
    },

    setMatchMode(mode) {
      set({ matchMode: mode });
      if (mode === 'house') void sourceProfile(set, get);
    },

    async loadReference(dropped) {
      const s = get();
      if (!s.loaded || s.matchLoading || s.loading) return;
      // A dropped reference skips the picker; otherwise pick one (native
      // dialog or browser input).
      const bridge = (window as any).jmaster;
      let bytes: ArrayBuffer | null = null;
      let name = '';
      try {
        if (dropped) {
          bytes = await dropped.arrayBuffer();
          name = dropped.name;
        } else if (bridge?.openFile) {
          const res = await bridge.openFile();
          if (!res || res.name.toLowerCase().endsWith('.jmaster')) return;
          bytes = res.data;
          name = res.name;
        } else {
          const picked = await new Promise<File | null>((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.wav,.flac,.mp3,.ogg,.opus,.m4a,audio/*';
            input.onchange = () => resolve(input.files?.[0] ?? null);
            input.click();
          });
          if (!picked) return;
          bytes = await picked.arrayBuffer();
          name = picked.name;
        }
      } catch (err) {
        get().pushToast(`Can’t open the reference song: ${fileErrorText(err)}.`, 'fault');
        return;
      }
      if (!bytes) return;
      // The track the reference is being fitted to: if another has loaded
      // by the time it is analysed, the fit is for nothing here.
      const forSource = get().source;
      set({ matchLoading: true });
      try {
        const src = await engine.requestSourceProfile();
        const { l, r } = await engine.decodeOnly(bytes);
        const ref = await engine.profileBuffers(l, r);
        if (!src) throw new Error('no source profile');
        const bands = Array.from(ref.bands);
        if (get().source !== forSource) {
          // Keep the reference; its curve is fitted to whatever is loaded now.
          set({ matchRef: { name, lufs: ref.lufs, sideRatioDb: ref.sideRatioDb, bands, deltaGains: MATCH_EQ_CENTERS.map(() => 0), suggestedWidth: 1 }, matchLoading: false });
          const now = get().source;
          if (now) void refitMatch(now, false, set, get);
          return;
        }
        set({
          matchRef: { name, lufs: ref.lufs, sideRatioDb: ref.sideRatioDb, bands, ...matchDelta(bands, ref.sideRatioDb, src) },
          srcProfile: get().srcProfile ?? { bands: Array.from(src.bands), lufs: src.lufs, sideRatioDb: src.sideRatioDb },
          matchLoading: false,
        });
      } catch {
        set({ matchLoading: false });
        get().pushToast('The reference song couldn’t be measured. Try another file.', 'fault');
      }
    },

    async addHouseSongs(dropped) {
      const bridge = (window as any).jmaster;
      if (dropped) {
        houseQueue.push(...dropped.map((f) => ({ name: f.name, read: () => f.arrayBuffer() })));
      } else if (bridge?.pickFiles) {
        let picked: { name: string; path: string }[] | null;
        try {
          picked = await bridge.pickFiles('releases');
        } catch (err) {
          get().pushToast(`Can’t open your releases: ${fileErrorText(err)}.`, 'fault');
          return;
        }
        houseQueue.push(...(picked ?? []).map((p) => ({ name: p.name, read: (): Promise<ArrayBuffer> => bridge.readFileByPath(p.path) })));
      } else {
        // Browser preview: an input that takes several.
        const files = await new Promise<File[]>((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.multiple = true;
          input.accept = '.wav,.flac,.mp3,.ogg,.opus,.m4a,audio/*';
          input.onchange = () => resolve(Array.from(input.files ?? []));
          input.click();
        });
        houseQueue.push(...files.map((f) => ({ name: f.name, read: () => f.arrayBuffer() })));
      }
      if (houseQueue.length === 0) return;
      get().setMatchMode('house');
      // Added while others are being measured: they join that run.
      set((s) => (s.houseReading ? { houseReading: { ...s.houseReading, total: s.houseReading.done + 1 + houseQueue.length } } : {}));
      await readHouse(set, get);
    },

    stopHouseReading() {
      if (!get().houseReading) return;
      houseRun++;
      houseQueue.length = 0;
      set({ houseReading: null });
    },

    removeHouseSong(song) {
      set((s) => ({ houseSound: { ...s.houseSound, songs: s.houseSound.songs.filter((x) => x !== song) } }));
    },

    nameHouse(name) {
      const was = get().houseSound.name, next = cleanHouseName(name);
      if (next === was) return;
      // A curve already fitted to it goes by the new name too.
      for (const from of curveFrom.values()) if (from.kind === 'house' && from.name === was) from.name = next;
      set((s) => ({ houseSound: { ...s.houseSound, name: next } }));
    },

    setHouseEvery(on) {
      set({ houseEvery: on });
    },

    async applyHouse() {
      const source = get().source;
      if (!source || get().houseSound.songs.length === 0) return;
      const src = await sourceProfile(set, get);
      const s = get();
      if (s.source !== source) return;
      const avg = houseAverage(s.houseSound.songs);
      const fit = src && houseFit(s.houseSound.songs, src);
      if (!avg || !fit) {
        get().pushToast('This song couldn’t be measured, so it can’t be matched.', 'fault');
        return;
      }
      applyFit(fit, avg.lufs, { kind: 'house', name: s.houseSound.name }, set, get);
    },

    applyMatch() {
      const ref = get().matchRef;
      if (!ref) return;
      applyFit(ref, ref.lufs, { kind: 'track', name: ref.name }, set, get);
    },

    // The curve comes off; the reference stays loaded, so an undo brings
    // the curve back WITH the reference it was fitted to.
    clearMatch() {
      if (get().matchEqGains.length === 0) return;
      record(get, 'match-off');
      set({ matchEqGains: [] });
      pushParams(get);
    },

    setAdvBand(index, patch) {
      const cur = get().advEq[index];
      if (!cur) return;
      if ((Object.keys(patch) as (keyof AdvEqBand)[]).every((k) => cur[k] === patch[k])) return;
      record(get, `adveq:${index}`);
      set((s) => ({
        advEq: s.advEq.map((b, i) => (i === index ? { ...b, ...patch } : b)),
      }));
      pushParams(get);
    },

    resetAdvEq() {
      record(get, 'adveq-reset');
      set({ advEq: defaultAdvEq() });
      pushParams(get);
    },

    setStem(lane, db) {
      const v = Math.max(-3, Math.min(3, db));
      if (get().stems[lane] === v) return;
      record(get, `stem:${lane}`);
      set((s) => ({ stems: { ...s.stems, [lane]: v } }));
      pushParams(get);
    },

    async startAudition() {
      const s = get();
      if (!s.loaded || s.audition.busy || heldBack(get)) return;
      if (s.exportFormat !== 'mp3' && s.exportFormat !== 'opus') return;
      const token = ++auditionToken;
      set({ audition: { active: false, mode: 'codec', busy: true } });
      try {
        const excerpt = await engine.excerptFor(chainParamsFrom(s));
        if (token !== auditionToken) return;
        if (!excerpt) throw new Error('no song to hear');
        const params = {
          ...excerpt.params, fadeInSec: 0, fadeOutSec: 0, trimStartSec: 0, trimEndSec: 0,
          rides: shiftRides(s.rides, excerpt.startSec),
        };
        const dur = excerpt.l.length / engine.sampleRate;
        // The same mastered excerpt, once lossless and once through the codec.
        const wav = await engine.renderBuffers(
          excerpt.l, excerpt.r, params, excerpt.lufs, dur,
          { format: 'wav', bitDepth: 24, mp3Kbps: 320 });
        const codec = await engine.renderBuffers(
          excerpt.l, excerpt.r, params, excerpt.lufs, dur,
          { ...encodeOptionsFrom(s), sampleRate: 48000 });
        const masterBuf = await engine.decodeToBuffer(wav.data);
        const codecBuf = await engine.decodeToBuffer(codec.data);
        // Closed, stopped or re-set while rendering: that audition is stale.
        if (token !== auditionToken) return;
        await engine.auditionStart(masterBuf, codecBuf);
        if (token !== auditionToken) { engine.auditionStop(); return; }
        set({ audition: { active: true, mode: 'codec', busy: false } });
      } catch {
        if (token !== auditionToken) return;
        set({ audition: { active: false, mode: 'codec', busy: false } });
        get().pushToast(`The ${FORMAT_NAME[s.exportFormat]} couldn’t be played. Try again.`, 'fault');
      }
    },

    setAuditionMode(mode) {
      engine.auditionSetMode(mode);
      set((s) => ({ audition: { ...s.audition, mode } }));
    },

    stopAudition() {
      auditionToken++;
      engine.auditionStop();
      set({ audition: { active: false, mode: 'codec', busy: false } });
    },

    openAlbum(open) {
      set({ albumOpen: open, albumResult: open ? null : get().albumResult, albumOrder: null });
    },

    // What the sheet's fields say goes into the image and its CUE: once one
    // of them changes, the last result is not that album any more. A run
    // reads them as it goes, so nothing moves while one is on.
    setAlbumUpc(upc) {
      set({ albumUpc: upc.replace(/\D/g, '').slice(0, 13), albumResult: null });
    },

    setAlbumGap(sec) {
      set({ albumGapSec: cleanGap(sec), albumResult: null });
    },

    setAlbumLevels(mode) {
      if (queueLocked(get())) return;
      set({ albumLevels: mode, albumResult: null });
    },

    setAlbumJoin(kind) {
      if (queueLocked(get())) return;
      set({ albumJoin: kind, albumResult: null });
    },

    setAlbumFade(sec) {
      if (queueLocked(get())) return;
      set({ albumFadeSec: cleanFade(sec), albumResult: null });
    },

    setItemIsrc(id, isrc) {
      const clean = isrc.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      set((s) => ({
        batchItems: s.batchItems.map((it) => (it.id === id ? { ...it, isrc: clean } : it)),
        albumResult: null,
      }));
    },

    setItemTrim(id, db) {
      if (queueLocked(get())) return;
      set((s) => ({
        batchItems: s.batchItems.map((it) => (it.id === id ? { ...it, trimDb: cleanTrim(db) || undefined } : it)),
        albumResult: null,
      }));
    },

    setItemJoin(id, join) {
      if (queueLocked(get())) return;
      set((s) => ({
        batchItems: s.batchItems.map((it) => (it.id === id ? { ...it, join: cleanJoin(join) } : it)),
        albumResult: null,
      }));
    },

    clearItemJoins() {
      if (queueLocked(get())) return;
      set((s) => ({ batchItems: s.batchItems.map((it) => (it.join ? { ...it, join: undefined } : it)), albumResult: null }));
    },

    suggestAlbumOrder() {
      const s = get();
      if (queueLocked(s) || s.batchItems.length < 2) return;
      const { rows, waiting } = albumView(s);
      // An order made without some of the songs would only have to be made again.
      if (waiting > 0) {
        get().pushToast(`Still measuring ${plural(waiting, 'song')}. Ask again in a moment.`, 'info');
        return;
      }
      const picks = suggestOrder(rows.map((r, i) => ({ lufs: r.lufs, feel: s.batchItems[i].feel })));
      set({ albumOrder: picks.map((p) => ({ id: rows[p.from].id, was: p.from, reason: p.reason, energy: p.energy })) });
    },

    applyAlbumOrder() {
      const s = get();
      if (!s.albumOrder || queueLocked(s)) return;
      const next = inOrder(s.batchItems, s.albumOrder.map((o) => o.id));
      set(next
        ? { batchItems: next, albumOrder: null, albumOrderWas: s.batchItems.map((it) => it.id), albumResult: null }
        : { albumOrder: null });
    },

    dismissAlbumOrder() {
      set({ albumOrder: null });
    },

    undoAlbumOrder() {
      const s = get();
      if (!s.albumOrderWas || queueLocked(s)) return;
      const back = inOrder(s.batchItems, s.albumOrderWas);
      set({ ...(back ? { batchItems: back } : {}), albumOrder: null, albumOrderWas: null, albumResult: null });
    },

    moveBatchItem(id, delta) {
      if (queueLocked(get())) return;
      set((s) => {
        const idx = s.batchItems.findIndex((it) => it.id === id);
        const to = Math.max(0, Math.min(s.batchItems.length - 1, idx + delta));
        if (idx < 0 || to === idx) return {};
        const items = [...s.batchItems];
        const [moved] = items.splice(idx, 1);
        items.splice(to, 0, moved);
        // An order on offer was made for the one that has just changed.
        return { batchItems: items, albumOrder: null, albumResult: null };
      });
    },

    removeBatchItem(id) {
      const s = get();
      if (s.batchRunning || s.albumAssembling) return;
      batchSources.delete(id);
      set({ batchItems: s.batchItems.filter((it) => it.id !== id), ...NEW_QUEUE });
    },

    async assembleAlbum() {
      landRide(set, get);
      const s = get();
      const bridge = (window as any).jmaster;
      if (!bridge?.appendFile || !bridge?.patchFile || !bridge?.writeFileNew) {
        get().pushToast('Only the desktop app can make a CD image.', 'fault');
        return;
      }
      if (s.batchItems.length === 0 || s.albumAssembling || s.batchRunning || heldBack(get)) return;
      const dir = s.batchDir;
      if (!dir) {
        // Begun again with the folder: a song may have got its curve while it was being picked.
        await get().chooseBatchDir();
        if (get().batchDir) await get().assembleAlbum();
        return;
      }
      sayLost(get, true);
      // The console and the queue's order as they stand now. Each track is
      // read fresh when its turn comes (a scan may have landed meanwhile).
      const now = (): JMasterState => ({ ...s, batchItems: get().batchItems });
      const order = s.batchItems.map((it) => it.id);
      const albumTitle = s.meta.album || 'Album';
      const performer = s.meta.artist || 'Unknown Artist';
      const params = chainParamsFrom(s);

      // A disc that can't be burned is caught before the long render.
      if (order.length > CD_MAX_TRACKS) {
        get().pushToast(`A CD holds ${CD_MAX_TRACKS} tracks at most. This album has ${order.length}.`, 'fault');
        return;
      }
      // Durations the scan has measured are checked now; any it hasn't (still
      // scanning, or unreadable) are checked as each track decodes, before
      // its render, so an image that breaks the limits is never committed.
      const wontBurn = (v: AlbumView): string | null => {
        const short = v.rows.filter((r) => r.keptSec !== undefined && r.keptSec < CD_MIN_TRACK_SEC).length;
        if (short > 0) return `a CD track lasts ${CD_MIN_TRACK_SEC} s at least, and ${plural(short, 'song')} ${short === 1 ? 'is' : 'are'} shorter`;
        return v.runtimeSec > CD_MAX_SEC ? `a CD holds 79:57 at most, and this album runs ${mmss(v.runtimeSec)}` : null;
      };
      let view = albumView(get());
      const refused = wontBurn(view);
      if (refused) {
        get().pushToast(`${asSentence(refused)}.`, 'fault');
        return;
      }
      const upc = s.albumUpc ? ean13(s.albumUpc) : null;
      const dropped: string[] = [];
      if (s.albumUpc && !upc) dropped.push('the barcode');

      const setPhase = (phase: string, pct: number) => set({ albumAssembling: { phase, pct } });
      const trackAt = (idx: number) => `Track ${idx + 1} of ${order.length}`;
      setPhase('Starting', 0);
      // The image is written beside its final name and only takes it once
      // complete, so a failed run leaves the last good image in place.
      let partial: string | null = null;
      try {
        // The record's levels hang on its loudest song, and a crossfade on
        // both of its songs: what nobody has measured yet is measured before
        // the first render, or the plan would change its mind halfway.
        if (s.albumLevels === 'record' || view.joins.some((j) => j.kind === 'fade')) {
          await measureQueue(set, get, (nth, of) => setPhase(`Measuring song ${nth} of ${of}`, 0), { strict: true });
          view = albumView(get());
          const late = wontBurn(view);
          if (late) throw new Error(late);
          if (s.albumLevels === 'record') runLandings = landingsOf(now(), params.targetLufs);
        }
        const joins = view.joins;

        // WAV header placeholder — sizes patched at the end.
        const header = new ArrayBuffer(44);
        {
          const v = new DataView(header);
          const ws = (o: number, str: string) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
          ws(0, 'RIFF'); v.setUint32(4, 0, true); ws(8, 'WAVE');
          ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
          v.setUint32(24, 44100, true); v.setUint32(28, 44100 * 4, true);
          v.setUint16(32, 4, true); v.setUint16(34, 16, true);
          ws(36, 'data'); v.setUint32(40, 0, true);
        }
        const fileBase = asciiFileName(albumTitle);
        partial = (await bridge.writeFileNew(dir, `${fileBase} - CD Image.wav.partial`, header)) as string;
        const imagePart = partial;

        let totalSamples = 0;
        const append = async (pcm: ArrayBuffer): Promise<void> => {
          await bridge.appendFile(imagePart, pcm);
          totalSamples += pcm.byteLength / 4;
        };
        const cueTracks: CueTrack[] = [];
        const landed: Record<number, { lufs: number; reached: boolean; pulledDb: number }> = {};
        const chain = new SongChain();

        // One song's master, as the disc wants it: `mixed` in 32-bit float for
        // one that overlaps a neighbour, 16-bit otherwise. (A step of its own,
        // so the source is let go of before the master is worked on.)
        const master = async (idx: number, mixed: boolean) => {
          const item = get().batchItems.find((it) => it.id === order[idx]);
          const src = batchSources.get(order[idx]);
          // The queue is locked while this runs: a track that has gone
          // missing is a fault, not something to leave off the disc quietly.
          if (!item || !src) throw new Error(`track ${idx + 1} is no longer in the list`);
          const base = idx / order.length;
          setPhase(`${trackAt(idx)}: mastering`, base);
          const audio = await itemAudio(get(), src);
          const { l, r, durationSec } = audio;
          // Not scanned yet (the image was asked for first): listened to here.
          const itNow = () => get().batchItems.find((it) => it.id === item.id) ?? item;
          let cur = itNow();
          if (unheard(now(), cur)) {
            const heard = await heardInRun(audio);
            set((st) => ({
              batchItems: st.batchItems.map((it) => (it.id === item.id
                ? { ...it, ...heard, ...(heard.scanned && it.status === 'pending' ? { phase: '', error: undefined } : {}) } : it)),
            }));
            cur = itNow();
          }
          const lufs = audio.lufs ?? cur.lufs ?? (await engine.measureLufs(l, r));
          const itemParams = trackParams(now(), params, cur);
          // Counted as it will be on the disc: a trimmed track is shorter than its file.
          const keptSec = keptLength(itemParams, durationSec);
          if (keptSec < CD_MIN_TRACK_SEC) {
            throw new Error(`track ${idx + 1} is only ${keptSec.toFixed(1)} s long, and a CD track lasts ${CD_MIN_TRACK_SEC} s at least`);
          }
          if (totalSamples / 44100 + keptSec > CD_MAX_SEC) {
            throw new Error(`a CD holds 79:57 at most, and track ${idx + 1} runs past that`);
          }
          // Mastered straight to CD rate (and depth): converted by the app's
          // own filter BEFORE the loudness solve, so the ceiling is held on
          // the very samples that go on the disc.
          const input = await itemInput(get(), src, { l, r, lufs }, itemParams);
          const { data, stats } = await engine.renderBuffers(
            input.l, input.r, input.params, input.lufs, durationSec,
            { format: 'wav', bitDepth: mixed ? 32 : 16, mp3Kbps: 320, sampleRate: 44100, dither: get().exportDither },
            (p) => setPhase(`${trackAt(idx)}: ${midSentence(p.phase)}`, base + (p.pct * 0.85) / order.length),
          );
          return { item: cur, data, stats, ceilingDb: itemParams.ceilingDb };
        };

        for (let idx = 0; idx < order.length; idx++) {
          const last = idx === order.length - 1;
          const fadesIn = idx > 0 && joins[idx - 1].kind === 'fade';
          const fadesOut = !last && joins[idx].kind === 'fade';
          const track = await master(idx, fadesIn || fadesOut);
          let startFrame = totalSamples / CD_FRAME_SAMPLES;
          let pulledDb = 0;
          const from = totalSamples;
          setPhase(`${trackAt(idx)}: ${fadesIn ? 'joining' : 'writing'}`, (idx + 0.9) / order.length);
          if (fadesIn || fadesOut) {
            // The mix is a moment's work on this side: let the sheet say so first.
            await new Promise((done) => setTimeout(done, 0));
            // Read out, then let go of: two copies of a long song are enough.
            const { L, R } = readFloatWav(track.data);
            track.data = new ArrayBuffer(0);
            // The ear hands over halfway through: that is where the track starts.
            if (fadesIn) startFrame = fadeIndexFrame(totalSamples, chain.held);
            const part = chain.add(L, R, fadesOut ? Math.round(joins[idx].sec * 44100) : 0, track.ceilingDb);
            pulledDb = part.pulledDb;
            for (const pcm of pcmPieces(part.L, part.R, get().exportDither)) await append(pcm);
            // Songs that run together need no frame between them; what follows them does.
            const over = totalSamples % CD_FRAME_SAMPLES;
            if (!fadesOut && over > 0) await append(new ArrayBuffer((CD_FRAME_SAMPLES - over) * 4));
          } else {
            // The WAV's samples: 16-bit stereo after a 44-byte header.
            const view = new DataView(track.data);
            const dataBytes = Math.min(view.getUint32(40, true), track.data.byteLength - 44);
            const nS = dataBytes / 4;
            const padded = Math.ceil(nS / CD_FRAME_SAMPLES) * CD_FRAME_SAMPLES;
            const pcm = new ArrayBuffer(padded * 4);
            new Uint8Array(pcm).set(new Uint8Array(track.data, 44, dataBytes));
            // Stream to disk in 4 MB slices to bound memory.
            for (let off = 0; off < pcm.byteLength; off += 4 << 20) {
              await append(pcm.slice(off, Math.min(pcm.byteLength, off + (4 << 20))));
            }
          }
          cueTracks.push({
            title: itemName(get(), track.item).replace(/\.[^.]+$/, ''),
            isrc: track.item.isrc,
            startFrame,
            lengthSec: (totalSamples - from) / 44100,
          });
          landed[track.item.id] = { lufs: track.stats.integratedLufs, reached: track.stats.targetReached !== false, pulledDb };
          const gapFrames = last || fadesOut ? 0 : Math.round(joins[idx].sec * 75);
          if (gapFrames > 0) await append(new ArrayBuffer(gapFrames * CD_FRAME_SAMPLES * 4));
        }
        // The plan leaves every crossfaded track its four seconds; a disc that
        // came out otherwise is not one to keep.
        cueTracks.forEach((t, i) => {
          if (joins[i]?.kind !== 'fade' && joins[i - 1]?.kind !== 'fade') return;
          const end = cueTracks[i + 1]?.startFrame ?? totalSamples / CD_FRAME_SAMPLES;
          if (end - t.startFrame < CD_MIN_TRACK_SEC * 75) throw new Error(`track ${i + 1} came out shorter than the ${CD_MIN_TRACK_SEC} s a CD track lasts at least`);
        });

        // Patch the RIFF/data sizes.
        setPhase('Finishing the image', 0.96);
        const dataSize = totalSamples * 4;
        const riff = new ArrayBuffer(4);
        new DataView(riff).setUint32(0, 36 + dataSize, true);
        await bridge.patchFile(imagePart, 4, riff);
        const dsz = new ArrayBuffer(4);
        new DataView(dsz).setUint32(0, dataSize, true);
        await bridge.patchFile(imagePart, 40, dsz);
        const imagePath: string = await bridge.commitFile(imagePart);
        partial = null;

        // CUE sheet with CD-TEXT, named after the image it points at (the
        // image takes a numbered name when the last one is open elsewhere).
        const imageFile = baseName(imagePath);
        const badIsrc = cueTracks.filter((t) => t.isrc && !ISRC_RE.test(t.isrc)).length;
        if (badIsrc > 0) dropped.push(plural(badIsrc, 'ISRC'));
        const cue = buildCue(imageFile, albumTitle, performer, upc, cueTracks);
        const sheetBase = imageFile.replace(/ - CD Image( \(\d+\))?\.wav$/i, (_m, n) => `${n ?? ''}`) || fileBase;
        // The image is on the disk now: a sheet that can't be written is not a failed run.
        let cuePath: string | null = null;
        let sheetError: unknown = null;
        try {
          cuePath = await bridge.writeFileNew(dir, `${sheetBase}.cue`, latin1(cue)) as string;
        } catch (err) {
          sheetError = err;
        }

        // Manifest: what the sheet carries, for the replication plant.
        const manifest = buildManifest({
          title: albumTitle, performer, imageFile, samples: totalSamples, upc, tracks: cueTracks, joins,
          levels: s.albumLevels === 'record'
            ? `the album’s own, the loudest song at ${lufsText(params.targetLufs)}, the others up to ${RECORD_RANGE_DB} dB under it`
            : undefined,
        });
        const enc = new TextEncoder();
        try {
          await bridge.writeFileNew(dir, `${sheetBase} - manifest.txt`, enc.encode(`\uFEFF${manifest}`).buffer);
        } catch (err) {
          sheetError ??= err;
        }

        set({
          albumAssembling: null,
          albumResult: { imagePath, cuePath, totalMin: totalSamples / 44100 / 60, landed },
        });
        if (sheetError) {
          get().pushToast(`The CD image is made, but its ${cuePath ? 'manifest' : 'list of tracks (the CUE sheet)'} couldn’t be written. ${asSentence(fileErrorText(sheetError))}.`, 'fault');
        }
        if (dropped.length > 0) {
          get().pushToast(`The CD image is made, but without ${listed(dropped)}, which ${dropped.length > 1 || badIsrc > 1 ? 'aren’t' : 'isn’t'} valid.`, 'warn');
        }
      } catch (err) {
        if (partial) await bridge.discardFile?.(partial).catch(() => undefined);
        set({ albumAssembling: null });
        get().pushToast(`The CD image failed. ${asSentence(fileErrorText(err))}.`, 'fault');
      } finally {
        runLandings = null;
      }
      // Anything queued while it ran still wants its scan.
      void scanBatchItems(set, get);
    },

    async masterIt() {
      const s = get();
      if (!s.loaded || s.loading || s.masterItBusy || !s.source) return;
      set({ masterItBusy: true });
      try {
        const suit = await suitsOpen(get);
        // Another song has loaded meanwhile: there is nothing here to apply it to.
        if (!suit) { set({ masterItBusy: false }); return; }
        const { presetId: pick, why, amount } = suit;
        const preset = PRESETS.find((p) => p.id === pick)!;
        // Every fix that is recommended; what would change the music itself
        // (a fade-out) stays the user's call.
        const fixes = get().diagIssues.filter((i) => i.recommended);
        const { meta, activeSlot, work } = get();
        const before = { console: captureConsole(get()), genre: meta.genre, slot: activeSlot, work };
        // One history entry for all of it, so that one undo takes it back.
        asOneStep('masterit', { genre: true, report: true }, set, get, () => {
          set({ presetAmount: amount });
          get().applyPreset(pick);
          get().applyDiagFixes();
        });
        set({
          masterItBusy: false,
          masterItReport: {
            presetId: pick, presetName: preset.name, why, amount,
            eased: amount < 1 ? `The song was dense already, so only ${Math.round(amount * 100)}% of the style went in.` : null,
            fixed: fixes.map((i) => i.id), targetLufs: get().targetLufs, before, genre: get().meta.genre, parked: {},
          },
        });
        // Asked for from another tab: the overview is where it says what it did.
        get().go('start');
      } catch {
        set({ masterItBusy: false });
        get().pushToast('The song couldn’t be measured. Try again, or open a step and do it yourself.', 'fault');
      }
    },

    undoMasterIt() {
      const before = get().masterItReport?.before;
      if (!before) return;
      if (before.slot !== get().activeSlot) get().switchSlot(before.slot);
      asOneStep('masterit-out', { genre: true, report: true }, set, get, () => {
        // Stems and recordings are laid over the song: they are not taken off it.
        applyConsole({ ...before.console, faders: captureConsole(get()).faders }, set, get);
        set((s) => ({ masterItReport: null, meta: { ...s.meta, genre: before.genre }, work: workAsOf(before.work, before.slot, s.work) }));
      });
    },

    setChange(id, on) {
      const s = get(), report = s.masterItReport, own = ownTarget(s);
      if (!report || !s.source) return;
      const park = (parked: MasterItReport['parked']) => set({ masterItReport: { ...report, parked: { ...report.parked, ...parked } } });
      const step = (change: () => void, opts = {}) => asOneStep(`change:${++fixSeq}`, opts, set, get, change);
      if (id === 'style') {
        if (styleIn(s) === on) return;
        const { presetId, lastPresetId, presetAmount, meta: { genre } } = s;
        step(() => {
          // The fixes that work through its sliders stay as they are.
          if (!on) {
            park({ style: { macros: ownSliders(s), presetId, lastPresetId, presetAmount, genre } });
            set({ macros: heldTo(NEUTRAL_MACROS, fixesIn(s)), presetId: 'flat', lastPresetId: 'flat', presetAmount: 1 });
            if (genre === report.genre) set({ meta: { ...s.meta, genre: report.before.genre } });
          } else {
            const { genre: tag, ...style } = report.parked.style ?? {
              macros: scaleMacros(findPreset(s, report.presetId)!.macros, report.amount), genre: report.genre,
              presetId: report.presetId, lastPresetId: report.presetId, presetAmount: report.amount,
            };
            set({ ...style, macros: heldTo(style.macros, fixesIn(s)) });
            if (genre === report.before.genre) set({ meta: { ...s.meta, genre: tag } });
          }
          pushParams(get);
        }, { genre: true });
      } else if (id === 'loudness') {
        if (own === null || loudnessIn(s) === on) return;
        step(() => {
          if (!on) {
            const { targetLufs, ceilingDb, platformId } = s;
            park({ loudness: { targetLufs, ceilingDb, platformId } });
            set({ targetLufs: own, platformId: null });
          } else set(report.parked.loudness ?? { targetLufs: report.targetLufs, platformId: null });
          pushParams(get);
        });
      } else {
        const issue = s.diagIssues.find((i) => i.id === id);
        if (!issue || fixApplied(issue, s, s.source.balanceOffsetDb) === on) return;
        step(() => { if (on) putFixesIn([issue], set, get); else takeFixOut(issue, set, get); });
      }
    },

    undo() {
      landRide(set, get);
      const entry = undoStack.at(-1);
      if (!entry || desk.holds(entry.snap.faders)) return;
      undoStack.pop();
      // A step made in the other A/B slot is undone there: applied here it
      // would put that slot's console under this slot's name.
      if (entry.slot !== get().activeSlot) get().switchSlot(entry.slot);
      redoStack.push(swapEntry(entry, get));
      applyEntry(entry, set, get);
      set({ undoDepth: undoStack.length, redoDepth: redoStack.length });
    },

    redo() {
      landRide(set, get);
      const entry = redoStack.at(-1);
      if (!entry || desk.holds(entry.snap.faders)) return;
      redoStack.pop();
      if (entry.slot !== get().activeSlot) get().switchSlot(entry.slot);
      undoStack.push(swapEntry(entry, get));
      applyEntry(entry, set, get);
      set({ undoDepth: undoStack.length, redoDepth: redoStack.length });
    },

    applyPreset(id) {
      const preset = findPreset(get(), id);
      if (!preset) return;
      landRide(set, get);
      record(get, 'preset', { genre: true });
      // Genre tag follows a genre preset (still editable in the export
      // dialog); a user preset restores the genre it was saved with.
      const genre = presetGenre(preset);
      set((s) => ({
        macros: heldTo(scaleMacros(preset.macros, s.presetAmount), fixesIn(s)),
        // Where the song will be played has been chosen: that says how loud
        // it is, and trying styles doesn't take it back.
        ...(s.platformId === null ? { targetLufs: preset.targetLufs, ceilingDb: preset.ceilingDb } : {}),
        presetId: id,
        lastPresetId: id,
        meta: genre ? { ...s.meta, genre } : s.meta,
      }));
      pushParams(get);
    },

    setPresetAmount(raw) {
      const amount = +Math.max(AMOUNT_RANGE[0], Math.min(AMOUNT_RANGE[1], raw)).toFixed(2);
      const s = get();
      if (amount === s.presetAmount) return;
      const base = findPreset(s, s.presetId ?? s.lastPresetId);
      landRide(set, get);
      record(get, 'amount');
      if (!base) { set({ presetAmount: amount }); return; }
      // The knobs follow the preset at its new strength; target and
      // ceiling are the preset's delivery spec and stay as they are.
      set({ presetAmount: amount, macros: heldTo(scaleMacros(base.macros, amount), fixesIn(s)), presetId: base.id, lastPresetId: base.id });
      pushParams(get);
    },

    saveUserPreset(rawName) {
      const name = rawName.trim().slice(0, 28);
      if (!name) return;
      const s = get();
      // The same name, however it is written, is the same style.
      const existing = s.userPresets.find((p) => p.name.toLowerCase() === name.toLowerCase());
      const preset: UserPreset = {
        id: existing?.id ?? `u-${Date.now().toString(36)}`,
        name,
        // As the console stands, but for what was a fix of this one song:
        // whatever amount was dialled in is the new preset's 100%.
        macros: ownSliders(s),
        targetLufs: s.targetLufs,
        ceilingDb: s.ceilingDb,
        genre: s.meta.genre || undefined,
        favourite: existing?.favourite,
        savedAt: new Date().toISOString(),
      };
      set({
        userPresets: existing
          ? s.userPresets.map((p) => (p.id === existing.id ? preset : p))
          : [preset, ...s.userPresets],
        presetId: preset.id,
        lastPresetId: preset.id,
        presetAmount: 1,
      });
      // A new one is in the list; one that was there already looks the same as before.
      if (existing) get().pushToast(`${name} has these settings now`, 'run');
    },

    deleteUserPreset(id) {
      const s = get();
      const gone = s.userPresets.find((p) => p.id === id);
      if (!gone) return;
      set({
        userPresets: s.userPresets.filter((p) => p.id !== id),
        presetId: s.presetId === id ? null : s.presetId,
        lastPresetId: s.lastPresetId === id ? null : s.lastPresetId,
        // A queued track set to it goes back to the console, visibly.
        batchItems: s.batchItems.map((it) => (it.presetId === id ? { ...it, presetId: null } : it)),
      });
    },

    toggleFavourite(id) {
      const s = get();
      if (s.userPresets.some((p) => p.id === id)) {
        set({ userPresets: s.userPresets.map((p) => (p.id === id ? { ...p, favourite: !p.favourite } : p)) });
      } else if (PRESETS.some((p) => p.id === id)) {
        set({ favourites: s.favourites.includes(id) ? s.favourites.filter((f) => f !== id) : [...s.favourites, id] });
      }
    },

    revertPreset() {
      const s = get(), base = findPreset(s, s.presetId ?? s.lastPresetId);
      if (!base || !styleChanged(s)) return;
      landRide(set, get);
      record(get, 'revert');
      // The sliders only: the loudness is another step's, and stays as it was
      // set there. A fix that one of them was moved past is in again.
      set({ macros: heldTo(styledMacros(s), s.sliderFixes), presetId: base.id, lastPresetId: base.id });
      pushParams(get);
    },

    toggleExportExtra(format) {
      set((s) => ({
        exportExtras: s.exportExtras.includes(format)
          ? s.exportExtras.filter((f) => f !== format)
          : [...s.exportExtras, format],
      }));
    },

    applyPlatform(id) {
      const platform = PLATFORMS.find((p) => p.id === id);
      if (!platform) return;
      const s = get();
      if (s.platformId === id && s.targetLufs === platform.targetLufs && s.ceilingDb === platform.ceilingDb) return;
      record(get, 'platform');
      set({ targetLufs: platform.targetLufs, ceilingDb: platform.ceilingDb, platformId: id });
      pushParams(get);
    },

    nudgeTarget(delta) {
      const next = Math.max(-24, Math.min(-6, +(get().targetLufs + delta).toFixed(1)));
      if (next === get().targetLufs) return;
      record(get, 'target');
      // (On the album's sheet as well, where it goes into the image.)
      set({ targetLufs: next, platformId: null, albumResult: null });
      pushParams(get);
    },

    nudgeCeiling(delta) {
      const next = Math.max(-3, Math.min(-0.1, +(get().ceilingDb + delta).toFixed(1)));
      if (next === get().ceilingDb) return;
      record(get, 'ceiling');
      set({ ceilingDb: next, platformId: null });
      pushParams(get);
    },

    setClipMode(mode) {
      if (mode === get().clipMode) return;
      record(get, 'clip');
      set({ clipMode: mode });
      pushParams(get);
    },

    setFade(which, sec) {
      const s = get();
      const dur = s.source?.durationSec ?? 60;
      const clamped = Math.max(0, Math.min(keptLength(s, dur) / 2, sec));
      if (clamped === (which === 'in' ? s.fadeInSec : s.fadeOutSec)) return;
      record(get, `fade:${which}`);
      set(which === 'in' ? { fadeInSec: clamped } : { fadeOutSec: clamped });
      pushParams(get);
    },

    setFadeCurve(which, curve) {
      if (curve === (which === 'in' ? get().fadeInCurve : get().fadeOutCurve)) return;
      record(get, 'fadecurve');
      set(which === 'in' ? { fadeInCurve: curve } : { fadeOutCurve: curve });
      pushParams(get);
    },

    setTrim(which, sec) {
      const s = get();
      if (!s.source) return;
      const dur = s.source.durationSec;
      // At least a second is kept, and an end at the very end is no trim.
      const end = s.trimEndSec > 0 ? s.trimEndSec : dur;
      let trimStartSec = s.trimStartSec, trimEndSec = s.trimEndSec;
      if (which === 'start') trimStartSec = +Math.max(0, Math.min(end - 1, sec)).toFixed(3);
      else {
        const e = Math.max(s.trimStartSec + 1, Math.min(dur, sec));
        trimEndSec = e >= dur - 0.001 ? 0 : +e.toFixed(3);
      }
      if (trimStartSec === s.trimStartSec && trimEndSec === s.trimEndSec) return;
      record(get, `trim:${which}`);
      const half = keptLength({ trimStartSec, trimEndSec }, dur) / 2;
      set({ trimStartSec, trimEndSec, fadeInSec: Math.min(s.fadeInSec, half), fadeOutSec: Math.min(s.fadeOutSec, half) });
      pushParams(get);
    },

    clearTrim() {
      const s = get();
      if (s.trimStartSec === 0 && s.trimEndSec === 0) return;
      record(get, 'trim');
      set({ trimStartSec: 0, trimEndSec: 0 });
      pushParams(get);
    },

    setAirRestore(raw) {
      const amount = +Math.max(0, Math.min(1, raw)).toFixed(3);
      const s = get();
      if (amount === s.airRestore) return;
      record(get, 'restore');
      // Where the source stops, when the check found a cut; otherwise the
      // usual place a lossy file does.
      const cut = s.source?.checks.cutoffHz;
      set({ airRestore: amount, airRestoreHz: cut && cut < 20000 ? cut : s.airRestoreHz });
      pushParams(get);
    },

    setDeshimmer(raw) {
      const amount = +Math.max(0, Math.min(1, raw)).toFixed(3);
      if (amount === get().deshimmer) return;
      record(get, 'deshimmer');
      set({ deshimmer: amount });
      if (amount === 0) set({ shimmerSolo: false });
      pushParams(get);
    },

    setShimmerSolo(on) {
      if (on === get().shimmerSolo || (on && get().deshimmer === 0)) return;
      set(on ? { shimmerSolo: true, deskSolo: [] } : { shimmerSolo: false });
      pushParams(get);
    },

    setSourceFix(mode) {
      if (mode === get().sourceFix) return;
      record(get, 'sourcefix');
      set({ sourceFix: mode });
      pushParams(get);
    },

    setBassMono(on) {
      if (on === get().bassMono) return;
      record(get, 'bassmono');
      set({ bassMono: on });
      pushParams(get);
    },

    setBypass(on) {
      // Before is the song as it came: whatever was heard alone steps aside.
      set(on ? { bypass: true, shimmerSolo: false, deskSolo: [] } : { bypass: false });
      pushParams(get);
    },

    setNormPreview(platformId) {
      set({ normPreview: platformId });
      pushParams(get);
    },

    setMeterView(view) {
      set({ meterView: view });
    },

    setSpectrumSlope(on) {
      set({ spectrumSlope: on });
    },

    setMonitor(mode) {
      set({ monitor: mode });
      pushParams(get);
    },

    setLimiterDelta(on) {
      set(on ? { limiterDelta: true, shimmerSolo: false } : { limiterDelta: false });
      pushParams(get);
    },

    setBalance(db) {
      const next = Math.max(-3, Math.min(3, +db.toFixed(1)));
      if (next === get().balanceDb) return;
      record(get, 'balance');
      set({ balanceDb: next });
      pushParams(get);
    },

    autoCenter() {
      const off = get().source?.balanceOffsetDb ?? 0;
      const next = Math.max(-3, Math.min(3, +(-off).toFixed(1)));
      if (next !== get().balanceDb) {
        record(get, 'autocenter');
        set({ balanceDb: next });
        pushParams(get);
      }
      sayUnless(get, ['problems', 'style'], `Centred. The ${off >= 0 ? 'right' : 'left'} was ${Math.abs(off).toFixed(1)} dB louder.`);
    },

    setMetronome(on) {
      set({ metronome: on });
      pushParams(get);
    },

    setGridEnabled(on) {
      set({ gridEnabled: on });
    },

    setLoudnessLane(on) {
      set({ loudnessLane: on });
    },

    setTempoLane(on) {
      set({ tempoLane: on });
    },

    setFollowPlayhead(on) {
      set({ followPlayhead: on });
    },

    rescaleTempo(factor) {
      const cur = get().tempo;
      if (!cur || cur.bpm <= 0 || get().repairing) return;
      const next = cur.bpm * factor;
      if (next < 40 || next > 300) return;
      const t = engine.rescaleTempo(factor);
      if (!t) return;
      // A repair in place was described in the old reading: its figures follow.
      const rep = get().driftRepair;
      if (rep) {
        set({ driftRepair: { ...rep, targetBpm: rep.targetBpm * factor, fromBpm: rep.fromBpm * factor, toBpm: rep.toBpm * factor } });
      }
      applyTempo(t, set, get);
    },

    focusWave(startSec, endSec) {
      set((s) => ({ waveFocus: { startSec, endSec, seq: (s.waveFocus?.seq ?? 0) + 1 } }));
    },

    openRepair(open) {
      set({ repairOpen: open });
    },

    async repairDrift(targetBpm) {
      const s = get();
      if (!s.loaded || !s.source || s.loading || s.repairing || busyWith(s)) return;
      if (deskInUse(s)) {
        get().pushToast('Stems and recordings lie over the song as it is now. Remove them to steady the tempo.', 'warn');
        return;
      }
      const token = ++repairToken;
      set({ repairing: { targetBpm, pct: 0 } });
      try {
        const swap = await engine.repairDrift(targetBpm, (pct) => {
          if (token === repairToken) set({ repairing: { targetBpm, pct } });
        });
        if (!swap) return;
        // The engine has just switched takes, and nothing has run since:
        // the playhead, loop and transport are still where the last take
        // had them, and the swap maps them onto the repair.
        landRide(set, get);
        const st = get();
        const base = engine.repairBase();
        const drift = base?.tempo.drift ?? null;
        const originalDurationSec = engine.repair?.originalDurationSec ?? swap.info.durationSec;
        swapTake(swap.info, {
          targetBpm,
          fromBpm: drift?.refBpm ?? base?.tempo.bpm ?? targetBpm,
          toBpm: drift?.endBpm ?? base?.tempo.bpm ?? targetBpm,
          originalDurationSec,
        }, listenerIn(st, swap.map), swap.map, set, get);
        set({ repairOpen: false });
        const was = mmss(originalDurationSec), is = mmss(swap.info.durationSec);
        get().pushToast(`The tempo holds at ${bpmText(targetBpm)} BPM now.${is === was ? '' : ` The song runs ${is} instead of ${was}.`}`, 'run');
        void engine.requestTempo().then((t) => {
          if (get().source === swap.info) applyTempo(t, set, get);
        });
      } catch (err) {
        if (token !== repairToken) return;
        get().pushToast(`The tempo couldn’t be steadied: ${fileErrorText(err)}.`, 'fault');
      } finally {
        if (token === repairToken) set({ repairing: null });
      }
    },

    cancelRepair() {
      if (!get().repairing) return;
      engine.cancelRepair();
    },

    revertRepair() {
      landRide(set, get);
      const s = get();
      if (!s.driftRepair || s.loading || s.repairing || busyWith(s)) return;
      // At once: the file's analysis was kept, so nothing is measured again.
      const swap = engine.revertRepair();
      if (!swap) return;
      repairToken++;
      swapTake(swap.info, null, listenerIn(s, swap.map), swap.map, set, get);
      void engine.requestTempo().then((t) => {
        if (get().source === swap.info) applyTempo(t, set, get);
      });
    },

    async saveRepairedWav() {
      const s = get();
      const repair = s.driftRepair;
      if (!repair || !s.source) return;
      const data = engine.repairedWav();
      if (!data) return;
      const name = `${s.source.name.replace(/\.[^.]+$/, '')} (steady ${bpmText(repair.targetBpm)} BPM).wav`;
      try {
        const saved = await saveExportFile(data, name, 'audio/wav');
        if (saved) get().pushToast(`Saved as ${baseName(saved)}`, 'run');
      } catch (err) {
        get().pushToast(`Couldn’t save the song: ${fileErrorText(err)}.`, 'fault');
      }
    },

    setAutoFix(on) {
      set({ autoFix: on });
    },

    applyDiagFixes() {
      return putFixesIn(get().diagIssues.filter((i) => i.recommended), set, get);
    },

    fixIssue(id) {
      putFixesIn(get().diagIssues.filter((i) => i.id === id), set, get);
    },

    unfixIssue(id) {
      const issue = get().diagIssues.find((i) => i.id === id);
      if (issue) takeFixOut(issue, set, get);
    },

    switchSlot(slot) {
      if (slot === get().activeSlot) return;
      landRide(set, get);
      const s = get();
      // The slots are their own memory, outside undo. Each holds the whole
      // sound, EQ drawers and stem trims included, and none of the track's
      // corrections: those stay with the track whichever slot is lit.
      const incoming = s.snapshots[slot];
      set({
        snapshots: { ...s.snapshots, [s.activeSlot]: captureSound(s) },
        activeSlot: slot,
        // Never used before, they start out as the ones you come from.
        ...(incoming ? soundPatch(incoming) : workCopied(slot, s)),
      });
      pushParams(get);
    },

    copyToOtherSlot() {
      const s = get();
      const other: Slot = s.activeSlot === 'A' ? 'B' : 'A';
      set({ snapshots: { ...s.snapshots, [other]: captureSound(s) }, ...workCopied(other, s) });
      get().pushToast(`Settings copied to ${other}`, 'info');
    },

    togglePlay() {
      if (!get().loaded || get().loading) return;
      // A recording ends here, count-in and all; what it caught is taken in when the tape has run out.
      if (get().deskRolling) { engine.pause(); return; }
      if (get().playing) {
        landRide(set, get);
        engine.pause();
        set({ playing: false });
      } else {
        // One sound at a time: the transport takes over from an audition, also from one still on its way.
        stopStaleAudition(get);
        void engine.play();
        set({ playing: true });
      }
    },

    stop() {
      if (get().deskRolling) { engine.pause(); return; }
      landRide(set, get);
      engine.stop();
      set({ playing: false, playheadSec: get().trimStartSec });
    },

    seekSec(sec) {
      const s = get();
      // The tape runs on: what is sung belongs to where the song is.
      if (!Number.isFinite(sec) || s.deskRolling) return;
      // Inside what the export keeps: a seek into a trimmed-off end would
      // otherwise play its muted audio until the kept part came round.
      const [k0, k1] = keptRange({
        trimStartSec: s.trimStartSec, trimEndSec: s.trimEndSec, songLengthSec: s.source?.durationSec ?? 0,
      });
      const t = Math.max(k0, Math.min(k1, sec));
      landRide(set, get);
      engine.seekSec(t);
      set({ playheadSec: t });
    },

    toggleLoop(atSec) {
      const s = get();
      if (!s.loaded || !s.source || s.deskRolling) return;
      const pos = atSec ?? s.playheadSec;
      let start = 0;
      let end = s.source.durationSec;
      const sect = (s.tempo?.sections ?? []).find((x) => pos >= x.startSec && pos < x.endSec);
      if (sect && (s.tempo?.sections.length ?? 0) > 1) { start = sect.startSec; end = sect.endSec; }
      const same =
        s.loopStartSec !== null &&
        Math.abs(s.loopStartSec - start) < 0.01 &&
        Math.abs((s.loopEndSec ?? 0) - end) < 0.01;
      // Any loop at all, and the key turns it off; none, and it loops the
      // section under the playhead.
      if (same || (atSec === undefined && s.loopStartSec !== null)) {
        get().clearLoop();
      } else {
        engine.setLoop(start, end);
        set({ loopStartSec: start, loopEndSec: end });
      }
    },

    setLoopRange(a, b) {
      const s = get();
      if (!s.loaded || !s.source || s.deskRolling) return;
      const start = Math.max(0, Math.min(a, b));
      const end = Math.min(s.source.durationSec, Math.max(a, b));
      if (end - start < 0.05) return;
      engine.setLoop(start, end);
      set({ loopStartSec: start, loopEndSec: end });
    },

    clearLoop() {
      if (get().loopStartSec === null || get().deskRolling) return;
      engine.setLoop(null, null);
      set({ loopStartSec: null, loopEndSec: null });
    },

    pruneRecentFile(path) {
      set((s) => ({ recentFiles: s.recentFiles.filter((r) => r.path !== path) }));
    },

    openKeys(open) {
      set({ keysOpen: open });
    },

    openAbout(open) {
      set({ aboutOpen: open });
    },

    openPalette(open) {
      set({ paletteOpen: open });
    },

    setFileDrag(info) {
      const cur = get().fileDrag;
      if (cur === info) return;
      if (cur && info && cur.count === info.count && cur.images === info.images) return;
      set({ fileDrag: info });
    },

    async setCoverFromFile(file, ofSong = false) {
      const mine = ++coversAsked, song = get().source;
      // Another one was chosen by now, or the song this one came with is gone.
      const late = () => mine !== coversAsked || (ofSong && get().source !== song);
      try {
        const coverArt: CoverArt = { ...await coverFrom(file, file.name), ...(ofSong ? { ofFile: true } : {}) };
        if (late()) return;
        set({ coverArt });
        // Export and the overview show it; the list of songs keeps it folded away.
        sayUnless(get, get().batchOpen ? [] : ['export', 'start'], `Cover set, ${coverArt.width} × ${coverArt.height} pixels`);
      } catch {
        if (!late()) get().pushToast('Can’t read that picture. Choose another one.', 'fault');
      }
    },

    clearCover() {
      coversAsked++;
      set({ coverArt: null });
    },

    setTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      set({ theme });
    },

    setWaveView(view) {
      set({ waveView: view });
    },

    clearExport() {
      stopStaleAudition(get);
      set({ exportStats: null, exportSavedTo: null });
    },

    // A running audition compares the codec it was rendered with, so a new
    // format or bitrate ends it rather than mislabel it.
    setExportFormat(format) {
      stopStaleAudition(get);
      // Float is a WAV thing; another format falls back to 24-bit.
      set((s) => ({ exportFormat: format, exportBitDepth: format !== 'wav' && s.exportBitDepth === 32 ? 24 : s.exportBitDepth }));
    },
    setExportBitDepth(depth) { set((s) => ({ exportBitDepth: depth === 32 && s.exportFormat !== 'wav' ? 24 : depth })); },
    setExportRate(rate) { set({ exportRate: rate }); },
    setVideo(patch) { set(patch); },
    setExportDither(kind) { set({ exportDither: kind }); },
    setExportMp3Kbps(kbps) { stopStaleAudition(get); set({ exportMp3Kbps: kbps }); },
    setExportOpusKbps(kbps) { stopStaleAudition(get); set({ exportOpusKbps: kbps }); },

    async saveProject() {
      if (saveWaits) return;
      saveWaits = true;
      // (Another project may be opened meanwhile, and what is saved is that one.)
      for (let seen: Promise<void> | null = null; seen !== timesInFile;) await (seen = timesInFile);
      saveWaits = false;
      landRide(set, get);
      const s = get();
      // The presets this session leans on travel with it.
      const used = new Set<string>([s.presetId ?? '', s.lastPresetId ?? '', s.snapshots.A?.presetId ?? '',
        s.snapshots.B?.presetId ?? '', ...s.batchItems.map((it) => it.presetId ?? '')]);
      const proj: ProjectFile = {
        app: 'J-Master',
        fileVersion: 2,
        savedAt: new Date().toISOString(),
        track: s.source
          ? {
              name: s.source.name, path: s.trackPath,
              ...(engine.tempoScale !== 1 ? { tempoScale: engine.tempoScale } : {}),
              ...(repairToSave(s) ? { repair: repairToSave(s)! } : {}),
              work: s.work,
            }
          : pendingProject
            ? {
                ...pendingProject.track,
                ...(pendingProject.tempoScale !== 1 ? { tempoScale: pendingProject.tempoScale } : {}),
                ...(pendingProject.repair ? { repair: pendingProject.repair } : {}),
                work: pendingProject.work,
              }
            : null,
        // Its own track still to come: the corrections on file are that
        // track's, not whatever is on the console meanwhile.
        console: !s.source && pendingProject ? { ...captureConsole(s), ...pendingProject.corrections }
          : s.driftRepair ? atMoments(captureConsole(s), (sec) => engine.toOriginalSec(sec)) : captureConsole(s),
        snapshots: { ...s.snapshots, [s.activeSlot]: captureSound(s) },
        activeSlot: s.activeSlot,
        meta: s.meta,
        yearTyped: s.yearTyped,
        fromFile: fileFieldsOf(s.meta, s.fromFile),
        export: {
          format: s.exportFormat, bitDepth: s.exportBitDepth,
          mp3Kbps: s.exportMp3Kbps, opusKbps: s.exportOpusKbps,
          rate: s.exportRate, dither: s.exportDither,
        },
        batch: {
          dir: s.batchDir,
          suits: s.batchSuits || undefined,
          items: s.batchItems.map((it) => ({
            name: it.name,
            path: batchSources.get(it.id)?.path ?? null,
            presetId: it.presetId ?? null,
            isrc: it.isrc,
            fixesEnabled: it.fixesEnabled,
            trimDb: it.trimDb || undefined,
            join: it.join,
          })),
        },
        album: { upc: s.albumUpc, gapSec: s.albumGapSec, levels: s.albumLevels, join: s.albumJoin, fadeSec: s.albumFadeSec },
        presets: s.userPresets.filter((p) => used.has(p.id)),
        desk: (!s.source && pendingProject ? pendingProject.desk : desk.toSave(s)) ?? undefined,
        cover: s.coverArt
          ? {
              mime: s.coverArt.mime, name: s.coverArt.name,
              width: s.coverArt.width, height: s.coverArt.height,
              b64: bytesToB64(s.coverArt.data), ofFile: s.coverArt.ofFile,
            }
          : null,
      };
      const json = JSON.stringify(proj, null, 2);
      const homeless = desk.homeless(s);
      if (homeless.length > 0) get().pushToast(`The project can’t keep ${listed(homeless)}: ${homeless.length === 1 ? 'it isn’t' : 'they aren’t'} in a file on this computer.`, 'warn');
      const base = s.source ? s.source.name.replace(/\.[^.]+$/, '') : 'session';
      const bridge = (window as any).jmaster;
      try {
        if (bridge?.saveProjectFile) {
          const saved = await bridge.saveProjectFile(`${base}.jmaster`, json);
          if (saved) get().pushToast('Project saved', 'run');
        } else {
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${base}.jmaster`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          get().pushToast('Project saved', 'run');
        }
      } catch (err) {
        get().pushToast(`Couldn’t save the project: ${fileErrorText(err)}.`, 'fault');
      }
    },
    async measureSong() {
      await sourceProfile(set, get);
    },

    setMeta(field, value) {
      // (The album's name and artist are in the image's track list.)
      set((s) => ({
        meta: { ...s.meta, [field]: value }, albumResult: null,
        // Typed is typed, also when the file says the very same.
        ...(field === 'artist' || field === 'album' ? { fromFile: { ...s.fromFile, [field]: undefined } } : {}),
        ...(field === 'year' ? { yearTyped: value !== String(new Date().getFullYear()) } : {}),
      }));
    },

    startExport(fileName, title) {
      landRide(set, get);
      const s = get();
      if (!s.loaded || s.exporting || !s.source || heldBack(get)) return;
      // The audition's loop would play on under the render and its result.
      stopStaleAudition(get);
      sayLost(get);
      set({ exporting: { phase: 'Starting', pct: 0 }, exportStats: null, exportSavedTo: null, exportExtrasSaved: [] });
      const source = s.source;
      const tags = tagsFrom(s, title);
      const main: EncodeOptions = { ...encodeOptionsFrom(s), tags };
      const extras: EncodeOptions[] = s.exportExtras
        .filter((f) => f !== s.exportFormat)
        .map((f) => ({ ...encodeOptionsFrom(s), format: f, tags }));
      const consoleAtRender = captureConsole(s);
      // A typed name may lack the extension or carry another format's.
      fileName = withFormatExt(fileName, s.exportFormat);
      engine.startExport(
        chainParamsFrom(s),
        main,
        (p) => set({ exporting: p }),
        async (result) => {
          set({ exporting: { phase: 'Saving', pct: 0.96 } });
          // What a player will make of a lossy file: its peaks, decoded.
          const stats: ExportStats = { ...result.stats };
          if (stats.format === 'mp3' || stats.format === 'opus') {
            try {
              stats.codecPeakDb = await engine.measureEncodedPeak(result.data);
            } catch { /* the file is fine; its decoded peak just isn't known */ }
          }
          let saved: string | null;
          try {
            saved = await saveExportFile(result.data, fileName, result.mime);
          } catch (err) {
            set({ exporting: null });
            get().pushToast(`Couldn’t save the master: ${fileErrorText(err)}.`, 'fault');
            return;
          }
          const history: ExportHistoryEntry[] = [];
          const extrasSaved: string[] = [];
          const when = new Date().toISOString();
          let dir: string | null = null;
          let savedName = fileName;
          if (saved) {
            const onDisk = isPath(saved);
            history.push({
              name: onDisk ? baseName(saved) : fileName, path: onDisk ? saved : null, format: stats.format,
              bytes: stats.bytes, lufs: stats.integratedLufs,
              truePeakDb: stats.truePeakDb, when,
            });
            // Companions go beside the master, named after the file the Save
            // dialog actually wrote; the browser preview downloads them.
            dir = onDisk ? folderOf(saved) : null;
            savedName = onDisk ? baseName(saved) : fileName;
            const bridge = (window as any).jmaster;
            for (const x of result.extras ?? []) {
              const opts = extras.find((e) => e.format === x.format) ?? { ...main, format: x.format as ExportFormat };
              const name = companionFileName(savedName, masterSourceName(get()), main, opts);
              try {
                const where: string | null = dir && bridge?.saveFileTo
                  ? await bridge.saveFileTo(dir, name, x.data)
                  : await saveExportFile(x.data, name, x.mime);
                if (!where) continue;
                extrasSaved.push(where);
                history.push({
                  name, path: isPath(where) ? where : null, format: x.format,
                  bytes: x.bytes, lufs: stats.integratedLufs, truePeakDb: stats.truePeakDb, when,
                });
              } catch (err) {
                get().pushToast(`Couldn’t save ${name}: ${fileErrorText(err)}.`, 'fault');
              }
            }
          }
          const st = get();
          set({
            // Called off in the dialog, nothing was saved: the form stays, to try again.
            exporting: null, exportStats: saved ? stats : null, exportSavedTo: saved, exportExtrasSaved: extrasSaved,
            exportHistory: [...history, ...st.exportHistory].slice(0, 20),
            lastExport: saved
              ? exportRecord(s, source, consoleAtRender, stats, result.report ?? null, savedName, dir, title, when)
              : null,
          });
          // What was saved, and what is worth knowing about it, stands on the Export step.
          if (!saved) get().pushToast('Export cancelled. Nothing was saved.', 'info');
        },
        (message) => {
          set({ exporting: null });
          const why = fileErrorText(message);
          get().pushToast(`The export failed: ${why}.${/memory/i.test(why) ? ' Close other programs and try again.' : ''}`, 'fault');
        },
        extras,
      );
    },

    async saveReport() {
      const last = get().lastExport;
      if (!last) return;
      const html = buildReport(last);
      const name = `${last.fileName.replace(/\.[^.]+$/, '')} - report.html`;
      const data = new TextEncoder().encode(html).buffer as ArrayBuffer;
      const bridge = (window as any).jmaster;
      try {
        const where: string | null = last.dir && bridge?.saveFileTo
          ? await bridge.saveFileTo(last.dir, name, data)
          : await saveExportFile(data, name, 'text/html');
        if (!where) return;
        get().pushToast(`Report saved as ${baseName(where)}`, 'run');
        // Straight into the browser: a spec sheet is for reading.
        if (isPath(where)) void bridge?.openSaved?.(where);
      } catch (err) {
        get().pushToast(`Couldn’t save the report: ${fileErrorText(err)}.`, 'fault');
      }
    },

    openTakes(open) {
      // One sound at a time: the console stops for them.
      if (open) {
        if (get().playing) get().togglePlay();
        stopStaleAudition(get);
      }
      set({ takesOpen: open });
    },

    openBatch(open) {
      set({ batchOpen: open });
    },

    async addBatchFiles() {
      const bridge = (window as any).jmaster;
      if (bridge?.pickFiles) {
        let picked: { name: string; path: string }[] | null;
        try {
          picked = await bridge.pickFiles('batch');
        } catch (err) {
          get().pushToast(`Can’t add songs: ${fileErrorText(err)}.`, 'fault');
          return;
        }
        if (!picked) return;
        // A file already in the queue is not added again.
        const have = new Set([...batchSources.values()].map((v) => v.path).filter(Boolean));
        const items: BatchItem[] = picked.filter((p) => !have.has(p.path)).map((p) => {
          const id = batchSeq++;
          batchSources.set(id, { path: p.path });
          return { id, name: p.name, status: 'pending' as BatchStatus, pct: 0, phase: '' };
        });
        set((s) => ({ batchItems: [...s.batchItems, ...items], ...newList(s), ...NEW_QUEUE }));
        void scanBatchItems(set, get);
        return;
      }
      // Browser fallback: multi-select input.
      await new Promise<void>((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.wav,.flac,.mp3,.ogg,.opus,.m4a,audio/*';
        input.onchange = () => {
          get().addBatchDroppedFiles(Array.from(input.files ?? []));
          resolve();
        };
        input.click();
      });
    },

    addBatchDroppedFiles(files) {
      const have = new Set([...batchSources.values()].map((v) => v.path).filter(Boolean));
      const items: BatchItem[] = [];
      for (const f of files) {
        const path = filePathOf(f) ?? undefined;
        if (path && have.has(path)) continue;
        const id = batchSeq++;
        batchSources.set(id, { file: f, path });
        items.push({ id, name: f.name, status: 'pending' as BatchStatus, pct: 0, phase: '' });
      }
      set((s) => ({ batchItems: [...s.batchItems, ...items], ...newList(s), ...NEW_QUEUE }));
      void scanBatchItems(set, get);
    },

    setOutSplit(on) {
      set({ outSplit: on });
    },

    setProcessedView(on) {
      set({ processedView: on, masterView: on });
      if (on) {
        engine.scheduleProcessedPreview(chainParamsFrom(get()), 100);
      } else {
        engine.releasePreview();
      }
    },

    toggleItemFixes(id) {
      set((s) => ({ batchItems: s.batchItems.map((it) => (it.id === id ? { ...it, fixesEnabled: !(it.fixesEnabled ?? true) } : it)) }));
    },

    setBatchItemPreset(id, presetId) {
      // Mastered in another style, it is not done any more: the next run takes it again.
      set((s) => ({
        batchItems: s.batchItems.map((it) => (it.id !== id ? it : { ...(it.status === 'done' ? undone(it) : it), presetId })),
      }));
    },

    setBatchSuits(on) {
      // What was mastered in the other sound is not done any more.
      set((s) => (on === s.batchSuits ? {} : {
        batchSuits: on,
        batchItems: s.batchItems.map((it) => (it.status !== 'done' || findPreset(s, it.presetId) ? it : undone(it))),
      }));
    },

    clearBatch() {
      if (get().batchRunning || get().albumAssembling) return;
      batchSources.clear();
      set({ batchItems: [], ...NEW_QUEUE });
    },

    async chooseBatchDir() {
      const bridge = (window as any).jmaster;
      if (bridge?.chooseDirectory) {
        try {
          const dir = await bridge.chooseDirectory();
          if (dir) set({ batchDir: dir, albumResult: null });
        } catch (err) {
          get().pushToast(`Can’t use that folder: ${fileErrorText(err)}.`, 'fault');
        }
      }
    },

    async startBatch() {
      landRide(set, get);
      const s = get();
      if (s.batchRunning || s.albumAssembling || s.batchItems.length === 0 || heldBack(get)) return;
      batchCancelled = false;
      sayLost(get, true);
      // Everything already mastered: mastering them all means again, with the
      // console as it is now. Otherwise only what's left (or failed) runs.
      if (s.batchItems.every((it) => it.status === 'done')) {
        set({
          batchItems: s.batchItems.map((it) => ({
            ...it, status: 'pending' as BatchStatus, pct: 0, phase: '', outLufs: undefined, short: undefined, outPath: undefined, error: undefined,
          })),
        });
      }
      set({ batchRunning: true });
      // The console and the queue's order as they stood when the run began.
      // Each track is read fresh from the store when its turn comes, so a
      // scan result that landed meanwhile is the one used.
      const now = (): JMasterState => ({ ...s, batchItems: get().batchItems });
      const params = chainParamsFrom(s);
      const encode = encodeOptionsFrom(s);
      const bridge = (window as any).jmaster;

      const patch = (id: number, p: Partial<BatchItem>) =>
        set((st) => ({
          batchItems: st.batchItems.map((it) => (it.id === id ? { ...it, ...p } : it)),
        }));

      // The record's own levels hang on its loudest song: every song is
      // measured before the first one renders.
      if (s.albumLevels === 'record') {
        await measureQueue(set, get, (_nth, _of, id) => {
          if (get().batchItems.find((it) => it.id === id)?.status === 'pending') patch(id, { phase: 'Measuring' });
        }, { stopped: () => batchCancelled });
        runLandings = landingsOf(now(), params.targetLufs);
      }

      const order = get().batchItems.map((it) => it.id);
      for (const id of order) {
        if (batchCancelled) break;
        let item = get().batchItems.find((it) => it.id === id);
        if (!item || item.status === 'done') continue;
        const src = batchSources.get(id);
        if (!src) { patch(id, { status: 'failed', phase: 'Failed', error: 'Its file is no longer in the list' }); continue; }
        try {
          // Tried again: what stopped it last time no longer stands.
          patch(id, { status: 'working', phase: 'Opening the file', pct: 0.02, error: undefined });
          const audio = await itemAudio(get(), src, () => patch(id, { phase: 'Reading the audio', pct: 0.06 }));
          const { l, r, durationSec } = audio;

          // Not scanned yet (it was started early): listened to here.
          item = get().batchItems.find((it) => it.id === id) ?? item;
          if (unheard(now(), item)) {
            patch(id, { phase: 'Listening', pct: 0.1 });
            patch(id, await heardInRun(audio));
            item = get().batchItems.find((it) => it.id === id) ?? item;
          }
          let lufs = audio.lufs ?? item.lufs;
          if (lufs === undefined) {
            patch(id, { phase: 'Measuring', pct: 0.12 });
            lufs = await engine.measureLufs(l, r);
          }

          const idx = get().batchItems.findIndex((it) => it.id === id);
          // What was typed holds for all of them; for the rest, each has what its own file says.
          const at = get(), open = !!src.path && src.path === at.trackPath;
          const said = audio.tags ?? (open ? at.fromFile : {});
          const trackTags = tagsFrom(
            audio.tags ? { ...at, meta: metaWith(at.meta, at.fromFile, audio.tags).meta, coverArt: typedCover(at.coverArt) ?? await coverOf(audio.tags) } : at,
            titleOf(itemName(at, item), said, open ? versionOf(at.deskStems.filter((x) => !x.missing), at.faders) : null),
            idx + 1,
            get().batchItems.length,
            item.isrc,
          );
          // A style of its own also names its genre in the file.
          const own = itemStyle(now(), item);
          if (own) {
            const genre = presetGenre(own.preset);
            if (genre) trackTags.genre = genre;
          }
          const itemParams = trackParams(now(), params, item);
          const input = await itemInput(get(), src, { l, r, lufs }, itemParams);
          const result = await engine.renderBuffers(
            input.l, input.r, input.params, input.lufs, durationSec, { ...encode, tags: trackTags },
            (p) => patch(id, { phase: p.phase, pct: 0.15 + p.pct * 0.8 }),
          );

          patch(id, { phase: 'Saving', pct: 0.97 });
          const outName = masterFileName(itemName(get(), item), encode);
          let outPath: string | null;
          if (bridge?.saveFileTo && get().batchDir) {
            outPath = await bridge.saveFileTo(get().batchDir, outName, result.data);
          } else {
            outPath = await saveExportFile(result.data, outName, result.mime);
          }
          patch(id, {
            status: 'done', pct: 1, phase: 'Done', error: undefined,
            outLufs: result.stats.integratedLufs,
            short: result.stats.targetReached === false,
            outPath: outPath ?? undefined,
          });
          if (outPath) {
            const entry: ExportHistoryEntry = {
              name: outName,
              path: isPath(outPath) ? outPath : null,
              format: result.stats.format,
              bytes: result.stats.bytes,
              lufs: result.stats.integratedLufs,
              truePeakDb: result.stats.truePeakDb,
              when: new Date().toISOString(),
            };
            set((s2) => ({ exportHistory: [entry, ...s2.exportHistory].slice(0, 20) }));
          }
        } catch (err) {
          patch(id, { status: 'failed', phase: 'Failed', error: asSentence(fileErrorText(err)) });
        }
      }
      set({ batchRunning: false });
      runLandings = null;
      // Tracks queued while it ran, or left unrendered by a stop, still
      // want their scan.
      void scanBatchItems(set, get);
    },

    cancelBatch() {
      batchCancelled = true;
    },

    pushToast(text, kind = 'info') {
      const id = toastSeq++;
      set((s) => ({ toasts: [...s.toasts.slice(-5), { id, text, kind }] }));
      setTimeout(() => get().dismissToast(id), kind === 'warn' || kind === 'fault' ? 6500 : 4200);
    },

    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
}, {
  name: 'jmaster-settings',
  version: 2,
  storage: settingsStorage,
  // Whatever version wrote the settings, `merge` below takes them field by
  // field. (Without this, a version that differs is thrown away whole:
  // presets, recents, history and all.)
  migrate: (persisted) => persisted as JMasterState,
  // Saved settings merge onto today's defaults field by field and are
  // cleaned like a project: a setting added in a later version never
  // arrives undefined, and no stored value reaches the chain unchecked.
  merge: (persisted, current) => {
    const p = (persisted && typeof persisted === 'object' ? persisted : {}) as Partial<JMasterState> & Record<string, any>;
    const base = captureConsole(current);
    const { year, yearTyped } = yearOf(p.meta?.year, p.yearTyped);
    // Nothing saved yet: it starts on the neutral style, not on settings of your own.
    const { presetId, lastPresetId } = p.macros === undefined ? base : p;
    const c = cleanConsole({
      macros: p.macros, sliderFixes: p.sliderFixes, targetLufs: p.targetLufs, ceilingDb: p.ceilingDb,
      presetId, lastPresetId, platformId: p.platformId,
      presetAmount: p.presetAmount, clipMode: p.clipMode, advEq: p.advEq, stems: p.stems,
    }, base);
    const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
    const fmts: ExportFormat[] = ['wav', 'flac', 'mp3', 'opus'];
    const exportFormat = fmts.includes(p.exportFormat as ExportFormat) ? p.exportFormat! : current.exportFormat;
    const depth = p.exportBitDepth === 16 ? 16 : p.exportBitDepth === 32 && exportFormat === 'wav' ? 32 : 24;
    const userPresets = (Array.isArray(p.userPresets) ? p.userPresets : [])
      .map((u) => cleanUserPreset(u, NEUTRAL_MACROS)).filter((u): u is UserPreset => !!u);
    const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    return {
      ...current,
      theme: p.theme === 'paper' ? 'paper' : 'plate',
      waveView: p.waveView === 'spec' ? 'spec' : 'wave',
      meterView: p.meterView === 'scope' ? 'scope' : p.meterView === 'loudness' ? 'loudness' : 'spectrum',
      spectrumSlope: bool(p.spectrumSlope, current.spectrumSlope),
      gridEnabled: bool(p.gridEnabled, current.gridEnabled),
      loudnessLane: bool(p.loudnessLane, current.loudnessLane),
      tempoLane: bool(p.tempoLane, current.tempoLane),
      followPlayhead: bool(p.followPlayhead, current.followPlayhead),
      masterView: bool(p.masterView, current.masterView),
      // Before the master was shown from the start, off was only the default.
      outSplit: typeof p.masterView === 'boolean' ? bool(p.outSplit, current.outSplit) : current.outSplit,
      autoFix: bool(p.autoFix, current.autoFix),
      metersOpen: bool(p.metersOpen, current.metersOpen),
      recentFiles: (Array.isArray(p.recentFiles) ? p.recentFiles : [])
        .filter((r) => typeof r?.name === 'string' && typeof r?.path === 'string').slice(0, 6),
      userPresets,
      favourites: (Array.isArray(p.favourites) ? p.favourites : []).filter((f) => PRESETS.some((x) => x.id === f)),
      exportExtras: (Array.isArray(p.exportExtras) ? p.exportExtras : []).filter((f) => fmts.includes(f)),
      activeSlot: p.activeSlot === 'B' ? 'B' : 'A',
      snapshots: { A: cleanSnapshot(p.snapshots?.A, base), B: cleanSnapshot(p.snapshots?.B, base) },
      exportHistory: (Array.isArray(p.exportHistory) ? p.exportHistory : [])
        .filter((h) => typeof h?.name === 'string' && typeof h?.format === 'string')
        .map((h) => ({
          name: h.name, path: typeof h.path === 'string' ? h.path : null, format: h.format,
          bytes: numOr(h.bytes, 0), lufs: numOr(h.lufs, -70), truePeakDb: numOr(h.truePeakDb, -70),
          when: typeof h.when === 'string' ? h.when : '',
        })).slice(0, 20),
      albumUpc: typeof p.albumUpc === 'string' ? p.albumUpc.replace(/\D/g, '').slice(0, 13) : '',
      albumGapSec: num(p.albumGapSec, 0, 5, current.albumGapSec),
      albumLevels: p.albumLevels === 'record' ? 'record' : 'target',
      albumJoin: p.albumJoin === 'fade' ? 'fade' : 'gap',
      albumFadeSec: cleanFade(num(p.albumFadeSec, FADE_MIN_SEC, FADE_MAX_SEC, current.albumFadeSec)),
      houseSound: cleanHouse(p.houseSound),
      houseEvery: bool(p.houseEvery, current.houseEvery),
      deskMic: typeof p.deskMic?.id === 'string' && typeof p.deskMic.label === 'string'
        ? { id: p.deskMic.id, label: p.deskMic.label.slice(0, 200) } : null,
      deskTimings: Object.fromEntries(Object.entries(p.deskTimings && typeof p.deskTimings === 'object' ? p.deskTimings : {})
        .filter(([, v]) => typeof v === 'number' && Math.abs(v) < 1).slice(0, 40)) as Record<string, number>,
      deskCountIn: bool(p.deskCountIn, current.deskCountIn),
      exportFormat,
      exportBitDepth: depth,
      exportRate: EXPORT_RATES.find((r) => r === p.exportRate) ?? current.exportRate,
      videoShape: VIDEO_SHAPES.find((v) => v.id === p.videoShape)?.id ?? current.videoShape,
      videoLook: VIDEO_LOOKS.find((v) => v.id === p.videoLook)?.id ?? current.videoLook,
      exportDither: p.exportDither === 'shaped' ? 'shaped' : 'tpdf',
      exportMp3Kbps: ([192, 256, 320] as const).find((k) => k === p.exportMp3Kbps) ?? current.exportMp3Kbps,
      exportOpusKbps: ([128, 192, 256] as const).find((k) => k === p.exportOpusKbps) ?? current.exportOpusKbps,
      meta: { ...current.meta, ...cleanMeta(p.meta), year },
      yearTyped,
      macros: c.macros,
      sliderFixes: c.sliderFixes,
      targetLufs: c.targetLufs,
      ceilingDb: c.ceilingDb,
      presetId: c.presetId,
      // Null is a real answer (the preset was deleted) and stays null; a
      // console saved before the field existed came from the preset it shows.
      lastPresetId: c.lastPresetId,
      presetAmount: c.presetAmount,
      platformId: c.platformId,
      clipMode: c.clipMode,
      advEq: cleanAdvEq(p.advEq),
      stems: c.stems,
      // A network folder was only ever usable in the session that chose
      // it: kept, every batch track rendered in full and then failed to save.
      batchDir: typeof p.batchDir === 'string' && !isNetworkPath(p.batchDir) ? p.batchDir : null,
    };
  },
  // Persist preferences and the console's SOUND; never transport, meters,
  // dialogs, or one track's corrections.
  partialize: (s) => ({
    theme: s.theme,
    waveView: s.waveView,
    gridEnabled: s.gridEnabled,
    loudnessLane: s.loudnessLane,
    tempoLane: s.tempoLane,
    followPlayhead: s.followPlayhead,
    masterView: s.masterView,
    outSplit: s.outSplit,
    recentFiles: s.recentFiles,
    userPresets: s.userPresets,
    favourites: s.favourites,
    lastPresetId: s.lastPresetId,
    presetAmount: s.presetAmount,
    meterView: s.meterView,
    spectrumSlope: s.spectrumSlope,
    exportExtras: s.exportExtras,
    activeSlot: s.activeSlot,
    snapshots: s.snapshots,
    autoFix: s.autoFix,
    metersOpen: s.metersOpen,
    exportOpusKbps: s.exportOpusKbps,
    exportHistory: s.exportHistory,
    albumUpc: s.albumUpc,
    albumGapSec: s.albumGapSec,
    albumLevels: s.albumLevels,
    albumJoin: s.albumJoin,
    albumFadeSec: s.albumFadeSec,
    houseSound: s.houseSound,
    houseEvery: s.houseEvery,
    deskMic: s.deskMic,
    deskTimings: s.deskTimings,
    deskCountIn: s.deskCountIn,
    exportFormat: s.exportFormat,
    exportBitDepth: s.exportBitDepth,
    exportRate: s.exportRate,
    videoShape: s.videoShape,
    videoLook: s.videoLook,
    exportDither: s.exportDither,
    exportMp3Kbps: s.exportMp3Kbps,
    meta: typedMeta(s.meta, s.fromFile),
    yearTyped: s.yearTyped,
    macros: s.macros,
    sliderFixes: s.sliderFixes,
    presetId: s.presetId,
    platformId: s.platformId,
    targetLufs: s.targetLufs,
    ceilingDb: s.ceilingDb,
    clipMode: s.clipMode,
    advEq: s.advEq,
    stems: s.stems,
    batchDir: s.batchDir,
  }) as Partial<JMasterState> as JMasterState,
  onRehydrateStorage: () => (state) => {
    if (state?.theme) document.documentElement.setAttribute('data-theme', state.theme);
  },
}));

// The master's solve lives in the engine; mirror what it knows into the
// store so the UI re-renders when a solve lands.
engine.onPreviewUpdate = () => {
  const s = useStore.getState();
  const est = engine.masterEstimate;
  const shimmerPct = Math.round(engine.shimmerPct * 100) / 100;
  if (s.shimmerState !== engine.shimmer || s.shimmerPct !== shimmerPct) useStore.setState({ shimmerState: engine.shimmer, shimmerPct });
  const deskLufs = deskParams(s).mix ? engine.inputLufs : null;
  if (s.deskLufs !== deskLufs) useStore.setState({ deskLufs });
  if (s.previewPending === engine.previewPending && s.masterEstimate === est && s.previewFailed === engine.previewFailed) return;
  const landedShort = est ? (est.measured && !est.reached ? est.lufs : null) : s.landedShort;
  const gainWas = normPreviewGainDb(s);
  useStore.setState({
    previewPending: engine.previewPending, masterEstimate: est, previewFailed: engine.previewFailed, landedShort,
  });
  // The playback preview is set from where the master lands: tell the audio.
  if (normPreviewGainDb(useStore.getState()) !== gainWas) pushParams(useStore.getState);
};

/** What a report needs to know about one render: the file, its figures, and the console that made it. */
function exportRecord(
  s: JMasterState, source: SourceInfo, console: ConsoleState, stats: ExportStats, report: RenderReport | null,
  fileName: string, dir: string | null, title: string, when: string,
): LastExport {
  const fittedTo = matchOrigin(console.matchEqGains);
  return {
    fileName, dir, title, sourceName: source.name, when, stats, report, console,
    house: fittedTo?.kind === 'house' ? fittedTo.name : null,
    desk: [
      ...deskSummary(s.deskStems.filter((x) => !x.missing), s.deskTakes.filter((x) => x.status === 'ready'), console.faders),
      ...deskLost(s.deskStems, s.deskTakes, console.faders).map((x) => `${x.name} not found`),
    ],
    presetName: findPreset(s, console.presetId)?.name ?? null,
    source: {
      lufs: source.lufs, truePeakDb: source.truePeakDb, lra: source.lra,
      sampleRate: source.originalSampleRate, bitDepth: source.originalBitDepth, durationSec: source.durationSec,
    },
    tempoBpm: s.tempo?.bpm ?? 0,
    repaired: !!s.driftRepair,
    meta: { ...s.meta },
  };
}

/**
 * The spec sheet for a render of the console as it stands, as a page of
 * HTML. For scripting (`window.__jmaster.report`): the app itself saves
 * one from the Export step, beside the master.
 */
export function reportHtml(result: { stats: ExportStats; report?: RenderReport }, fileName: string, title: string): string | null {
  const s = useStore.getState();
  if (!s.source) return null;
  return buildReport(exportRecord(s, s.source, captureConsole(s), result.stats, result.report ?? null, fileName, null, title, new Date().toISOString()));
}

export async function saveExportFile(data: ArrayBuffer, fileName: string, mime: string): Promise<string | null> {
  const bridge = (window as any).jmaster;
  if (bridge?.saveFile) {
    return await bridge.saveFile(fileName, data);
  }
  // Browser fallback: download.
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return fileName;
}
