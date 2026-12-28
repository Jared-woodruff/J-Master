// How an album fits together: where each song lands, what lies between two
// of them, where every track starts on the disc, and the samples where one
// song is laid over the next. Pure: numbers and buffers in, numbers and
// buffers out. The sheet draws the plan, the assembler carries it out.
import { TruePeakEnvelope } from '../audio/dsp/limiter';
import { dbToLin } from '../audio/dsp/params';
import { quantizeStereo, type DitherKind } from '../audio/flac';
import { CD_FRAME_SAMPLES, CD_MIN_TRACK_SEC } from '../state/files';

// ── levels ────────────────────────────────────────────────────────────────

/** Every song on the target, or the loudest on it and the others as far under it as they are now. */
export type LevelMode = 'target' | 'record';

/**
 * The furthest a song is left under the loudest one, dB. A ballad belongs
 * under the single, but how loud a file came out is only partly the song:
 * the rest is whatever made it, and two files 12 dB apart are an accident,
 * not an intention. Six still reads as "the quiet one"; any further down
 * the listener reaches for the volume, and gets the next song full in the
 * face for it.
 */
export const RECORD_RANGE_DB = 6;

/** What a hand can add to one song's level, dB: room to tuck a song in, less to push one out. */
export const TRIM_MIN_DB = -6;
export const TRIM_MAX_DB = 3;
export const TRIM_STEP_DB = 0.5;

/** The loudness the console itself can ask for, LUFS. */
export const TARGET_MIN_LUFS = -24;
export const TARGET_MAX_LUFS = -6;

/** A trim from the sheet or a file: on the half-dB grid and in range, zero for anything else. */
export function cleanTrim(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const db = Math.round(raw / TRIM_STEP_DB) * TRIM_STEP_DB;
  // (+ 0: a small cut rounds to zero, not to minus zero.)
  return Math.max(TRIM_MIN_DB, Math.min(TRIM_MAX_DB, db)) + 0;
}

export interface LevelTrack {
  /** How loud the song is as it comes in, LUFS; undefined until it has been measured. */
  lufs?: number;
  trimDb?: number;
  /** A target its own preset gives it. The record's levels overrule it. */
  ownTarget?: number;
  /** A file nobody can read: it holds nothing up. */
  unreadable?: boolean;
}

const landing = (lufs: number, trimDb: number): number =>
  +Math.max(TARGET_MIN_LUFS, Math.min(TARGET_MAX_LUFS, lufs + trimDb)).toFixed(2);

/**
 * Where each song is set to land, LUFS; null while that can't be said. In
 * 'record' one song nobody has measured leaves every other open: it may
 * turn out to be the loudest.
 */
export function planLevels(mode: LevelMode, target: number, tracks: LevelTrack[]): (number | null)[] {
  if (mode === 'target') return tracks.map((t) => landing(t.ownTarget ?? target, t.trimDb ?? 0));
  if (tracks.some((t) => t.lufs === undefined && !t.unreadable)) return tracks.map(() => null);
  // Silence has no loudness to compare with.
  const heard = (lufs: number | undefined): lufs is number => lufs !== undefined && Number.isFinite(lufs) && lufs > -70;
  const loudest = Math.max(...tracks.map((t) => (heard(t.lufs) ? t.lufs : -Infinity)));
  return tracks.map((t) => {
    if (t.lufs === undefined) return null;
    // To a tenth, so what the sheet says is what the render is asked for.
    const under = heard(t.lufs) ? Math.min(RECORD_RANGE_DB, Math.round((loudest - t.lufs) * 10) / 10) : 0;
    return landing(target - under, t.trimDb ?? 0);
  });
}

// ── joins ─────────────────────────────────────────────────────────────────

export type JoinKind = 'gap' | 'fade';

/** What lies between two songs: seconds of silence, or seconds of both at once. */
export interface AlbumJoin { kind: JoinKind; sec: number }

export const GAP_MAX_SEC = 5;
export const FADE_MIN_SEC = 0.5;
export const FADE_MAX_SEC = 12;

const tenth = (sec: number) => +sec.toFixed(1);
export const cleanGap = (sec: number): number => tenth(Math.max(0, Math.min(GAP_MAX_SEC, sec)));
export const cleanFade = (sec: number): number => tenth(Math.max(FADE_MIN_SEC, Math.min(FADE_MAX_SEC, sec)));

/** A join from the sheet or a file, or undefined for anything that isn't one. */
export function cleanJoin(raw: unknown): AlbumJoin | undefined {
  const j = raw as { kind?: unknown; sec?: unknown } | null | undefined;
  if (!j || typeof j !== 'object' || typeof j.sec !== 'number' || !Number.isFinite(j.sec)) return undefined;
  if (j.kind === 'gap') return { kind: 'gap', sec: cleanGap(j.sec) };
  if (j.kind === 'fade') return { kind: 'fade', sec: cleanFade(j.sec) };
  return undefined;
}

/** Seconds a song always keeps to itself between a crossfade in and a crossfade out. */
const ALONE_SEC = 2;
/** Both ends of a track land on a CD frame: half a frame each way, and some. */
const FRAME_SLACK_SEC = 0.05;

/**
 * The longest crossfade a song this long can take part in, at either end.
 * Its track on the disc runs from the middle of one crossfade to the middle
 * of the next, and a disc has no track under four seconds.
 */
export function fadeRoomSec(keptSec: number): number {
  return Math.min(FADE_MAX_SEC, (keptSec - ALONE_SEC) / 2, keptSec - CD_MIN_TRACK_SEC - FRAME_SLACK_SEC);
}

export interface PlannedJoin extends AlbumJoin {
  /** Set for this join alone. */
  own: boolean;
  /** Seconds that were asked for (`sec` is what there is room for). */
  askedSec: number;
  /** A crossfade its songs are too short for: cut to what fits, or none, and they meet without a gap. */
  short: 'cut' | 'none' | null;
}

function planJoin(want: AlbumJoin, own: boolean, before: number | undefined, after: number | undefined): PlannedJoin {
  if (want.kind === 'gap') return { ...want, own, askedSec: want.sec, short: null };
  const room = Math.min(
    before === undefined ? FADE_MAX_SEC : fadeRoomSec(before),
    after === undefined ? FADE_MAX_SEC : fadeRoomSec(after),
  );
  if (want.sec <= room) return { ...want, own, askedSec: want.sec, short: null };
  if (room < FADE_MIN_SEC) return { kind: 'gap', sec: 0, own, askedSec: want.sec, short: 'none' };
  return { kind: 'fade', sec: Math.floor(room * 10) / 10, own, askedSec: want.sec, short: 'cut' };
}

// ── the whole album ───────────────────────────────────────────────────────

export interface AlbumTrack extends LevelTrack {
  /** How long it runs once its trims are taken; undefined until its length is known. */
  keptSec?: number;
  /** How it goes into the song after it, where that was set for it alone. */
  join?: AlbumJoin;
}

export interface AlbumSettings {
  levels: LevelMode;
  /** The console's target, LUFS. */
  target: number;
  /** What every join is that has nothing of its own. */
  join: JoinKind;
  gapSec: number;
  fadeSec: number;
}

export interface AlbumPlan {
  lands: (number | null)[];
  /** The join after each track; one fewer than there are tracks. */
  joins: PlannedJoin[];
  /** Where each song is first heard, seconds into the disc. */
  starts: number[];
  /** As far as it has been measured. */
  runtimeSec: number;
  /** Songs still to be measured. */
  waiting: number;
}

export function planAlbum(tracks: AlbumTrack[], set: AlbumSettings): AlbumPlan {
  const joins: PlannedJoin[] = [];
  const starts: number[] = [];
  let at = 0;
  tracks.forEach((t, i) => {
    starts.push(at);
    at += t.keptSec ?? 0;
    if (i === tracks.length - 1) return;
    const next = tracks[i + 1];
    const join = planJoin(
      t.join ?? { kind: set.join, sec: set.join === 'gap' ? set.gapSec : set.fadeSec }, !!t.join, t.keptSec, next.keptSec,
    );
    joins.push(join);
    if (join.kind === 'gap') at += join.sec;
    // Two songs of unknown length share seconds nobody has counted yet.
    else if (t.keptSec !== undefined && next.keptSec !== undefined) at -= join.sec;
  });
  return {
    lands: planLevels(set.levels, set.target, tracks),
    joins, starts, runtimeSec: at,
    waiting: tracks.filter((t) => !t.unreadable && (t.lufs === undefined || t.keptSec === undefined)).length,
  };
}

/** The frame a crossfaded track starts on: halfway through, where the ear hands over. */
export const fadeIndexFrame = (startSample: number, sharedSamples: number): number =>
  Math.round((startSample + sharedSamples / 2) / CD_FRAME_SAMPLES);

// ── the samples ───────────────────────────────────────────────────────────

/** A 32-bit float master, as the exporter writes one. */
export function readFloatWav(data: ArrayBuffer): { L: Float32Array; R: Float32Array } {
  const v = new DataView(data);
  // Format 3 (float), eight bytes a frame, samples from byte 58 (see encodeWavFloat).
  if (data.byteLength < 58 || v.getUint16(20, true) !== 3 || v.getUint16(32, true) !== 8 || v.getUint32(50, false) !== 0x64617461) {
    throw new Error('its master isn’t 32-bit float audio');
  }
  const n = Math.floor(Math.min(v.getUint32(54, true), data.byteLength - 58) / 8);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0, o = 58; i < n; i++, o += 8) {
    L[i] = v.getFloat32(o, true);
    R[i] = v.getFloat32(o + 4, true);
  }
  return { L, R };
}

/** What the true-peak filter has to see on both sides of the overlap. */
const EDGE = 64;
/** How far ahead of a peak the overlap starts to give way, and how long it takes to come back: 0.2 s at 44.1 kHz. */
const EASE = 8820;

/** The end of a song, kept back until the next one is there to lay over it. */
interface Tail {
  /** `lead` samples that are on the disc already, then the ones to share. */
  L: Float32Array;
  R: Float32Array;
  lead: number;
  shared: number;
  ceilingDb: number;
}

/** Sliding minimum over `half` samples each way. */
function minAround(x: Float32Array, half: number): Float32Array {
  const n = x.length;
  const out = new Float32Array(n);
  const q = new Int32Array(n);
  let head = 0, end = 0, next = 0;
  for (let i = 0; i < n; i++) {
    for (; next < n && next <= i + half; next++) {
      while (end > head && x[q[end - 1]] >= x[next]) end--;
      q[end++] = next;
    }
    while (q[head] < i - half) head++;
    out[i] = x[q[head]];
  }
  return out;
}

/** The average over `half` samples each way; past either end the value there goes on. */
function meanAround(x: Float32Array, half: number): Float32Array {
  const n = x.length;
  const out = new Float32Array(n);
  const at = (i: number) => x[i < 0 ? 0 : i >= n ? n - 1 : i];
  let sum = 0;
  for (let i = -half; i <= half; i++) sum += at(i);
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * half + 1);
    sum += at(i + half + 1) - at(i - half);
  }
  return out;
}

/**
 * Lays the start of a song over the end of the one before it, in place,
 * and returns how far the overlap had to come down, dB. The two fade at
 * equal power, which holds the level of songs that have nothing to do with
 * each other. Their peaks can still land on top of one another, up to 3 dB
 * past the ceiling each was mastered to: there the pair gives way, slowly
 * enough to pass for part of the fade, and only as far as it must.
 */
function layOver(tail: Tail, L: Float32Array, R: Float32Array, ceilingDb: number): number {
  const { shared, lead } = tail;
  const trail = Math.min(EDGE, L.length - shared);
  const mixL = new Float32Array(lead + shared + trail);
  const mixR = new Float32Array(mixL.length);
  mixL.set(tail.L.subarray(0, lead));
  mixR.set(tail.R.subarray(0, lead));
  mixL.set(L.subarray(shared, shared + trail), lead + shared);
  mixR.set(R.subarray(shared, shared + trail), lead + shared);
  for (let i = 0; i < shared; i++) {
    const a = ((i + 0.5) / shared) * (Math.PI / 2);
    const out = Math.cos(a), into = Math.sin(a);
    mixL[lead + i] = tail.L[lead + i] * out + L[i] * into;
    mixR[lead + i] = tail.R[lead + i] * out + R[i] * into;
  }

  // What each sample would need to stay under the ceiling, the curve to its
  // neighbours included (the envelope answers 24 samples late).
  const ceiling = dbToLin(ceilingDb);
  const peaks = new TruePeakEnvelope(mixL, mixR, mixL.length + 24);
  // With room at both ends for the gain to come and go in.
  const need = new Float32Array(shared + 2 * EASE).fill(1);
  let over = false;
  for (let i = -1; i < shared; i++) {
    const at = lead + i + 24;
    if (peaks.boundAt(at) <= ceiling) continue;
    const peak = peaks.exact(at);
    if (peak <= ceiling) continue;
    over = true;
    const g = ceiling / peak;
    if (i >= 0) need[EASE + i] = Math.min(need[EASE + i], g);
    if (i + 1 < shared) need[EASE + i + 1] = Math.min(need[EASE + i + 1], g);
  }

  let least = 1;
  if (over) {
    // Down before the peak, held through it, back up after it: a minimum
    // over the ease, then two averages that together span no more than it.
    const eased = meanAround(meanAround(minAround(need, EASE), EASE / 2), EASE / 2);
    for (let i = 0; i < shared; i++) {
      const a = ((i + 0.5) / shared) * (Math.PI / 2);
      // Two songs under the ceiling never sum past it by more than their two
      // gains do, so this much is always enough. It is nothing at either
      // end, which keeps the easing inside the overlap: the songs around it
      // play exactly as they were mastered.
      const g = Math.max(eased[EASE + i], 1 / (Math.cos(a) + Math.sin(a)));
      mixL[lead + i] *= g;
      mixR[lead + i] *= g;
      if (g < least) least = g;
    }
  }
  L.set(mixL.subarray(lead, lead + shared));
  R.set(mixR.subarray(lead, lead + shared));
  return -20 * Math.log10(least) + 0;
}

/**
 * Songs that run into each other, one after the other, as float masters at
 * the disc's rate. Each comes in whole and leaves without the end that the
 * next one will be laid over: that much is held back, and no more.
 */
export class SongChain {
  private tail: Tail | null = null;

  /** Samples the song before still holds for the next one. */
  get held(): number { return this.tail?.shared ?? 0; }

  /**
   * Adds a song (its buffers are written to) and returns what can go on the
   * disc now. `sharedNext`: the samples at its end that the song after it
   * will share. `pulledDb`: how far the overlap before it had to give way.
   */
  add(
    L: Float32Array, R: Float32Array, sharedNext: number, ceilingDb: number,
  ): { L: Float32Array; R: Float32Array; pulledDb: number } {
    const before = this.tail;
    if (this.held + sharedNext > L.length) throw new Error('it is too short to flow into the songs beside it');
    const pulledDb = before ? layOver(before, L, R, Math.max(before.ceilingDb, ceilingDb)) : 0;
    const end = L.length - sharedNext;
    const lead = Math.min(EDGE, end);
    this.tail = sharedNext > 0
      ? { L: L.slice(end - lead), R: R.slice(end - lead), lead, shared: sharedNext, ceilingDb }
      : null;
    return { L: L.subarray(0, end), R: R.subarray(0, end), pulledDb };
  }
}

/** Samples turned to 16 bits at a time: 4 MB of the disc, and a moment's work. */
const PIECE = 1 << 20;

/**
 * A float master as the disc's own samples, piece by piece: 16-bit stereo,
 * rounded once, after the mix, with the dither the exporter uses. (Every
 * processor the app runs on is little-endian, like the file.)
 */
export function* pcmPieces(L: Float32Array, R: Float32Array, dither: DitherKind): Generator<ArrayBuffer> {
  for (let from = 0; from < L.length; from += PIECE) {
    const { qL, qR } = quantizeStereo(L.subarray(from, from + PIECE), R.subarray(from, from + PIECE), 16, dither);
    const pcm = new Int16Array(qL.length * 2);
    for (let i = 0; i < qL.length; i++) {
      pcm[2 * i] = qL[i];
      pcm[2 * i + 1] = qR[i];
    }
    yield pcm.buffer;
  }
}

// ── the picture ───────────────────────────────────────────────────────────

export interface StripBar {
  /** Left and right edge, px. */
  x0: number;
  x1: number;
  /** Px at its start and its end that it shares with a neighbour. */
  inPx: number;
  outPx: number;
}

/** The least room a join takes, so that it can be seen on an album of forty minutes. */
const GAP_PX = 2;
const FADE_PX = 7;

/** The album laid out to scale across `width` px, one bar a track; joins take at least what the eye needs. */
export function stripBars(keptSec: (number | undefined)[], joins: Pick<AlbumJoin, 'kind' | 'sec'>[], width: number): StripBar[] {
  const n = keptSec.length;
  if (n === 0 || width <= 0) return [];
  // A song nobody has measured stands in at the length of the others.
  const known = keptSec.filter((s): s is number => s !== undefined && s > 0);
  const typical = known.length > 0 ? known.reduce((a, s) => a + s, 0) / known.length : 200;
  const secs = keptSec.map((s) => (s !== undefined && s > 0 ? s : typical));
  const total = secs.reduce((a, s) => a + s, 0);
  /** What a join adds to the width (a crossfade takes some away). */
  const joinPx = (i: number, perSec: number): number => {
    const j = joins[i];
    if (j.kind === 'gap') return Math.max(j.sec > 0 ? GAP_PX : 1, j.sec * perSec);
    return -Math.min(Math.max(FADE_PX, j.sec * perSec), 0.4 * Math.min(secs[i], secs[i + 1]) * perSec);
  };
  // The scale and the joins depend on one another; a few rounds settle both.
  let perSec = width / total;
  for (let round = 0; round < 8; round++) {
    let taken = 0;
    for (let i = 0; i < n - 1; i++) taken += joinPx(i, perSec);
    perSec = Math.max(0.1, width - taken) / total;
  }
  const bars: StripBar[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const x1 = x + secs[i] * perSec;
    const after = i < n - 1 ? joinPx(i, perSec) : 0;
    bars.push({ x0: x, x1, inPx: i > 0 ? bars[i - 1].outPx : 0, outPx: Math.max(0, -after) });
    x = x1 + after;
  }
  return bars;
}
