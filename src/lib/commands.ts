// Everything the app can do, by name: what the search (Ctrl+K) looks
// through. Each row is found by its own words, by what somebody would call
// it who has never heard its name, by what it was called before 3.4, and by
// what other programs call it.
import { useStore, rideTipsOf } from '../state/store';
import { useUpdates } from '../state/updates';
import { riddenKeys } from '../audio/dsp/ride';
import { tipLaid } from '../audio/analysis/ride-tips';
import { PRESETS, PLATFORMS } from '../audio/dsp/params';
import { versionOf } from './desk';
import { EQ_WORDS } from './eq-words';
import { pickAndLoadFile } from './filepick';
import { houseInText } from './house-sound';
import { lufsText } from './level-text';
import { STEPS, type Place } from './places';
import { SETTINGS } from './settings';

type State = ReturnType<typeof useStore.getState>;

export interface Command {
  group: string;
  label: string;
  keys?: string;
  /** Tells two rows with the same words apart. */
  id?: string;
  /** Said quietly after the label. */
  hint?: string;
  /** Other words it is found by; never shown. */
  also?: string;
  /** Left out: always there. */
  when?: (s: State) => boolean;
  /** Shown with a tick: it is on. */
  on?: (s: State) => boolean;
  run: (s: State) => void;
}

const loaded = (s: State) => s.loaded;
const stemsOf = (s: State) => s.deskStems.filter((x) => !x.missing);
const sung = (s: State) => stemsOf(s).some((x) => x.kind === 'vocal');
const version = (s: State) => versionOf(stemsOf(s), s.faders);
/** The folder a file sits in, by its own name. */
const folderName = (path: string) => path.split(/[\\/]/).at(-2) ?? '';

const KEY_OF: Partial<Record<Place, string>> = { problems: 'D', parts: 'S', time: 'W', export: 'E' };
/** What else a place is looked for by, the likeliest words first. */
const ALSO: Partial<Record<Place, string>> = {
  problems: 'diag diagnosis check sheet fix repair clean clicks harsh noise metallic highs leans balance air restore de-shimmer deshimmer',
  edges: 'trim fade cut crop silence beginning ending intro outro top tail',
  style: `preset genre macro knobs console sliders ${SETTINGS.map((m) => `${m.name} ${m.ends.join(' ')}`).join(' ')} balance`,
  eq: `equalizer eq treble mids bass ${EQ_WORDS.map((w) => w.word).join(' ')} warmth clarity advanced adv parametric filter bell shelf frequency`,
  parts: 'sit in stems vocals voice singer sing karaoke instrumental acapella remove record microphone instruments highs desk lanes zip',
  time: 'ride automation over time verse bridge drop section chorus record rec',
  match: 'reference compare match eq house sound releases artist',
  loudness: 'target lufs volume level loud quiet normalize normalise ceiling true peak limiter clip distortion',
  export: 'export save render bounce download format cover artwork picture title artist tags metadata wav mp3 flac opus',
  video: 'shorts youtube reels tiktok instagram mp4 visualizer visualiser clip teaser short film movie',
};

/** Everything that can be done as things stand. */
export function commands(s: State): Command[] {
  const go = (place: Place) => (st: State) => st.go(place);
  const other = s.activeSlot === 'A' ? 'B' : 'A';
  const list: Command[] = [
    { group: 'Go to', label: 'Overview', hint: 'All four steps at a glance', keys: '0', also: 'home', when: loaded, run: go('start') },
    ...STEPS.flatMap((step) => step.tabs.map((tab): Command => ({
      group: 'Go to', label: tab.name, hint: tab.hint, keys: KEY_OF[tab.place], also: `${ALSO[tab.place] ?? ''} ${step.name} ${tab.wish}`,
      when: loaded, run: go(tab.place),
    }))),

    { group: 'Song', label: 'Master it for me', also: 'auto automatic', when: (st) => st.loaded && !st.masterItBusy, run: (st) => void st.masterIt() },
    { group: 'Song', label: 'Undo everything', hint: 'What “Master it for me” did, all of it', also: 'start over reset original', when: (st) => st.masterItReport !== null, run: (st) => st.undoMasterIt() },
    { group: 'Song', label: 'Open a song or project…', keys: 'Ctrl+O', also: 'load file track new', run: () => void pickAndLoadFile() },
    { group: 'Song', label: 'Save project…', keys: 'Ctrl+S', when: loaded, run: (st) => void st.saveProject() },
    { group: 'Song', label: 'Save a report of the last export', when: (st) => st.lastExport !== null, run: (st) => void st.saveReport() },
    { group: 'Song', label: 'Steady the tempo…', also: 'repair drift warp', when: (st) => !!st.tempo?.drift || !!st.driftRepair, run: (st) => st.openRepair(true) },
    { group: 'Song', label: 'The tempo is half as fast', also: 'half time', when: (st) => !!st.tempo && st.tempo.bpm / 2 >= 40 && !st.repairing, run: (st) => st.rescaleTempo(0.5) },
    { group: 'Song', label: 'The tempo is twice as fast', also: 'double time', when: (st) => !!st.tempo && st.tempo.bpm > 0 && st.tempo.bpm * 2 <= 300 && !st.repairing, run: (st) => st.rescaleTempo(2) },

    { group: 'More songs', label: 'Compare versions…', keys: 'T', hint: 'Several versions of one song, names hidden', also: 'takes blind test best', run: (st) => st.openTakes(true) },
    { group: 'More songs', label: 'Several songs…', keys: 'B', hint: 'Master them all in one go', also: 'batch queue folder ep', run: (st) => st.openBatch(true) },
    // An album is put together from the list, so without one it starts there.
    { group: 'More songs', label: 'Put an album together…', hint: s.batchItems.length > 0 ? undefined : 'Starts with a list of songs', also: 'cd image cue sheet ep', run: (st) => { if (st.batchItems.length > 0) st.openAlbum(true); else st.openBatch(true); } },
    { group: 'More songs', label: 'Suggest an order for the album…', also: 'running order sequence', when: (st) => st.batchItems.length > 1 && !st.batchRunning && st.albumAssembling === null, run: (st) => { st.openAlbum(true); st.suggestAlbumOrder(); } },
    { group: 'More songs', label: 'Keep loud and quiet songs apart', hint: 'The loudest one lands on the target', also: 'levels record', when: (st) => st.batchItems.length > 0, on: (st) => st.albumLevels === 'record', run: (st) => st.setAlbumLevels(st.albumLevels === 'record' ? 'target' : 'record') },

    { group: 'Play', label: 'Play or pause', keys: 'Space', when: loaded, run: (st) => st.togglePlay() },
    { group: 'Play', label: 'Stop', when: loaded, run: (st) => st.stop() },
    { group: 'Play', label: 'Back to the start', keys: 'Home', when: loaded, run: (st) => st.seekSec(st.trimStartSec) },
    { group: 'Play', label: 'Loop this part of the song', keys: 'L', also: 'repeat', when: loaded, on: (st) => st.loopStartSec !== null, run: (st) => st.toggleLoop() },

    { group: 'Listen', label: 'Before: the song as it came', keys: 'R', also: 'original reference source bypass compare after', when: loaded, on: (st) => st.bypass, run: (st) => st.setBypass(!st.bypass) },
    { group: 'Listen', label: 'Stereo', when: loaded, on: (st) => st.monitor === 'stereo', run: (st) => st.setMonitor('stereo') },
    { group: 'Listen', label: 'Mono, like a phone speaker', keys: 'M', when: loaded, on: (st) => st.monitor === 'mono', run: (st) => st.setMonitor('mono') },
    { group: 'Listen', label: 'Sides only', when: loaded, on: (st) => st.monitor === 'side', run: (st) => st.setMonitor('side') },
    { group: 'Listen', label: 'Left only', when: loaded, on: (st) => st.monitor === 'left', run: (st) => st.setMonitor('left') },
    { group: 'Listen', label: 'Right only', when: loaded, on: (st) => st.monitor === 'right', run: (st) => st.setMonitor('right') },
    { group: 'Listen', label: 'Only what the limiter takes away', also: 'delta', when: (st) => st.loaded && !st.bypass, on: (st) => st.limiterDelta, run: (st) => st.setLimiterDelta(!st.limiterDelta) },
    { group: 'Listen', label: 'A click on every beat', also: 'metronome bpm tempo', when: (st) => !!st.tempo && st.tempo.bpm > 0, on: (st) => st.metronome, run: (st) => st.setMetronome(!st.metronome) },
    { group: 'Listen', label: 'As loud as the master is', also: 'normalization norm off', when: loaded, on: (st) => st.normPreview === null, run: (st) => st.setNormPreview(null) },

    { group: 'Settings', label: 'Undo', keys: 'Ctrl+Z', when: (st) => st.undoDepth > 0, run: (st) => st.undo() },
    { group: 'Settings', label: 'Redo', keys: 'Ctrl+Y', when: (st) => st.redoDepth > 0, run: (st) => st.redo() },
    { group: 'Settings', label: `Hear settings ${other}`, keys: 'A', also: 'a/b slot snapshot switch', when: loaded, run: (st) => st.switchSlot(other) },
    { group: 'Settings', label: `Copy these settings to ${other}`, also: 'a/b slot', when: loaded, run: (st) => st.copyToOtherSlot() },
    { group: 'Settings', label: 'Undo your changes to the style', also: 'revert preset reset', when: (st) => st.loaded && !!st.lastPresetId, run: (st) => st.revertPreset() },
    { group: 'Settings', label: 'All of the style, 100%', also: 'preset amount', when: (st) => st.loaded && st.presetAmount !== 1, run: (st) => st.setPresetAmount(1) },
    { group: 'Settings', label: 'Reset the equaliser', also: 'flat advanced eq', when: loaded, run: (st) => st.resetAdvEq() },
    { group: 'Settings', label: 'Remove shimmer', hint: 'A metallic ringing in the highs', also: 'de-shimmer deshimmer', when: loaded, on: (st) => st.deshimmer > 0, run: (st) => { st.go('problems'); st.setDeshimmer(st.deshimmer > 0 ? 0 : 1); } },
    { group: 'Settings', label: 'Centre the song', hint: 'It leans to one side', also: 'balance auto center', when: (st) => Math.abs(st.source?.balanceOffsetDb ?? 0) >= 0.05, run: (st) => st.autoCenter() },
    { group: 'Settings', label: 'Clipping off', when: loaded, on: (st) => st.clipMode === 'off', run: (st) => st.setClipMode('off') },
    { group: 'Settings', label: 'Soft clipping', when: loaded, on: (st) => st.clipMode === 'soft', run: (st) => st.setClipMode('soft') },
    { group: 'Settings', label: 'Hard clipping', when: loaded, on: (st) => st.clipMode === 'hard', run: (st) => st.setClipMode('hard') },
    { group: 'Settings', label: 'Start the master here', keys: '[', also: 'trim cut', when: loaded, run: (st) => st.setTrim('start', st.playheadSec) },
    { group: 'Settings', label: 'End the master here', keys: ']', also: 'trim cut', when: loaded, run: (st) => st.setTrim('end', st.playheadSec) },
    { group: 'Settings', label: 'Put the start and end back', also: 'trim clear', when: (st) => st.trimStartSec > 0 || st.trimEndSec > 0, run: (st) => st.clearTrim() },

    { group: 'Part by part', label: 'Record your moves', hint: 'Move a slider while the song plays', also: 'ride rec capture automation over time', when: loaded, on: (st) => st.rideArmed, run: (st) => st.setRideArmed(!st.rideArmed) },
    { group: 'Part by part', label: 'Keep every setting the same through the whole song', also: 'ride clear remove over time', when: (st) => riddenKeys(st.rides).length > 0, run: (st) => st.clearRide() },
    { group: 'Vocals, drums, bass', label: 'Add stems…', also: 'sit in zip', when: (st) => st.loaded && !st.deskReading, run: (st) => void st.addToDesk() },
    { group: 'Vocals, drums, bass', label: 'Record over the song, from the playhead', also: 'sit in take voice', when: loaded, on: (st) => st.deskRolling?.kind === 'take', run: (st) => { st.go('parts'); void st.recordTake(); } },
    { group: 'Vocals, drums, bass', label: 'Microphone', also: 'sit in mic input', when: loaded, on: (st) => st.deskInput !== null, run: (st) => { if (st.deskInput) st.closeMic(); else { st.go('parts'); void st.openMic(); } } },
    { group: 'Vocals, drums, bass', label: 'Everything', also: 'full version', when: sung, on: (st) => version(st) === 'full', run: (st) => st.setVersion('full') },
    { group: 'Vocals, drums, bass', label: 'Without vocals', also: 'instrumental karaoke version', when: sung, on: (st) => version(st) === 'instrumental', run: (st) => st.setVersion('instrumental') },
    { group: 'Vocals, drums, bass', label: 'Vocals only', also: 'acapella version', when: sung, on: (st) => version(st) === 'acapella', run: (st) => st.setVersion('acapella') },
    { group: 'Vocals, drums, bass', label: 'Remove all stems', when: (st) => st.deskStems.length > 0 && !st.deskReading, run: (st) => st.removeStems() },

    { group: 'Match a song', label: 'A song you like…', also: 'reference', when: loaded, run: (st) => { st.go('match'); st.setMatchMode('track'); } },
    { group: 'Match a song', label: 'Your own releases…', also: 'house sound', when: loaded, run: (st) => { st.go('match'); st.setMatchMode('house'); } },
    { group: 'Match a song', label: `Give it the sound of ${houseInText(s.houseSound.name)}`, also: 'house sound releases', when: (st) => st.loaded && st.houseSound.songs.length > 0, run: (st) => void st.applyHouse() },
    { group: 'Match a song', label: `Give every new song the sound of ${houseInText(s.houseSound.name)}`, also: 'house sound releases', when: (st) => st.houseSound.songs.length > 0, on: (st) => st.houseEvery, run: (st) => st.setHouseEvery(!st.houseEvery) },
    { group: 'Match a song', label: 'Remove the curve', also: 'match eq off', when: (st) => st.matchEqGains.length > 0, run: (st) => st.clearMatch() },

    { group: 'View', label: 'Waveform', when: loaded, on: (st) => st.waveView === 'wave', run: (st) => st.setWaveView('wave') },
    { group: 'View', label: 'Spectrogram', when: loaded, on: (st) => st.waveView === 'spec', run: (st) => st.setWaveView('spec') },
    { group: 'View', label: 'Show the master in the picture', also: 'out processed', when: loaded, on: (st) => st.processedView, run: (st) => st.setProcessedView(!st.processedView) },
    { group: 'View', label: 'Before and after apart', also: 'split', when: (st) => st.loaded && st.processedView, on: (st) => st.outSplit, run: (st) => st.setOutSplit(!st.outSplit) },
    { group: 'View', label: 'Loudness line', when: loaded, on: (st) => st.loudnessLane, run: (st) => st.setLoudnessLane(!st.loudnessLane) },
    { group: 'View', label: 'Tempo line', when: loaded, on: (st) => st.tempoLane, run: (st) => st.setTempoLane(!st.tempoLane) },
    { group: 'View', label: 'Bars and beats', keys: 'G', also: 'grid', when: loaded, on: (st) => st.gridEnabled, run: (st) => st.setGridEnabled(!st.gridEnabled) },
    { group: 'View', label: 'Follow the song while it plays', keys: 'F', also: 'playhead scroll', when: loaded, on: (st) => st.followPlayhead, run: (st) => st.setFollowPlayhead(!st.followPlayhead) },
    { group: 'View', label: 'Meters', also: 'peak correlation lufs', when: loaded, on: (st) => st.metersOpen, run: (st) => st.setMetersOpen(!st.metersOpen) },
    { group: 'View', label: 'Meters: spectrum', when: loaded, on: (st) => st.metersOpen && st.meterView === 'spectrum', run: (st) => { st.setMetersOpen(true); st.setMeterView('spectrum'); } },
    { group: 'View', label: 'Meters: stereo', also: 'scope vectorscope phase', when: loaded, on: (st) => st.metersOpen && st.meterView === 'scope', run: (st) => { st.setMetersOpen(true); st.setMeterView('scope'); } },
    { group: 'View', label: 'Meters: loudness', also: 'history', when: loaded, on: (st) => st.metersOpen && st.meterView === 'loudness', run: (st) => { st.setMetersOpen(true); st.setMeterView('loudness'); } },
    { group: 'View', label: 'Dark', also: 'mode theme plate appearance colours colors', on: (st) => st.theme === 'plate', run: (st) => st.setTheme('plate') },
    { group: 'View', label: 'Light', also: 'mode theme paper appearance colours colors', on: (st) => st.theme === 'paper', run: (st) => st.setTheme('paper') },

    { group: 'Help', label: 'Keyboard shortcuts', keys: '?', also: 'keys hotkeys', run: (st) => st.openKeys(true) },
    { group: 'Help', label: 'About J-Master', also: 'version licence signing certificate', run: (st) => st.openAbout(true) },
    { group: 'Help', label: 'Check for updates now', run: () => void useUpdates.getState().check(true) },
    { group: 'Help', label: 'Check for updates every day', on: () => useUpdates.getState().auto, run: () => useUpdates.getState().setAuto(!useUpdates.getState().auto) },
    { group: 'Help', label: 'Report a problem…', also: 'bug feedback', when: () => !!(window as any).jmaster?.reportProblem, run: () => (window as any).jmaster.reportProblem() },
  ];
  for (const t of rideTipsOf(s)) {
    list.push({
      group: 'Part by part', id: `tip-${t.id}`, label: t.fix, hint: t.name, also: 'ride suggestion',
      on: (st) => tipLaid(t, st.rides), run: (st) => st.toggleRideTip(t),
    });
  }
  for (const p of PLATFORMS) {
    list.push({
      group: 'Loudness', label: p.name, hint: lufsText(p.targetLufs, 0), also: `target ${p.targetLufs} lufs`, when: loaded,
      on: (st) => st.platformId === p.id, run: (st) => st.applyPlatform(p.id),
    });
    if (p.levels) {
      list.push({
        group: 'Listen', label: `As on ${p.name}`, also: 'normalization norm loudness', when: loaded,
        on: (st) => st.normPreview === p.id, run: (st) => st.setNormPreview(p.id),
      });
    }
  }
  for (const u of s.userPresets) {
    list.push({ group: 'Style', id: u.id, label: u.name, hint: 'Your own', also: 'preset', when: loaded, on: (st) => st.presetId === u.id, run: (st) => st.applyPreset(u.id) });
  }
  for (const p of PRESETS) {
    list.push({ group: 'Style', label: p.name, hint: p.spec, also: 'preset genre', when: loaded, on: (st) => st.presetId === p.id, run: (st) => st.applyPreset(p.id) });
  }
  const bridge = (window as any).jmaster;
  if (bridge?.readFileByPath) {
    for (const r of s.recentFiles) {
      list.push({
        // Two files can share a name: the folder tells them apart.
        group: 'Open again', label: r.name, id: r.path, hint: folderName(r.path), also: 'recent',
        run: (st) => { bridge.allowPath?.(r.path); void st.loadFile(bridge.readFileByPath(r.path), r.name, r.path); },
      });
    }
  }
  return list.filter((c) => !c.when || c.when(s));
}

/** How near a row comes to one word, 0 the nearest; -1 when the word isn't in it. Its name counts most and the first of its other names, then the rest of those, then its hint. */
function nearness(c: Command, w: string): number {
  const label = c.label.toLowerCase();
  const at = label.indexOf(w);
  if (at === 0) return 0;
  if (at > 0) return /\W/.test(label[at - 1]) ? 1 : 3;
  const also = (c.also ?? '').toLowerCase();
  const start = also.search(new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (start >= 0) return start === 0 ? 0.5 : 2 + Math.min(0.9, start / 250);
  if (`${c.group} ${c.hint ?? ''}`.toLowerCase().includes(w)) return 5;
  return also.includes(w) ? 6 : -1;
}

/** Words people put around the one they mean. */
const FILLERS = new Set('a an and are be can do enough for get give how i in is it its make me my need not of on please so that the this to too turn very want with'.split(' '));
/** "warmer" is looked for as warm as well, "punchier" as punchy, "singing" as sing. */
const stemOf = (w: string): string => {
  const stem = w.replace(/i(er|est)$/, 'y').replace(/(ing|er|est|ed|es|s)$/, '');
  return stem.length >= 3 ? stem : w;
};

/** The rows that have the most of the words typed in them, the nearest first. All of them when nothing is typed. */
export function search(all: readonly Command[], query: string): readonly Command[] {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (typed.length === 0) return all;
  const meant = typed.filter((w) => !FILLERS.has(w));
  const words = meant.length > 0 ? meant : typed;
  const rows = all.map((c, i) => {
    let hits = 0, far = 0;
    for (const w of words) {
      const stem = stemOf(w), asTyped = nearness(c, w), asStem = stem === w ? -1 : nearness(c, stem);
      const near = asStem < 0 ? asTyped : asTyped < 0 ? asStem + 1 : Math.min(asTyped, asStem + 1);
      if (near >= 0) { hits++; far += near; }
    }
    return { c, i, hits, far };
  });
  const most = Math.max(0, ...rows.map((r) => r.hits));
  return most === 0 ? [] : rows.filter((r) => r.hits === most).sort((x, y) => x.far - y.far || x.i - y.i).map((r) => r.c);
}
