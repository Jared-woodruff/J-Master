// Offline worker: source analysis (LUFS / peaks / waveform buckets / the
// source checks), rate conversion, and the export render. The render
// (render/master.ts) runs the same MasterChain as the preview, then solves
// the loudness target: measure → gain → clip → limit.
import { MasterChain } from '../dsp/chain';
import { Biquad } from '../dsp/biquad';
import {
  measureIntegratedLufs,
  measureTruePeakDb,
  measureSamplePeakDb,
  computeLoudnessHops,
  gatedLoudnessFromHops,
  shortTermSeriesFromHops,
  loudnessRangeFromHops,
  loudnessMaxima,
} from '../dsp/loudness';
import { ChainParams, stagingGainDbFor } from '../dsp/params';
import { encodeAudio, effectiveBitDepth, effectiveRate, EncodeOptions, QuantCache } from '../encode';
import { renderMaster, keptAudio } from './master';
import { fft } from '../dsp/fft';
import { resample } from '../dsp/resample';
import { analyzeTempo, type TempoCurve } from '../analysis/tempo';
import { measureTrack } from '../analysis/measures';
import { analyzeSource, countClippedRuns, monoSign } from '../analysis/source-checks';
import { averageSpectrumDb } from '../analysis/average-spectrum';
import { repairDrift } from '../analysis/repair';
import { findShimmer, measureShimmer } from '../analysis/shimmer';
import { heardByShimmer, mixdown, mixFor, packLayer, SHIMMER, type Layer } from '../layers';
import { fitStems, laneWave, layAs, restWave, type Laid, type LaneWave, type StemFit } from '../analysis/stem-fit';
import { sitIn, type SitOptions } from '../dsp/sit';
import { STEM } from '../../lib/desk';

const BLOCK = 4096;

interface AnalyzeMsg {
  type: 'analyze';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  /** Legacy single-level bucket count (still honoured for small requests). */
  buckets: number;
  /** Flat tops counted on the file's own samples, before any conversion. */
  clippedRuns?: number;
  /** Optional request id, echoed back (used by the batch worker channel). */
  reqId?: number;
}

// Peak pyramid: base level at BASE_SPB samples per bucket, then ×8 mips.
const BASE_SPB = 128;
const MIP_FACTOR = 8;

interface RenderMsg {
  type: 'render';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  params: ChainParams;
  sourceLufs: number;
  encode: EncodeOptions;
  /** Companion formats, encoded from the same rendered buffers. */
  extras?: EncodeOptions[];
  reqId?: number;
}

interface CalibrateMsg {
  type: 'calibrate';
  seq: number;
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  params: ChainParams;
  sourceLufs: number;
  /** Where in the song the excerpt was taken from, in samples: its rides are read from there. */
  at?: number;
}

interface SpectrogramMsg {
  type: 'spectrogram';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
}

interface TempoMsg {
  type: 'tempo';
  /** A song that isn't the loaded one: its answer carries the request's number. */
  reqId?: number;
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
}

/** One channel, from the file's own rate to the engine's. */
interface ResampleMsg {
  type: 'resample';
  reqId: number;
  x: ArrayBuffer;
  inRate: number;
  outRate: number;
  /** The other channel of the pair, for the flat-top count (sent with one of the two requests). */
  pair?: ArrayBuffer;
}

/** Source cached in-worker so each preview costs only a params message. */
interface PrimeMsg {
  type: 'prime';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  sourceLufs: number;
}
let primedL: Float32Array | null = null;
let primedR: Float32Array | null = null;
let primedFs = 48000;
let primedLufs = -18;

function prime(msg: PrimeMsg): void {
  unprime();
  primedL = new Float32Array(msg.l);
  primedR = new Float32Array(msg.r);
  primedFs = msg.fs;
  primedLufs = msg.sourceLufs;
}

function unprime(): void {
  primedL = null;
  primedR = null;
  layers.clear();
  found = null;
  made = null;
}

// ── what goes into the chain: the primed song with what is laid over it ──
/** Stems and takes, by name (audio/layers.ts). */
const layers = new Map<string, Layer>();
/** The shimmer that is taken away, and from what: found once for the stems as they are set. */
let found: { from: string; layer: Layer } | null = null;
/** The last mix, and how loud it is: turning a knob of the chain changes neither. */
let made: { of: string; l: Float32Array; r: Float32Array; lufs: number } | null = null;

type OnProgress = (phase: string, pct: number) => void;

function layerChanged(id: string): void {
  made = null;
  if (JSON.parse(found?.from || 'null')?.gains?.[id] !== undefined) found = null;
}

function takenFrom(L: Float32Array, R: Float32Array, fs: number, onProgress?: OnProgress): Layer {
  const s = findShimmer(L, R, fs, onProgress && ((part) => onProgress('Removing the shimmer', part)));
  return packLayer(SHIMMER, s.l, s.r);
}

/** The shimmer found in the primed song. */
function shimmerFor(p: ChainParams, onProgress?: OnProgress): Layer {
  const under = heardByShimmer(p);
  const from = under ? JSON.stringify(under) : '';
  if (!found || found.from !== from) {
    const src = under ? mixdown(primedL!, primedR!, layers, under) : { l: primedL!, r: primedR! };
    found = { from, layer: takenFrom(src.l, src.r, primedFs, onProgress) };
  }
  return found.layer;
}

/** The primed song as these settings send it into the chain, and its loudness there. */
function input(p: ChainParams, onProgress?: OnProgress): { l: Float32Array; r: Float32Array; lufs: number } {
  const mix = mixFor(p);
  if (!mix) return { l: primedL!, r: primedR!, lufs: primedLufs };
  const of = JSON.stringify(mix);
  if (!made || made.of !== of) {
    const lay = new Map(layers);
    if (SHIMMER in mix.gains) lay.set(SHIMMER, shimmerFor(p, onProgress));
    const m = mixdown(primedL!, primedR!, lay, mix);
    made = { of, ...m, lufs: measureIntegratedLufs(m.l, m.r, primedFs) };
  }
  return made;
}

/** The find on its own, for the live preview to take away. */
interface ShimmerMsg { type: 'shimmer'; reqId: number; params: ChainParams }
/** The song as it goes into the chain (or a part of it), for a render somewhere else. */
interface MixdownMsg { type: 'mixdown'; reqId: number; params: ChainParams; from?: number; length?: number }

function answerShimmer(msg: ShimmerMsg): void {
  if (!primedL) throw new Error('no song to listen to');
  post({ type: 'shimmer', reqId: msg.reqId, layer: shimmerFor(msg.params, (phase, pct) => post({ type: 'progress', reqId: msg.reqId, phase, pct })) });
}

function answerMixdown(msg: MixdownMsg): void {
  if (!primedL) throw new Error('no song to mix');
  const m = input(msg.params, (phase, pct) => post({ type: 'progress', reqId: msg.reqId, phase, pct }));
  const from = msg.from ?? 0, to = msg.length === undefined ? m.l.length : from + msg.length;
  const l = m.l.slice(from, to), r = m.r.slice(from, to);
  post({ type: 'mixed', reqId: msg.reqId, l: l.buffer, r: r.buffer, lufs: m.lufs }, [l.buffer, r.buffer]);
}

/** Lays a song's stems over it, beside the ones that lie there already. */
interface FitMsg {
  type: 'fit-stems'; reqId: number; stems: Layer[];
  /** How each is known to lie (a project's stems): nothing is measured again. */
  as?: Laid[];
}
/** What the stems leave of the song, to draw. */
interface RestMsg { type: 'rest-wave'; reqId: number }
/** Makes a recording sit in the song. Needs nothing of the song but how loud it is. */
interface SitMsg { type: 'sit'; reqId: number; take: Layer; fs: number; options: SitOptions }

const placedStems = (): Layer[] => [...layers.values()].filter((l) => l.id.startsWith(STEM));
const waveBuffers = (w: LaneWave) => [w.mins.buffer, w.maxs.buffer] as ArrayBuffer[];

function answerFit(msg: FitMsg): void {
  if (!primedL || !primedR) throw new Error('no song to lay them over');
  const { as } = msg;
  const fit: StemFit = as
    ? { layers: msg.stems.map((s, i) => layAs(s, as[i])), laid: as, inSong: as.map(() => true), whole: as.map(() => false), lag: 0, alike: 1, restDb: 0 }
    : fitStems(primedL, primedR, msg.stems, placedStems(), primedFs);
  const waves = fit.layers.map((l) => laneWave(l));
  post({ type: 'stems-fitted', reqId: msg.reqId, fit, waves }, waves.flatMap(waveBuffers));
}

function answerRest(msg: RestMsg): void {
  if (!primedL || !primedR) throw new Error('no song to draw');
  const wave = restWave(primedL, primedR, placedStems());
  post({ type: 'rest-wave', reqId: msg.reqId, wave }, waveBuffers(wave));
}

function answerSit(msg: SitMsg): void {
  const { take } = msg;
  const side = (x: Int16Array): Float32Array => {
    const out = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = x[i] * take.scale;
    return out;
  };
  const l = side(take.l), r = take.r === take.l ? l : side(take.r);
  const sat = sitIn(l, r, msg.fs, msg.options);
  const layer = packLayer(take.id, sat.l, sat.r, take.at);
  const wave = laneWave(layer);
  post({ type: 'sat', reqId: msg.reqId, layer, wave, gainDb: sat.gainDb }, waveBuffers(wave));
}

/** Every request gets exactly one answer, or the engine waits for good. */
function answering(reqId: number | undefined, work: () => void): void {
  try { work(); } catch (err) {
    post({ type: 'render-error', reqId, message: String((err as Error)?.message ?? err) });
  }
}

interface PreviewMsg {
  type: 'preview';
  params: ChainParams;
  reqId?: number;
}

/** Peaks of the louder channel per bucket: what a waveform lane draws. */
function peaksOf(L: Float32Array, R: Float32Array, spb: number): { mins: Float32Array; maxs: Float32Array; rms: Float32Array } {
  const n = L.length;
  const buckets = Math.max(1, Math.ceil(n / spb));
  const mins = new Float32Array(buckets);
  const maxs = new Float32Array(buckets);
  const rms = new Float32Array(buckets);
  for (let b = 0; b < buckets; b++) {
    const s = b * spb;
    const e = Math.min(n, s + spb);
    let mn = 0, mx = 0, acc = 0;
    for (let i = s; i < e; i++) {
      const l = L[i], r = R[i];
      if (l < mn) mn = l;
      if (r < mn) mn = r;
      if (l > mx) mx = l;
      if (r > mx) mx = r;
      acc += l * l + r * r;
    }
    mins[b] = mn; maxs[b] = mx; rms[b] = Math.sqrt(acc / Math.max(1, 2 * (e - s)));
  }
  return { mins, maxs, rms };
}

/**
 * Processed-master preview: full chain + loudness solve + limiter, reduced to
 * one peaks level and a short-term loudness series, plus what the solve
 * found (the gain it settled on, whether the target was reached), which the
 * engine plays back so the live preview is driven exactly as the export.
 */
function preview(msg: PreviewMsg): void {
  if (!primedL || !primedR) {
    post({ type: 'previewed', reqId: msg.reqId, unprimed: true });
    return;
  }
  // Exactly the export's master (same stages, same loudness solve), so
  // the master that is shown is the one Export writes.
  const fs = primedFs;
  const src = input(msg.params);
  const m = renderMaster(src.l, src.r, fs, msg.params, src.lufs);
  const SPB = 512;
  const { mins, maxs, rms } = peaksOf(m.L, m.R, SPB);
  const outHops = computeLoudnessHops(m.L, m.R, fs);
  const stSeries = shortTermSeriesFromHops(outHops, 5);
  const averageDb = averageSpectrumDb(m.L, m.R);
  post(
    {
      type: 'previewed', reqId: msg.reqId, averageDb: averageDb.buffer,
      spb: SPB, mins: mins.buffer, maxs: maxs.buffer, rms: rms.buffer,
      stSeries: stSeries.buffer, stStepSec: 0.5,
      integrated: m.lufs,
      lra: loudnessRangeFromHops(outHops),
      truePeakDb: measureTruePeakDb(m.L, m.R),
      appliedGainDb: m.appliedGainDb,
      limiterMaxGrDb: m.limiterMaxGrDb,
      clipMaxGrDb: m.clipMaxGrDb,
      reached: m.reached,
      measured: m.measured,
      inputLufs: src.lufs,
    },
    [mins.buffer, maxs.buffer, rms.buffer, stSeries.buffer, averageDb.buffer],
  );
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as AnalyzeMsg | RenderMsg | CalibrateMsg | SpectrogramMsg | TempoMsg | PreviewMsg
    | ProfileMsg | PrimeMsg | RepairMsg | ResampleMsg | ShimmerMsg | MixdownMsg | FitMsg | RestMsg | SitMsg
    | { type: 'unprime' } | { type: 'layer'; layer: Layer } | { type: 'drop-layer'; id: string };
  if (msg.type === 'analyze') analyze(msg);
  else if (msg.type === 'render') {
    void render(msg).catch((err) => {
      post({ type: 'render-error', reqId: msg.reqId, message: String(err?.message ?? err) });
    });
  }
  else if (msg.type === 'calibrate') calibrate(msg);
  else if (msg.type === 'spectrogram') spectrogram(msg);
  else if (msg.type === 'tempo') tempo(msg);
  else if (msg.type === 'prime') prime(msg);
  else if (msg.type === 'unprime') unprime();
  else if (msg.type === 'layer') { layers.set(msg.layer.id, msg.layer); layerChanged(msg.layer.id); }
  else if (msg.type === 'drop-layer') { layers.delete(msg.id); layerChanged(msg.id); }
  else if (msg.type === 'preview') answering(msg.reqId, () => preview(msg));
  else if (msg.type === 'shimmer') answering(msg.reqId, () => answerShimmer(msg));
  else if (msg.type === 'mixdown') answering(msg.reqId, () => answerMixdown(msg));
  else if (msg.type === 'fit-stems') answering(msg.reqId, () => answerFit(msg));
  else if (msg.type === 'rest-wave') answering(msg.reqId, () => answerRest(msg));
  else if (msg.type === 'sit') answering(msg.reqId, () => answerSit(msg));
  else if (msg.type === 'profile') profile(msg);
  else if (msg.type === 'repair') repair(msg);
  else if (msg.type === 'resample') resampleChannel(msg);
};

// ── rate conversion on the way in ─────────────────────────────────────
function resampleChannel(msg: ResampleMsg): void {
  try {
    const x = new Float32Array(msg.x);
    // Flat tops only show on the file's own samples: count before converting.
    const clippedRuns = msg.pair ? countClippedRuns(x, new Float32Array(msg.pair)) : undefined;
    const y = resample(x, msg.inRate, msg.outRate);
    post({ type: 'resampled', reqId: msg.reqId, x: y.buffer, clippedRuns }, [y.buffer]);
  } catch (err) {
    post({ type: 'render-error', reqId: msg.reqId, message: String((err as Error)?.message ?? err) });
  }
}

// ── drift repair ──────────────────────────────────────────────────────
// The stretch itself lives in src/audio/analysis/repair.ts.
interface RepairMsg {
  type: 'repair';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  curve: TempoCurve;
  targetBpm: number;
}

function repair(msg: RepairMsg): void {
  // Like the tempo, every request gets exactly one answer.
  try {
    let last = -1;
    const out = repairDrift(new Float32Array(msg.l), new Float32Array(msg.r), msg.fs, msg.curve, msg.targetBpm, (pct) => {
      const q = Math.floor(pct * 100);
      if (q !== last) { last = q; post({ type: 'repair-progress', pct }); }
    });
    // Its analysis too, so the engine can put it in place in one step.
    const { result, transfer } = analysisOf(out.L, out.R, msg.fs);
    post({ type: 'repaired', l: out.L.buffer, r: out.R.buffer, analyzed: result }, [out.L.buffer, out.R.buffer, ...transfer]);
  } catch (err) {
    post({ type: 'repaired', failed: true, message: String(err) });
  }
}

// ── spectral profile (for Match a song and Master it for me) ──────────
const PROFILE_BANDS = 30;

interface ProfileMsg {
  type: 'profile';
  l: ArrayBuffer;
  r: ArrayBuffer;
  fs: number;
  reqId?: number;
}

function profile(msg: ProfileMsg): void {
  const L = new Float32Array(msg.l);
  const R = new Float32Array(msg.r);
  const fs = msg.fs;
  const n = L.length;
  const FFT = 2048;
  const HOP = 4096; // sparse hop — an average spectrum doesn't need overlap
  const cols = Math.max(1, Math.floor((n - FFT) / HOP) + 1);
  const sgn = monoSign(L, R);

  const win = new Float64Array(FFT);
  for (let i = 0; i < FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT - 1));
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  const binHz = fs / FFT;
  const lo = new Int32Array(PROFILE_BANDS);
  const hi = new Int32Array(PROFILE_BANDS);
  for (let b = 0; b < PROFILE_BANDS; b++) {
    const f0 = 20 * Math.pow(1000, b / PROFILE_BANDS);
    const f1 = 20 * Math.pow(1000, (b + 1) / PROFILE_BANDS);
    lo[b] = Math.max(1, Math.floor(f0 / binHz));
    hi[b] = Math.min(FFT / 2, Math.max(lo[b] + 1, Math.ceil(f1 / binHz)));
  }
  const acc = new Float64Array(PROFILE_BANDS);

  let sideE = 0, midE = 0;
  for (let i = 0; i < n; i++) {
    const m = 0.5 * (L[i] + R[i]);
    const s = 0.5 * (L[i] - R[i]);
    midE += m * m;
    sideE += s * s;
  }

  for (let c = 0; c < cols; c++) {
    const s = c * HOP;
    for (let i = 0; i < FFT; i++) {
      // A source shorter than one window reads as silence past its end.
      const k = s + i;
      re[i] = k < n ? 0.5 * (L[k] + sgn * R[k]) * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < PROFILE_BANDS; b++) {
      let e = 0;
      for (let k = lo[b]; k < hi[b]; k++) e += re[k] * re[k] + im[k] * im[k];
      acc[b] += e / (hi[b] - lo[b]); // per-bin density → comparable bands
    }
  }
  const bands = new Float32Array(PROFILE_BANDS);
  for (let b = 0; b < PROFILE_BANDS; b++) {
    bands[b] = 10 * Math.log10(acc[b] / cols + 1e-14);
  }
  const lufs = measureIntegratedLufs(L, R, fs);
  const sideRatioDb = midE > 0 ? 10 * Math.log10((sideE + 1e-12) / (midE + 1e-12)) : sideE > 0 ? 40 : -40;

  post(
    { type: 'profiled', reqId: msg.reqId, bands: bands.buffer, lufs, sideRatioDb },
    [bands.buffer],
  );
}

// ── tempo detection ───────────────────────────────────────────────────
// Global tempo, sections, and the tempo curve with drift live in
// src/audio/analysis/tempo.ts.
function tempo(msg: TempoMsg): void {
  const L = new Float32Array(msg.l);
  const R = new Float32Array(msg.r);
  // Every request gets exactly one answer: the engine pairs answers with
  // requests in order, so a missing one would hand the next track this one.
  try {
    post({ type: 'tempo', reqId: msg.reqId, ...analyzeTempo(L, R, msg.fs), measures: measureTrack(L, R, msg.fs) });
  } catch {
    post({ type: 'tempo', reqId: msg.reqId, failed: true, bpm: 0, firstBeatSec: 0, firstBarSec: 0, confidence: 0, sections: [], curve: null, beats: [], downbeat: 0, drift: null, measures: null });
  }
}

// ── spectrogram ───────────────────────────────────────────────────────
const SPEC_FFT = 2048;
const SPEC_HOP = 1024;
const SPEC_BANDS = 256;
const SPEC_DB_LO = -76;
const SPEC_DB_HI = -6;

function spectrogram(msg: SpectrogramMsg): void {
  const L = new Float32Array(msg.l);
  const R = new Float32Array(msg.r);
  const fs = msg.fs;
  const n = L.length;
  const cols = Math.max(1, Math.floor((n - SPEC_FFT) / SPEC_HOP) + 1);
  const out = new Uint8Array(cols * SPEC_BANDS);
  const sgn = monoSign(L, R);

  const win = new Float64Array(SPEC_FFT);
  for (let i = 0; i < SPEC_FFT; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SPEC_FFT - 1));
  }
  // Full-scale sine → |X| ≈ FFT/4 with Hann; normalize magnitudes to dBFS.
  const norm = 1 / (SPEC_FFT / 4);

  // Log-frequency band → FFT-bin ranges (20 Hz .. 20 kHz).
  const binHz = fs / SPEC_FFT;
  const lo = new Int32Array(SPEC_BANDS);
  const hi = new Int32Array(SPEC_BANDS);
  for (let b = 0; b < SPEC_BANDS; b++) {
    const f0 = 20 * Math.pow(1000, b / SPEC_BANDS);
    const f1 = 20 * Math.pow(1000, (b + 1) / SPEC_BANDS);
    lo[b] = Math.max(1, Math.floor(f0 / binHz));
    hi[b] = Math.min(SPEC_FFT / 2, Math.max(lo[b] + 1, Math.ceil(f1 / binHz)));
  }

  const re = new Float64Array(SPEC_FFT);
  const im = new Float64Array(SPEC_FFT);
  const dbSpan = SPEC_DB_HI - SPEC_DB_LO;

  for (let c = 0; c < cols; c++) {
    const s = c * SPEC_HOP;
    for (let i = 0; i < SPEC_FFT; i++) {
      const k = s + i;
      re[i] = k < n ? 0.5 * (L[k] + sgn * R[k]) * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const rowOff = c * SPEC_BANDS;
    for (let b = 0; b < SPEC_BANDS; b++) {
      let peak = 0;
      for (let k = lo[b]; k < hi[b]; k++) {
        const m = re[k] * re[k] + im[k] * im[k];
        if (m > peak) peak = m;
      }
      const db = 10 * Math.log10(peak * norm * norm + 1e-12);
      let v = ((db - SPEC_DB_LO) / dbSpan) * 255;
      if (v < 0) v = 0; else if (v > 255) v = 255;
      out[rowOff + b] = v;
    }
  }

  post({ type: 'spectrogram', cols, bands: SPEC_BANDS, data: out.buffer }, [out.buffer]);
}

/**
 * Preview-gain calibration: runs the chain core over a loud excerpt and
 * reports how much loudness the chain itself adds/removes. It is the quick
 * first estimate of the live gain; the full solve (the preview render)
 * replaces it with the exact figure a moment later.
 */
function calibrate(msg: CalibrateMsg): void {
  const L = new Float32Array(msg.l);
  const R = new Float32Array(msg.r);
  const fs = msg.fs;
  const n = L.length;

  const rawLufs = measureIntegratedLufs(L, R, fs);

  const params: ChainParams = { ...msg.params };
  params.stagingGainDb = stagingGainDbFor(msg.sourceLufs);
  params.outputGainDb = 0;
  params.fadeInSec = 0;
  params.fadeOutSec = 0;
  params.trimStartSec = 0;
  params.trimEndSec = 0;
  params.limiterDelta = false;
  params.bypass = false; // measures the chain, whatever the monitor is on
  // Volume over time moves this excerpt against the rest of the song: how loud
  // the whole comes out is for the full solve to say.
  if (params.rides?.level) params.rides = { ...params.rides, level: undefined };

  const chain = new MasterChain(fs, BLOCK, { limiter: false, clipper: false });
  chain.setParams(params);
  chain.snapParams();
  const lat = chain.latency;
  const wl = new Float32Array(n + lat), wr = new Float32Array(n + lat);
  wl.set(L); wr.set(R);
  for (let s = 0; s < n + lat; s += BLOCK) {
    chain.processBlock(wl, wr, s, Math.min(BLOCK, n + lat - s), (msg.at ?? 0) + s);
  }
  const processedLufs = measureIntegratedLufs(wl.subarray(lat), wr.subarray(lat), fs);
  // How the chain changed the excerpt's loudness beyond the staging gain
  // (nothing to compare when either side is below the gate).
  const chainDeltaDb = rawLufs > -70 && processedLufs > -70
    ? processedLufs - (rawLufs + params.stagingGainDb)
    : 0;
  post({ type: 'calibrated', seq: msg.seq, chainDeltaDb });
}

function post(data: any, transfer?: Transferable[]): void {
  (self as any).postMessage(data, transfer);
}

function analyze(msg: AnalyzeMsg): void {
  try {
    const { result, transfer } = analysisOf(new Float32Array(msg.l), new Float32Array(msg.r), msg.fs, msg.clippedRuns);
    post({ type: 'analyzed', reqId: msg.reqId, ...result }, transfer);
  } catch (err) {
    post({ type: 'analyzed', reqId: msg.reqId, failed: true, message: String((err as Error)?.message ?? err) });
  }
}

/**
 * A source's analysis: loudness, peaks, balance, the diagnosis
 * measurements, the source checks, the waveform pyramid and the loudness
 * lane (with the buffers to transfer). Reads the audio, never changes it.
 */
function analysisOf(
  L: Float32Array, R: Float32Array, fs: number, clippedRuns?: number,
): { result: Record<string, unknown>; transfer: Transferable[] } {
  const loudnessHops = computeLoudnessHops(L, R, fs);
  const lufs = gatedLoudnessFromHops(loudnessHops);
  const lra = loudnessRangeFromHops(loudnessHops);
  const { maxMomentary, maxShortTerm } = loudnessMaxima(loudnessHops);
  // Short-term loudness lane: one point per 0.5 s.
  const stSeries = shortTermSeriesFromHops(loudnessHops, 5);
  const truePeakDb = measureTruePeakDb(L, R);
  const samplePeakDb = measureSamplePeakDb(L, R);

  // Channel balance: L/R RMS difference in dB (positive = right louder).
  let sumL = 0, sumR = 0;
  for (let i = 0; i < L.length; i++) {
    sumL += L[i] * L[i];
    sumR += R[i] * R[i];
  }
  // One side with nothing on it is not a 0 dB balance: it is its own fault.
  const quiet = 1e-9 * Math.max(1, L.length);
  const deadChannel: 'left' | 'right' | null =
    sumL > quiet * 1e3 && sumR <= Math.max(quiet, sumL * 1e-6) ? 'right'
      : sumR > quiet * 1e3 && sumL <= Math.max(quiet, sumR * 1e-6) ? 'left' : null;
  const balanceOffsetDb =
    sumL > 0 && sumR > 0 && !deadChannel ? Math.max(-24, Math.min(24, 10 * Math.log10(sumR / sumL))) : 0;

  // ── source diagnostics (the AI-music pathology checks) ──────────────
  // 1. Bass placement: side-vs-mid energy below 140 Hz.
  const sideLp1 = new Biquad(); sideLp1.setLowpass(fs, 140, 0.707);
  const midLp1 = new Biquad(); midLp1.setLowpass(fs, 140, 0.707);
  // 2. HF texture: >4.5 kHz share of the programme (the fuller mono sum,
  //    so a source with one side inverted is still heard).
  const sgn = monoSign(L, R);
  const harshHp = new Biquad(); harshHp.setHighpass(fs, 4500, 0.707);
  let sideBassSum = 0, midBassSum = 0, hfSum = 0, monoSum = 0;
  // 3. Width stability: correlation per half-second window, energy-gated.
  const corrWin = Math.round(fs / 2);
  let wLr = 0, wLl = 0, wRr = 0, wCnt = 0;
  const corrs: { corr: number; energy: number }[] = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i], r = R[i];
    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r);
    const sb = sideLp1.process(side);
    const mb = midLp1.process(mid);
    sideBassSum += sb * sb;
    midBassSum += mb * mb;
    const mono = 0.5 * (l + sgn * r);
    const hf = harshHp.process(mono);
    hfSum += hf * hf;
    monoSum += mono * mono;
    wLr += l * r; wLl += l * l; wRr += r * r;
    if (++wCnt >= corrWin) {
      const energy = (wLl + wRr) / wCnt;
      if (energy > 1e-6) {
        corrs.push({ corr: wLr / Math.sqrt(wLl * wRr + 1e-12), energy });
      }
      wLr = 0; wLl = 0; wRr = 0; wCnt = 0;
    }
  }
  // No mid at all with bass in the side is the worst case, not a pass.
  const sideBassRelDb = midBassSum > 1e-12
    ? Math.max(-60, Math.min(60, 10 * Math.log10((sideBassSum + 1e-12) / (midBassSum + 1e-12))))
    : sideBassSum > 1e-12 ? 60 : -60;
  const harshRelDb = monoSum > 0 ? 10 * Math.log10((hfSum + 1e-12) / (monoSum + 1e-12)) : -60;
  let corrMean = 0, corrEnergyTotal = 0;
  const corrSorted = corrs.map((c) => c.corr).sort((a, b) => a - b);
  for (const c of corrs) { corrMean += c.corr * c.energy; corrEnergyTotal += c.energy; }
  corrMean = corrEnergyTotal > 0 ? corrMean / corrEnergyTotal : 1;
  const corrWorst = corrSorted.length > 0 ? corrSorted[Math.floor(corrSorted.length * 0.05)] : 1;
  const diagnostics = { sideBassRelDb, harshRelDb, corrMean, corrWorst, deadChannel };
  const checks = { ...analyzeSource(L, R, fs, clippedRuns), flicker: measureShimmer(L, R, fs) };

  // Peak pyramid. Base level: min/max of both channels and their RMS per
  // BASE_SPB samples (of the channels themselves, not their sum: a source
  // with one side inverted sums to nothing, and drew a blank waveform);
  // each mip aggregates MIP_FACTOR buckets of the previous level.
  const levels: { spb: number; mins: Float32Array; maxs: Float32Array; rms: Float32Array }[] = [];
  levels.push({ spb: BASE_SPB, ...peaksOf(L, R, BASE_SPB) });

  while (levels[levels.length - 1].mins.length > 2048) {
    const prev = levels[levels.length - 1];
    const count = Math.ceil(prev.mins.length / MIP_FACTOR);
    const mins = new Float32Array(count);
    const maxs = new Float32Array(count);
    const rms = new Float32Array(count);
    for (let b = 0; b < count; b++) {
      const s = b * MIP_FACTOR;
      const e = Math.min(prev.mins.length, s + MIP_FACTOR);
      let mn = 0, mx = 0, acc = 0;
      for (let i = s; i < e; i++) {
        if (prev.mins[i] < mn) mn = prev.mins[i];
        if (prev.maxs[i] > mx) mx = prev.maxs[i];
        acc += prev.rms[i] * prev.rms[i];
      }
      mins[b] = mn;
      maxs[b] = mx;
      rms[b] = Math.sqrt(acc / Math.max(1, e - s));
    }
    levels.push({ spb: prev.spb * MIP_FACTOR, mins, maxs, rms });
  }

  const transfer: Transferable[] = [];
  const levelsOut = levels.map((lv) => {
    transfer.push(lv.mins.buffer, lv.maxs.buffer, lv.rms.buffer);
    return { spb: lv.spb, mins: lv.mins.buffer, maxs: lv.maxs.buffer, rms: lv.rms.buffer };
  });
  transfer.push(stSeries.buffer);

  return {
    result: {
      lufs, lra, truePeakDb, samplePeakDb, balanceOffsetDb, maxMomentary, maxShortTerm,
      diagnostics, checks, levels: levelsOut, stSeries: stSeries.buffer, stStepSec: 0.5,
    },
    transfer,
  };
}

/** A waveform small enough to draw in a report: at most `width` min/max pairs. */
function thumbnail(L: Float32Array, R: Float32Array, width: number): { mins: number[]; maxs: number[] } {
  const spb = Math.max(1, Math.ceil(L.length / width));
  const p = peaksOf(L, R, spb);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { mins: Array.from(p.mins, round), maxs: Array.from(p.maxs, round) };
}

const writing = (format: string): string => `Writing the ${format === 'opus' ? 'Opus' : format.toUpperCase()}`;

async function render(msg: RenderMsg): Promise<void> {
  const fs = msg.fs;
  if (!Number.isFinite(msg.params.targetLufs) || !Number.isFinite(msg.params.ceilingDb)) {
    throw new Error('the loudness target is not a number');
  }
  const onProgress: OnProgress = (phase, pct) => post({ type: 'progress', reqId: msg.reqId, phase, pct });
  let l: Float32Array = new Float32Array(msg.l), r: Float32Array = new Float32Array(msg.r), lufs = msg.sourceLufs;
  // A song that isn't the loaded one brings no layers: only its flicker is taken out here.
  const mix = mixFor({ deshimmer: msg.params.deshimmer, mix: null });
  if (mix) {
    ({ l, r } = mixdown(l, r, new Map([[SHIMMER, takenFrom(l, r, fs, onProgress)]]), mix));
    lufs = measureIntegratedLufs(l, r, fs);
  }
  // The master is solved at the rate it is delivered at.
  const outRate = effectiveRate(msg.encode, fs);
  const master = renderMaster(l, r, fs, msg.params, lufs, { outRate, onProgress });
  // A trim's kept part is what gets written.
  const { L: outL, R: outR } = keptAudio(master);
  if (outL.length === 0) throw new Error('nothing is left between the start and the end');

  post({ type: 'progress', reqId: msg.reqId, phase: writing(msg.encode.format), pct: 0.9 });
  const truePeakDb = measureTruePeakDb(outL, outR);
  const samplePeakDb = measureSamplePeakDb(outL, outR);
  const hops = computeLoudnessHops(outL, outR, outRate);
  const integratedLufs = gatedLoudnessFromHops(hops);
  const maxima = loudnessMaxima(hops);
  const quant: QuantCache = new Map();
  const encoded = await encodeAudio(outL, outR, outRate, msg.encode, quant);

  // Companions: one loudness solve, several deliverables. Each encoder
  // reads the rendered buffers without modifying them, and the shared
  // quantization keeps a WAV and FLAC of one render bit-identical.
  const extras: { data: ArrayBuffer; ext: string; mime: string; format: string; bytes: number }[] = [];
  const wanted = msg.extras ?? [];
  for (let i = 0; i < wanted.length; i++) {
    post({
      type: 'progress', reqId: msg.reqId,
      phase: writing(wanted[i].format),
      pct: 0.9 + (0.08 * (i + 1)) / (wanted.length + 1),
    });
    const x = await encodeAudio(outL, outR, outRate, wanted[i], quant);
    extras.push({ data: x.data, ext: x.ext, mime: x.mime, format: wanted[i].format, bytes: x.data.byteLength });
  }

  const lossy = msg.encode.format === 'mp3' || msg.encode.format === 'opus';
  const stSeries = shortTermSeriesFromHops(hops, 5);
  post(
    {
      type: 'done',
      reqId: msg.reqId,
      wav: encoded.data,
      ext: encoded.ext,
      mime: encoded.mime,
      stats: {
        integratedLufs,
        truePeakDb,
        samplePeakDb,
        appliedGainDb: master.appliedGainDb,
        limiterMaxGrDb: master.limiterMaxGrDb,
        clipMaxGrDb: master.clipMaxGrDb,
        loudnessMeasured: master.measured,
        targetReached: master.reached,
        targetLufs: msg.params.targetLufs,
        ceilingDb: msg.params.ceilingDb,
        lra: loudnessRangeFromHops(hops),
        plr: integratedLufs > -70 ? truePeakDb - integratedLufs : 0,
        maxMomentary: maxima.maxMomentary,
        maxShortTerm: maxima.maxShortTerm,
        durationSec: outL.length / outRate,
        sampleRate: outRate,
        bitDepth: lossy ? 16 : effectiveBitDepth(msg.encode),
        dither: !lossy && effectiveBitDepth(msg.encode) === 16 ? msg.encode.dither ?? 'tpdf' : undefined,
        format: msg.encode.format,
        mp3Kbps: msg.encode.mp3Kbps,
        opusKbps: msg.encode.opusKbps,
        bytes: encoded.data.byteLength,
      },
      // What a report of this master draws.
      report: {
        wave: thumbnail(outL, outR, 900),
        lane: Array.from(stSeries, (v) => Math.round(v * 10) / 10),
        laneStepSec: 0.5,
      },
      extras,
    },
    [encoded.data, ...extras.map((x) => x.data)],
  );
}
