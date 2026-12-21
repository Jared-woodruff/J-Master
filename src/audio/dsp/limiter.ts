// Output stage — lookahead true-peak limiter.
// Detection runs on an 8x interpolation of the signal so inter-sample (true)
// peaks are caught. The gain computer is built so the gain is fully down
// when a peak reaches the output: the required gain is held over the
// lookahead (sliding minimum), released smoothly, then averaged over the
// lookahead, which turns every attack into a ramp that ends on the peak.
import { dbToLin } from './params';

const LOOKAHEAD_SEC = 0.0025;
const RELEASE_SEC = 0.09;

// ── true-peak detection ─────────────────────────────────────────────────
// 8x interpolation, 48 taps per phase: Kaiser-windowed sinc phases centred
// between taps 23 and 24, so each push yields seven points between the
// samples 24 and 23 behind it. The filter length decides how close to
// Nyquist the reading stays honest: 24 taps drooped from 19.7 kHz and let
// bright material through 0.25 dB over the ceiling (0.44 dB on full-band
// pink noise); 48 taps hold flat to 22.4 kHz, and material band-limited to
// 20 kHz lands within 0.02 dB.
const TP_OS = 8;
const TP_TAPS = 48;
const TP_LAG = TP_TAPS / 2;        // the segment judged starts TP_LAG samples back

function besselI0(x: number): number {
  let sum = 1, term = 1;
  for (let k = 1; k < 32; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
  return sum;
}

function designPhase(frac: number): Float64Array {
  const h = new Float64Array(TP_TAPS);
  const centre = TP_LAG - 1 + frac;
  const beta = 6;
  let sum = 0;
  for (let n = 0; n < TP_TAPS; n++) {
    const k = n - centre;
    const sinc = k === 0 ? 1 : Math.sin(Math.PI * k) / (Math.PI * k);
    const r = k / (TP_TAPS / 2);
    const w = Math.abs(r) < 1 ? besselI0(beta * Math.sqrt(1 - r * r)) / besselI0(beta) : 0;
    h[n] = sinc * w;
    sum += h[n];
  }
  for (let n = 0; n < TP_TAPS; n++) h[n] /= sum;
  return h;
}
const PHASES: Float64Array[] = [];
for (let p = 1; p < TP_OS; p++) PHASES.push(designPhase(p / TP_OS));

/** The largest |gain| any phase can apply: interpolation's worst overshoot. */
const PHASE_L1 = Math.max(1, ...PHASES.map((h) => h.reduce((a, v) => a + Math.abs(v), 0)));

// The phases come in mirrored pairs (1/8 with 7/8, 2/8 with 6/8, 3/8 with
// 5/8), and the middle one mirrors itself. Folding the window about its
// centre gives a pair its even part E and its odd part O; the two phases are
// then E + O and E − O, and the larger of their magnitudes is |E| + |O|. Half
// the arithmetic, in seven sums that don't wait on one another. Laid out one
// row per sample pair: E1 O1 E2 O2 E3 O3 and the middle phase.
const FOLD = 7;
const FOLDED = new Float64Array((TP_TAPS / 2) * FOLD);
for (let n = 0; n < TP_TAPS / 2; n++) {
  for (let p = 0; p < 3; p++) {
    const a = PHASES[p][n], b = PHASES[p][TP_TAPS - 1 - n];
    FOLDED[n * FOLD + 2 * p] = (a + b) / 2;
    FOLDED[n * FOLD + 2 * p + 1] = (a - b) / 2;
  }
  FOLDED[n * FOLD + 6] = PHASES[3][n];
}

/** The peak between the two middle samples of the TP_TAPS from `x[o]`, both included. */
function segmentPeak(x: Float32Array, o: number): number {
  let e1 = 0, o1 = 0, e2 = 0, o2 = 0, e3 = 0, o3 = 0, mid = 0;
  for (let i = o, j = o + TP_TAPS - 1, c = 0; i < j; i++, j--, c += FOLD) {
    const a = x[i], b = x[j];
    const s = a + b, d = a - b;
    e1 += FOLDED[c] * s; o1 += FOLDED[c + 1] * d;
    e2 += FOLDED[c + 2] * s; o2 += FOLDED[c + 3] * d;
    e3 += FOLDED[c + 4] * s; o3 += FOLDED[c + 5] * d;
    mid += FOLDED[c + 6] * s;
  }
  let peak = Math.abs(x[o + TP_LAG - 1]);
  const b = Math.abs(x[o + TP_LAG]);
  if (b > peak) peak = b;
  const p1 = Math.abs(e1) + Math.abs(o1);
  if (p1 > peak) peak = p1;
  const p2 = Math.abs(e2) + Math.abs(o2);
  if (p2 > peak) peak = p2;
  const p3 = Math.abs(e3) + Math.abs(o3);
  if (p3 > peak) peak = p3;
  const m = Math.abs(mid);
  return m > peak ? m : peak;
}

/**
 * Streaming 8x true-peak estimator for one channel. Each push returns the
 * peak of one segment of the waveform (the samples TP_LAG and TP_LAG − 1
 * behind the newest, and the curve between them), so the answer arrives
 * TP_LAG samples after the audio it describes.
 *
 * The interpolation is the costly part, so it only runs where it can
 * matter. A caller that only cares about peaks above some level passes it
 * as `floor`: when even the loudest sample in the window, times the
 * filter's worst overshoot, can't clear it, that bound is returned instead
 * (at or under `floor`, and never under the true answer).
 */
export class TruePeakDetector {
  // Written twice, TP_TAPS apart, so every window is one straight run.
  private hist = new Float32Array(TP_TAPS * 2);
  private pos = 0;
  // Sliding maximum of |x| over the window (monotonic deque, ring-indexed).
  private qVal = new Float64Array(TP_TAPS + 1);
  private qIdx = new Float64Array(TP_TAPS + 1);
  private qHead = 0;
  private qTail = 0;
  private count = 0;

  static readonly lag = TP_LAG;

  reset(): void {
    this.hist.fill(0); this.pos = 0;
    this.qHead = 0; this.qTail = 0; this.count = 0;
  }

  process(x: number, floor = 0): number {
    const hist = this.hist;
    hist[this.pos] = x;
    hist[this.pos + TP_TAPS] = x;
    this.pos = this.pos + 1 === TP_TAPS ? 0 : this.pos + 1;

    // Window maximum.
    const ax = x < 0 ? -x : x;
    const cap = TP_TAPS + 1;
    const { qVal, qIdx } = this;
    let head = this.qHead, tail = this.qTail;
    while (tail !== head && qVal[tail === 0 ? cap - 1 : tail - 1] <= ax) tail = tail === 0 ? cap - 1 : tail - 1;
    qVal[tail] = ax;
    qIdx[tail] = this.count;
    tail = tail + 1 === cap ? 0 : tail + 1;
    while (qIdx[head] <= this.count - TP_TAPS) head = head + 1 === cap ? 0 : head + 1;
    this.qHead = head; this.qTail = tail;
    this.count++;
    const bound = qVal[head] * PHASE_L1;
    if (bound <= floor) return bound;

    // hist[pos + j] is the j-th oldest of the last TP_TAPS samples.
    return segmentPeak(hist, this.pos);
  }
}

/**
 * The detector's answers for a whole stereo buffer (zeros past its end),
 * for offline passes that differ only in gain. Exact interpolation is the
 * expensive part, so it runs only where it can matter: `bound(i)` is a
 * cheap ceiling on the answer (the loudest sample the filter can see, times
 * its largest overshoot), and `exact(i)` computes, then keeps, the real
 * one. A stretch whose bound stays under the limiter's threshold never
 * needs it.
 */
export class TruePeakEnvelope {
  private bound: Float32Array;
  private cache: Float32Array;

  constructor(private L: Float32Array, private R: Float32Array, readonly length: number) {
    // Sliding max of |x| over the TP_TAPS samples each answer depends on.
    const b = new Float32Array(length);
    const q = new Int32Array(length + 1);
    const abs = (i: number) => {
      if (i < 0 || i >= L.length) return 0;
      const l = L[i] < 0 ? -L[i] : L[i];
      const r = R[i] < 0 ? -R[i] : R[i];
      return l > r ? l : r;
    };
    let head = 0, tail = 0;
    for (let i = 0; i < length; i++) {
      const v = abs(i);
      while (tail > head && abs(q[tail - 1]) <= v) tail--;
      q[tail++] = i;
      while (q[head] <= i - TP_TAPS) head++;
      b[i] = abs(q[head]) * PHASE_L1;
    }
    this.bound = b;
    this.cache = new Float32Array(length).fill(-1);
  }

  /** Upper bound on `exact(i)`. */
  boundAt(i: number): number { return this.bound[i]; }

  /** What a streaming detector would answer after sample i. */
  exact(i: number): number {
    const c = this.cache[i];
    if (c >= 0) return c;
    const v = Math.max(this.segment(this.L, i), this.segment(this.R, i));
    this.cache[i] = v;
    return v;
  }

  /** The window at the buffer's ends, with the zeros past them. */
  private edge = new Float32Array(TP_TAPS);

  private segment(x: Float32Array, i: number): number {
    const o = i - TP_TAPS + 1;                     // oldest sample in the window
    if (o >= 0 && o + TP_TAPS <= x.length) return segmentPeak(x, o);
    const { edge } = this;
    for (let n = 0; n < TP_TAPS; n++) edge[n] = o + n >= 0 && o + n < x.length ? x[o + n] : 0;
    return segmentPeak(edge, 0);
  }
}

/** Sliding minimum over the last `win` values (monotonic deque). */
class SlidingMin {
  private vals: Float64Array;
  private idxs: Float64Array;   // doubles: exact far past 2^31 samples
  private head = 0;
  private tail = 0;

  constructor(private win: number) {
    this.vals = new Float64Array(win + 2);
    this.idxs = new Float64Array(win + 2);
  }

  reset(): void { this.head = 0; this.tail = 0; }

  /** Pushes value `v` at stream index `idx`; returns the window's minimum. */
  push(idx: number, v: number): number {
    const cap = this.vals.length;
    const { vals, idxs } = this;
    let head = this.head, tail = this.tail;
    // Ring deque: drop larger values from the back, stale ones from the front.
    while (tail !== head) {
      const back = tail === 0 ? cap - 1 : tail - 1;
      if (vals[back] < v) break;
      tail = back;
    }
    vals[tail] = v;
    idxs[tail] = idx;
    tail = tail + 1 === cap ? 0 : tail + 1;
    const stale = idx - this.win;
    while (idxs[head] <= stale) head = head + 1 === cap ? 0 : head + 1;
    this.head = head; this.tail = tail;
    return vals[head];
  }
}

export class Limiter {
  /** Attack ramp length (the gain average). */
  private attack: number;
  private delayL: Float32Array;
  private delayR: Float32Array;
  private dPos = 0;
  private tpL = new TruePeakDetector();
  private tpR = new TruePeakDetector();
  private hold: SlidingMin;
  private ramp: Float64Array;   // the last `attack` released gains
  private rampPos = 0;
  private rampSum: number;
  private released = 1;
  private sampleIdx = 0;
  private relCoef: number;
  private ceilingLin = dbToLin(-1);
  /** Delta monitoring: output only what limiting removed from the signal. */
  deltaMode = false;
  /** Current gain reduction in dB (positive), for the meter. */
  grDb = 0;
  /** Latency in samples: the lookahead plus the detector's lag. */
  readonly latency: number;

  constructor(sampleRate: number) {
    this.attack = Math.max(16, Math.round(sampleRate * LOOKAHEAD_SEC));
    // A peak is known TP_LAG samples after it enters; the ramp that answers
    // it must end before it leaves the delay.
    this.latency = this.attack + TP_LAG;
    this.delayL = new Float32Array(this.latency);
    this.delayR = new Float32Array(this.latency);
    this.hold = new SlidingMin(this.latency + 1);
    this.ramp = new Float64Array(this.attack).fill(1);
    this.rampSum = this.attack;
    this.relCoef = Math.exp(-1 / (sampleRate * RELEASE_SEC));
  }

  reset(): void {
    this.delayL.fill(0); this.delayR.fill(0); this.dPos = 0;
    this.tpL.reset(); this.tpR.reset(); this.hold.reset();
    this.ramp.fill(1); this.rampPos = 0; this.rampSum = this.attack;
    this.released = 1; this.sampleIdx = 0; this.grDb = 0;
  }

  setCeiling(ceilingDb: number): void { this.ceilingLin = dbToLin(ceilingDb); }

  /**
   * Limits a block in place. `peaks` (indexed like L/R) stands in for
   * detection when the input is that envelope's signal times `peakScale`.
   */
  processBlock(
    L: Float32Array, R: Float32Array, start: number, len: number, peaks?: TruePeakEnvelope, peakScale = 1,
  ): void {
    const { delayL, delayR, tpL, tpR, hold, ramp, attack, relCoef, ceilingLin } = this;
    const lat = this.latency;
    let dPos = this.dPos, rampPos = this.rampPos, rampSum = this.rampSum;
    let released = this.released, sampleIdx = this.sampleIdx;
    let minGain = 1;
    for (let i = start; i < start + len; i++) {
      const inL = L[i], inR = R[i];
      // Gain this stretch of waveform needs to stay under the ceiling…
      let peak: number;
      if (peaks) {
        // Under the ceiling by its bound: no gain needed, exact value moot.
        const bound = peaks.boundAt(i) * peakScale;
        peak = bound > ceilingLin ? peaks.exact(i) * peakScale : bound;
      } else {
        // Peaks under the ceiling need no gain, so they needn't be exact.
        const pl = tpL.process(inL, ceilingLin);
        const pr = tpR.process(inR, ceilingLin);
        peak = pl > pr ? pl : pr;
      }
      const req = peak > ceilingLin ? ceilingLin / peak : 1;
      // …held until it has left the delay…
      const held = hold.push(sampleIdx, req);
      // …let go slowly (instantly down, exponentially up)…
      released = held < released ? held : held + relCoef * (released - held);
      // …and averaged over the attack, so it lands fully as the peak leaves.
      rampSum += released - ramp[rampPos];
      ramp[rampPos] = released;
      rampPos = rampPos + 1 === attack ? 0 : rampPos + 1;
      const gain = Math.min(1, rampSum / attack);
      if (gain < minGain) minGain = gain;

      const dl = delayL[dPos];
      const dr = delayR[dPos];
      delayL[dPos] = inL;
      delayR[dPos] = inR;
      dPos = dPos + 1 === lat ? 0 : dPos + 1;
      const outL = dl * gain;
      const outR = dr * gain;
      // Last-resort safety: sample peaks can never exceed the ceiling.
      const cl = outL > ceilingLin ? ceilingLin : outL < -ceilingLin ? -ceilingLin : outL;
      const cr = outR > ceilingLin ? ceilingLin : outR < -ceilingLin ? -ceilingLin : outR;
      if (this.deltaMode) {
        // What limiting removed: limited output minus the (delayed) input.
        L[i] = cl - dl;
        R[i] = cr - dr;
      } else {
        L[i] = cl;
        R[i] = cr;
      }
      sampleIdx++;
    }
    // Rounding drift in the running sum is re-based once per block.
    let exact = 0;
    for (let k = 0; k < attack; k++) exact += ramp[k];
    this.rampSum = exact;
    this.dPos = dPos; this.rampPos = rampPos;
    this.released = released; this.sampleIdx = sampleIdx;
    this.grDb = -20 * Math.log10(Math.max(minGain, 1e-6));
  }
}
