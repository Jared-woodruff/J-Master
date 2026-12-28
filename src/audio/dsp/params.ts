// The mastering console's parameter model, shared by UI, worklet and renderer.
import type { Rides } from './ride';

export type FadeCurve = 'linear' | 'smooth' | 'exp' | 'log';
export type MonitorMode = 'stereo' | 'mono' | 'side' | 'left' | 'right';
/** The peak clipper ahead of the limiter: out, or how much it leaves the limiter. */
export type ClipMode = 'off' | 'soft' | 'hard';
/** What an EQ band works on: both channels, the centre, or the sides. */
export type EqChannel = 'stereo' | 'mid' | 'side';
export type EqBandType = 'lowshelf' | 'peak' | 'highshelf' | 'highpass' | 'lowpass';
/**
 * A repair to the channels themselves, ahead of everything else: one side
 * copied to both (the other is dead), or the right side's polarity turned
 * (one side came inverted).
 */
export type SourceFix = 'none' | 'left' | 'right' | 'flip';

/** Fixed centres for the reference-match correction EQ. */
export const MATCH_EQ_CENTERS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export interface AdvEqBand {
  on: boolean;
  type: EqBandType;
  freq: number;
  /** Shelves and bells; a high-pass or low-pass has no gain. */
  gainDb: number;
  q: number;
  /** Absent in projects saved before 3.0: both channels. */
  ch?: EqChannel;
}

/** True when the band changes the sound: a cut filter that is on, or a gain that isn't zero. */
export function eqBandActive(b: AdvEqBand | undefined): boolean {
  if (!b || !b.on) return false;
  return b.type === 'highpass' || b.type === 'lowpass' || Math.abs(b.gainDb) >= 0.05;
}

export function defaultAdvEq(): AdvEqBand[] {
  return [
    { on: true, type: 'lowshelf', freq: 90, gainDb: 0, q: 0.8 },
    { on: true, type: 'peak', freq: 250, gainDb: 0, q: 1.0 },
    { on: true, type: 'peak', freq: 800, gainDb: 0, q: 1.0 },
    { on: true, type: 'peak', freq: 2500, gainDb: 0, q: 1.0 },
    { on: true, type: 'peak', freq: 6000, gainDb: 0, q: 1.0 },
    { on: true, type: 'highshelf', freq: 12000, gainDb: 0, q: 0.8 },
  ];
}

export interface ChainParams {
  /** Spectral tilt, -1 (warm) .. +1 (bright). ±4.5 dB pivot ~700 Hz. */
  tone: number;
  /** Mid contour, -1 (scooped/deep) .. +1 (forward/present). */
  shape: number;
  /** High-shelf sheen at 13 kHz, 0..1 → 0..+6 dB. */
  air: number;
  /** Dynamic high-band tamer (de-harsh), 0..1 → up to -6 dB at ~6.5 kHz. */
  smooth: number;
  /** Harmonic saturation drive, 0..1. Tape/tube colour, oversampled. */
  character: number;
  /** Glue compression amount, 0..1. */
  density: number;
  /** Transient contour, -1 (soft) .. +1 (punch). */
  impact: number;
  /** Stereo width, 0 (mono) .. 2 (super). 1 = unity. Bass stays anchored. */
  width: number;
  /** L/R balance trim in dB, -3..+3. Positive shifts the image right. */
  balanceDb: number;
  /** Collapse side content below 140 Hz to mono at any width setting. */
  bassMono: boolean;
  /** Channel repair applied to the source before the chain. */
  sourceFix: SourceFix;
  /** Reference-match correction gains at MATCH_EQ_CENTERS; empty = off. */
  matchEqGains: number[];
  /** Stem-lane trims in dB, -3..+3 each. */
  stemBassDb: number;
  stemDrumsDb: number;
  stemVocalDb: number;
  stemAirDb: number;
  /** Advanced 6-band parametric EQ. */
  advEq: AdvEqBand[];
  /**
   * Rebuild the top end: the band above `airRestoreHz` (where a
   * band-limited source stops), made from the octave below it. 0 = off.
   */
  airRestore: number;
  airRestoreHz: number;
  /**
   * Remove shimmer: how much of the source's flicker is taken away before
   * anything else, 0..1. The chain itself knows nothing of it: it is part of
   * what goes in (audio/layers.ts).
   */
  deshimmer: number;
  /** The stems' faders and what was recorded on top, as gains by layer; null: the source as it is. Also part of what goes in. */
  mix: { base: number; gains: Record<string, number> } | null;
  /** Peak clipper ahead of the limiter. */
  clipMode: ClipMode;

  /** Loudness target in LUFS (integrated). */
  targetLufs: number;
  /** True-peak ceiling in dBTP. */
  ceilingDb: number;

  /** Gain applied before the chain so the source sits at nominal -18 LUFS. */
  stagingGainDb: number;
  /** Gain applied before the limiter. Preview: calibrated estimate. Export: exact. */
  outputGainDb: number;
  /** Output gain used in REF (bypass) mode so the compare is loudness-matched. */
  refOutputGainDb: number;

  fadeInSec: number;
  fadeOutSec: number;
  fadeInCurve: FadeCurve;
  fadeOutCurve: FadeCurve;
  /** Full song length in seconds (for fade-out placement). */
  songLengthSec: number;
  /**
   * Top and tail: the part of the song that is kept, in seconds of the
   * source. Outside it the chain is silent, the fades run inside it, and an
   * export leaves the rest out. 0 = that end is not trimmed.
   */
  trimStartSec: number;
  trimEndSec: number;

  /** Changes over time: how the sliders (and the volume) move along the song, on top of where they stand. */
  rides: Rides;
  /** The LEVEL fader while a pass holds it, in dB (preview only: a finished pass is in `rides`). */
  levelDb: number;

  /** Reference mode: loudness-matched bypass of all processing. */
  bypass: boolean;
  /** Monitor only what the limiter is removing (preview only, never export). */
  limiterDelta: boolean;
  /** Monitor only what removing the shimmer takes away (preview only, never export). */
  shimmerSolo: boolean;
  /** Monitor these lanes of the desk alone, in place of `mix` (preview only, never export). */
  soloMix: ChainParams['mix'];
  /** Monitor matrix, applied by the worklet AFTER the chain (preview only,
      never export): mono fold-down, side solo, or single channel. */
  monitor: MonitorMode;
  /** Playback-only gain the worklet applies after metering, to hear the
      master at a streaming platform's normalized level (0 = off). */
  monitorGainDb: number;

  /** Metronome click (preview only, mixed in post-metering by the worklet). */
  metronome: boolean;
  /** Detected tempo for the click/grid; 0 = no grid known. */
  gridBpm: number;
  /** First-beat position in seconds for the click/grid. */
  gridFirstBeatSec: number;
}

export const NOMINAL_LUFS = -18;

/**
 * Gain that stages a source at the nominal level. A source too quiet (or
 * too short) to measure reads -70 LUFS, which is no loudness at all: it
 * stays at unity rather than taking +52 dB.
 */
export function stagingGainDbFor(sourceLufs: number): number {
  return sourceLufs > -70 ? NOMINAL_LUFS - sourceLufs : 0;
}

export function defaultParams(): ChainParams {
  return {
    tone: 0,
    shape: 0,
    air: 0,
    smooth: 0,
    character: 0,
    density: 0,
    impact: 0,
    width: 1,
    balanceDb: 0,
    bassMono: false,
    sourceFix: 'none',
    matchEqGains: [],
    stemBassDb: 0,
    stemDrumsDb: 0,
    stemVocalDb: 0,
    stemAirDb: 0,
    advEq: defaultAdvEq(),
    airRestore: 0,
    airRestoreHz: 16000,
    deshimmer: 0,
    mix: null,
    clipMode: 'off',
    targetLufs: -14,
    ceilingDb: -1.0,
    stagingGainDb: 0,
    outputGainDb: -14 - NOMINAL_LUFS,
    refOutputGainDb: -14 - NOMINAL_LUFS,
    fadeInSec: 0,
    fadeOutSec: 0,
    fadeInCurve: 'smooth',
    fadeOutCurve: 'smooth',
    songLengthSec: 0,
    trimStartSec: 0,
    trimEndSec: 0,
    rides: {},
    levelDb: 0,
    bypass: false,
    limiterDelta: false,
    shimmerSolo: false,
    soloMix: null,
    monitor: 'stereo',
    monitorGainDb: 0,
    metronome: false,
    gridBpm: 0,
    gridFirstBeatSec: 0,
  };
}

export interface MacroValues {
  tone: number;
  shape: number;
  air: number;
  smooth: number;
  character: number;
  density: number;
  impact: number;
  width: number;
}

/** Where each knob starts and ends. */
export const MACRO_RANGE: Record<keyof MacroValues, [number, number]> = {
  tone: [-1, 1], shape: [-1, 1], air: [0, 1], smooth: [0, 1],
  character: [0, 1], density: [0, 1], impact: [-1, 1], width: [0, 2],
};

export interface GenrePreset {
  id: string;
  /** Uppercase display name. */
  name: string;
  /** Mono spec line shown under the name. */
  spec: string;
  macros: MacroValues;
  targetLufs: number;
  ceilingDb: number;
  /** The genre tag, where it isn't the style's own name. */
  genre?: string;
}

export const PRESETS: GenrePreset[] = [
  {
    id: 'flat', name: 'Neutral', spec: 'Only the loudness changes',
    macros: { tone: 0, shape: 0, air: 0, smooth: 0, character: 0, density: 0, impact: 0, width: 1 },
    targetLufs: -14, ceilingDb: -1,
  },
  {
    id: 'rock', name: 'Rock', spec: 'Gritty, guitars up front',
    macros: { tone: 0.15, shape: 0.3, air: 0.35, smooth: 0.2, character: 0.45, density: 0.5, impact: 0.35, width: 1.15 },
    targetLufs: -11.5, ceilingDb: -1,
  },
  {
    id: 'metal', name: 'Metal', spec: 'Heavy, biting, hard hits',
    macros: { tone: 0.2, shape: -0.4, air: 0.4, smooth: 0.35, character: 0.55, density: 0.6, impact: 0.45, width: 1.1 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'rap', name: 'Rap', spec: 'Deep bass, clear voice',
    macros: { tone: -0.1, shape: 0.25, air: 0.3, smooth: 0.25, character: 0.35, density: 0.55, impact: 0.6, width: 1.0 },
    targetLufs: -10.5, ceilingDb: -1,
  },
  {
    id: 'lofi', name: 'Lo-fi', spec: 'Soft, like an old tape', genre: 'Lofi',
    macros: { tone: -0.45, shape: -0.2, air: 0.05, smooth: 0.15, character: 0.7, density: 0.65, impact: -0.3, width: 0.9 },
    targetLufs: -14, ceilingDb: -1,
  },
  {
    id: 'hiphop', name: 'Hip-Hop', spec: 'Big bass and punch',
    macros: { tone: -0.15, shape: 0.15, air: 0.25, smooth: 0.25, character: 0.4, density: 0.5, impact: 0.5, width: 1.05 },
    targetLufs: -11, ceilingDb: -1,
  },
  {
    id: 'electronic', name: 'Electronic', spec: 'Wide, clean, driving',
    macros: { tone: 0.1, shape: -0.15, air: 0.45, smooth: 0.3, character: 0.3, density: 0.55, impact: 0.5, width: 1.3 },
    targetLufs: -10, ceilingDb: -1,
  },
  {
    id: 'trance', name: 'Trance', spec: 'Bright, wide, pulsing',
    macros: { tone: 0.15, shape: -0.1, air: 0.5, smooth: 0.3, character: 0.25, density: 0.6, impact: 0.45, width: 1.35 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'synthwave', name: 'Synthwave', spec: 'Hazy, warm, very wide',
    macros: { tone: -0.05, shape: -0.25, air: 0.4, smooth: 0.2, character: 0.5, density: 0.55, impact: 0.3, width: 1.4 },
    targetLufs: -11, ceilingDb: -1,
  },
  {
    id: 'country', name: 'Country', spec: 'Open and natural',
    macros: { tone: 0.05, shape: 0.2, air: 0.3, smooth: 0.15, character: 0.3, density: 0.4, impact: 0.25, width: 1.05 },
    targetLufs: -12.5, ceilingDb: -1,
  },
  {
    id: 'southernrock', name: 'Southern Rock', spec: 'Warm and gritty',
    macros: { tone: -0.1, shape: 0.25, air: 0.25, smooth: 0.2, character: 0.5, density: 0.45, impact: 0.3, width: 1.1 },
    targetLufs: -11.5, ceilingDb: -1,
  },
  {
    id: 'indierock', name: 'Indie Rock', spec: 'Loose, like a live room',
    macros: { tone: 0.05, shape: 0.2, air: 0.3, smooth: 0.2, character: 0.4, density: 0.45, impact: 0.3, width: 1.1 },
    targetLufs: -12, ceilingDb: -1,
  },
  {
    id: 'punk', name: 'Punk', spec: 'Raw, fast, loud',
    macros: { tone: 0.2, shape: 0.35, air: 0.3, smooth: 0.25, character: 0.55, density: 0.55, impact: 0.4, width: 1.05 },
    targetLufs: -10.5, ceilingDb: -1,
  },
  {
    id: 'blues', name: 'Blues', spec: 'Warm and woody',
    macros: { tone: -0.15, shape: 0.15, air: 0.2, smooth: 0.15, character: 0.45, density: 0.4, impact: 0.25, width: 1.0 },
    targetLufs: -13, ceilingDb: -1,
  },
  {
    id: 'pop', name: 'Pop', spec: 'Glossy and tight',
    macros: { tone: 0.15, shape: 0.2, air: 0.45, smooth: 0.3, character: 0.25, density: 0.55, impact: 0.4, width: 1.2 },
    targetLufs: -10.5, ceilingDb: -1,
  },
  {
    id: 'kpop', name: 'K-Pop', spec: 'Polished, punchy, shiny',
    macros: { tone: 0.25, shape: 0.3, air: 0.55, smooth: 0.35, character: 0.3, density: 0.65, impact: 0.5, width: 1.3 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'hyperpop', name: 'Hyperpop', spec: 'Everything at full tilt',
    macros: { tone: 0.35, shape: 0.2, air: 0.6, smooth: 0.3, character: 0.5, density: 0.7, impact: 0.55, width: 1.45 },
    targetLufs: -8.5, ceilingDb: -0.8,
  },
  {
    id: 'rnb', name: 'R&B', spec: 'Silky, deep, relaxed', genre: 'R&B',
    macros: { tone: -0.1, shape: 0.1, air: 0.35, smooth: 0.35, character: 0.25, density: 0.45, impact: 0.3, width: 1.1 },
    targetLufs: -12, ceilingDb: -1,
  },
  {
    id: 'funk', name: 'Funk', spec: 'Snappy and full',
    macros: { tone: 0.05, shape: 0.25, air: 0.3, smooth: 0.2, character: 0.35, density: 0.5, impact: 0.45, width: 1.1 },
    targetLufs: -11.5, ceilingDb: -1,
  },
  {
    id: 'reggae', name: 'Reggae', spec: 'Round bass, laid back',
    macros: { tone: -0.2, shape: 0.05, air: 0.2, smooth: 0.2, character: 0.35, density: 0.45, impact: 0.3, width: 1.05 },
    targetLufs: -12.5, ceilingDb: -1,
  },
  {
    id: 'phonk', name: 'Phonk', spec: 'Dark, heavy, pounding',
    macros: { tone: -0.2, shape: -0.15, air: 0.2, smooth: 0.2, character: 0.6, density: 0.6, impact: 0.5, width: 1.1 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'house', name: 'House and EDM', spec: 'Pumping and bright', genre: 'House',
    macros: { tone: 0.1, shape: -0.1, air: 0.45, smooth: 0.3, character: 0.3, density: 0.6, impact: 0.5, width: 1.3 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'techno', name: 'Techno', spec: 'Dark, driving, mechanical',
    macros: { tone: -0.05, shape: -0.2, air: 0.3, smooth: 0.25, character: 0.4, density: 0.6, impact: 0.45, width: 1.25 },
    targetLufs: -10, ceilingDb: -1,
  },
  {
    id: 'dubstep', name: 'Dubstep and bass', spec: 'Deep bass, big drops', genre: 'Dubstep',
    macros: { tone: -0.1, shape: -0.25, air: 0.35, smooth: 0.3, character: 0.45, density: 0.6, impact: 0.55, width: 1.2 },
    targetLufs: -9.5, ceilingDb: -1,
  },
  {
    id: 'dnb', name: 'Drum & Bass', spec: 'Fast, snappy, rolling', genre: 'Drum & Bass',
    macros: { tone: 0.05, shape: -0.1, air: 0.4, smooth: 0.3, character: 0.35, density: 0.55, impact: 0.6, width: 1.15 },
    targetLufs: -10, ceilingDb: -1,
  },
  {
    id: 'ambient', name: 'Ambient', spec: 'Spacious, soft, wide',
    macros: { tone: -0.05, shape: -0.15, air: 0.4, smooth: 0.2, character: 0.15, density: 0.35, impact: -0.2, width: 1.4 },
    targetLufs: -16, ceilingDb: -1,
  },
  {
    id: 'jazz', name: 'Jazz', spec: 'Airy, like in the room',
    macros: { tone: -0.1, shape: 0.05, air: 0.25, smooth: 0.15, character: 0.2, density: 0.3, impact: 0.15, width: 1.1 },
    targetLufs: -14, ceilingDb: -1,
  },
  {
    id: 'acoustic', name: 'Acoustic and folk', spec: 'Close and natural', genre: 'Acoustic',
    macros: { tone: 0, shape: 0.1, air: 0.3, smooth: 0.15, character: 0.15, density: 0.3, impact: 0.2, width: 1.05 },
    targetLufs: -14, ceilingDb: -1,
  },
  {
    id: 'cinematic', name: 'Cinematic', spec: 'Big, swelling, wide',
    macros: { tone: 0, shape: 0.1, air: 0.35, smooth: 0.2, character: 0.2, density: 0.4, impact: 0.35, width: 1.3 },
    targetLufs: -14, ceilingDb: -1,
  },
  {
    id: 'classical', name: 'Classical', spec: 'Quiet stays quiet',
    macros: { tone: 0, shape: 0, air: 0.15, smooth: 0.1, character: 0, density: 0.15, impact: 0, width: 1.05 },
    targetLufs: -18, ceilingDb: -1,
  },
];

export interface PlatformTarget {
  id: string;
  name: string;
  targetLufs: number;
  ceilingDb: number;
  /** It turns songs up or down to its own level, whatever they arrive at. */
  levels: boolean;
}

/** Where music goes, and how loud it is there. */
export const PLATFORMS: PlatformTarget[] = [
  { id: 'spotify', name: 'Spotify', targetLufs: -14, ceilingDb: -1, levels: true },
  { id: 'apple', name: 'Apple Music', targetLufs: -16, ceilingDb: -1, levels: true },
  { id: 'youtube', name: 'YouTube', targetLufs: -14, ceilingDb: -1, levels: true },
  { id: 'tidal', name: 'TIDAL', targetLufs: -14, ceilingDb: -1, levels: true },
  { id: 'amazon', name: 'Amazon Music', targetLufs: -14, ceilingDb: -2, levels: true },
  { id: 'deezer', name: 'Deezer', targetLufs: -15, ceilingDb: -1, levels: true },
  { id: 'soundcloud', name: 'SoundCloud', targetLufs: -14, ceilingDb: -1, levels: true },
  { id: 'club', name: 'Club or DJ set', targetLufs: -9, ceilingDb: -0.3, levels: false },
  { id: 'cd', name: 'CD', targetLufs: -9, ceilingDb: -0.3, levels: false },
];

/** The stretch of the song a trim keeps, in seconds: [start, end). */
export function keptRange(p: { trimStartSec: number; trimEndSec: number; songLengthSec: number }): [number, number] {
  const len = p.songLengthSec;
  const start = Math.max(0, Math.min(p.trimStartSec > 0 ? p.trimStartSec : 0, len));
  const end = p.trimEndSec > 0 ? Math.max(start, Math.min(p.trimEndSec, len)) : len;
  return [start, end];
}

export function dbToLin(db: number): number { return Math.pow(10, db / 20); }
export function linToDb(lin: number): number { return 20 * Math.log10(Math.max(lin, 1e-10)); }
