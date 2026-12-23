// J-Master real-time processor. The worklet IS the playback source: it holds
// the full song, tracks the playhead sample-accurately, runs the MasterChain,
// and reports meters. Transport is driven by port messages.
import { MasterChain } from '../dsp/chain';
import { LoudnessMeter } from '../dsp/loudness';
import { TruePeakDetector } from '../dsp/limiter';
import { Biquad } from '../dsp/biquad';
import { ChainParams, defaultParams, dbToLin, keptRange } from '../dsp/params';
import { makeClick } from '../dsp/click';
import { mixFor, mixInto, SHIMMER, SHIMMER_SOLO, type Layer, type Mix, type Part } from '../layers';

declare const sampleRate: number;
/** The audio clock at the head of the block being processed (s). */
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const METER_INTERVAL = 1024; // samples between meter frames (~21 ms @ 48k)
const MAX_SPANS = 8;
/** Every stop, start, jump and switch goes through silence: down over this many samples, and up again. */
const DECLICK = 240;
/** A fader glides to where it was put over this many samples (20 ms). */
const GLIDE = 960;
/** What is recorded leaves the audio thread in pieces of this many samples. */
const TAPE_PIECE = 1024;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Something in the mix, on its way to where its fader was put. */
interface Moving extends Part { target: number; left: number }

/** A recording under way (SIT IN). */
interface Tape {
  /** Samples recorded so far. */
  n: number;
  /** What of the song went in when, as [recorded sample, song position] pairs: a new one at every jump. */
  runs: number[];
  /** The song position that would carry on the last of them. */
  next: number;
  /** The recorded sample at which the last of the song went in. */
  stop: number;
  /** Samples still to come in once the song has stopped: what was sung to its last ones is on its way. */
  tail: number;
  /** Only the count is heard, not the song. */
  quiet: boolean;
}

class JMasterProcessor extends AudioWorkletProcessor {
  private chain = new MasterChain(sampleRate, 128);
  private meter = new LoudnessMeter(sampleRate);
  private tpL = new TruePeakDetector();
  private tpR = new TruePeakDetector();
  private srcL: Float32Array | null = null;
  private srcR: Float32Array | null = null;
  private playing = false;
  private playhead = 0;
  private loopStart = -1;
  private loopEnd = -1;   // loop active when loopEnd > loopStart >= 0
  // What is laid over the song (audio/layers.ts): the source's own gain, the
  // layers by name, and the ones on their way out (dropped, or replaced).
  private base: Omit<Moving, 'layer'> = { gain: 1, step: 0, target: 1, left: 0 };
  private layers = new Map<string, Moving>();
  private leaving: Moving[] = [];
  private inMix: Part[] = [];
  private normGain = 1;   // current platform-preview gain (linear, ramped)
  private params: ChainParams = defaultParams();
  private meterCountdown = METER_INTERVAL;
  private framePeak = 0;
  private framePeakL = 0;
  private framePeakR = 0;
  // Gain reduction is read once a block; a frame reports the deepest.
  private frameClipGr = 0;
  private frameCompGr = 0;
  private frameLimGr = 0;
  private frameDeharshGr = 0;
  private corrLR = 0;
  private corrLL = 1e-12;
  private corrRR = 1e-12;
  private corrCoef = 1 - Math.exp(-128 / (sampleRate * 0.3));
  // The same below 150 Hz: where a mono fold-down loses its bass.
  private lowL = new Biquad();
  private lowR = new Biquad();
  private lowLR = 0;
  private lowLL = 1e-12;
  private lowRR = 1e-12;
  // The part of the song a trim keeps, in samples: [keepStart, keepEnd).
  private keepStart = 0;
  private keepEnd = 0;
  /** Samples of the chain's tail still to play out after the song's last sample (−1: not at the end). */
  private drain = -1;
  /** Samples since the chain last started from clean (a load, a seek, a stop), or was switched over. */
  private sinceClean = 0;
  /**
   * The gate on what is heard, 0 (shut) to DECLICK (open). A message that
   * would cut the sound mid-wave (pause, stop, seek, load, or a switch of
   * what is listened to) shuts it first, and waits in `queue` until it has:
   * switching from full signal to silence in one sample is a click.
   */
  private gate = DECLICK;
  private queue: any[] = [];
  /** The gate moves for the transport, not for a switch of what is listened to: the CLICK goes with the sound. */
  private duckClick = false;
  private gateGain = new Float32Array(128).fill(1);
  /** Transport messages carried out so far. The engine counts the ones it sent: a frame that is behind describes a moment before them. */
  private acks = 0;

  // Metronome click buffers (accent = bar start).
  private clickBeat: Float32Array;
  private clickAccent: Float32Array;
  private clickActive: Float32Array | null = null;
  private clickIdx = 0;
  private clickGated = false;
  // A drifting track's tracked beats (sample positions); null = fixed grid.
  private clickBeats: Float64Array | null = null;
  private clickDownbeat = 0;
  // Source runs behind the current block, as [output offset, source start,
  // length] triples: more than one when a loop wraps mid-block.
  private spans = new Int32Array(3 * MAX_SPANS);
  private spanCount = 0;

  private tape: Tape | null = null;
  private tapeL = new Float32Array(TAPE_PIECE);
  private tapeR = new Float32Array(TAPE_PIECE);
  private tapeFill = 0;
  /** The piece being filled: where in the song it starts, and whether its two sides differ. */
  private tapeAt = 0;
  private tapeTwo = false;
  /** The beats counted before a recording (song positions, also before 0), and where the CLICK takes over from them. */
  private counts: ArrayLike<number> = [];
  private countTo = -Infinity;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => this.onMessage(e.data);
    this.clickBeat = makeClick(sampleRate, false);
    this.clickAccent = makeClick(sampleRate, true);
    this.lowL.setLowpass(sampleRate, 150, 0.707);
    this.lowR.setLowpass(sampleRate, 150, 0.707);
  }

  /** What goes into the chain for the settings as they are: REF hears the source as it came. */
  private wanted(): Mix | null {
    const p = this.params;
    if (this.tape?.quiet) return { base: 0, gains: {} };
    if (p.shimmerSolo) return { base: 0, gains: { [SHIMMER]: SHIMMER_SOLO } };
    if (p.bypass) return null;
    return mixFor(p.soloMix ? { deshimmer: 0, mix: p.soloMix } : p);
  }

  /** Every fader sets off for where it belongs; with nothing sounding it is there at once. */
  private aim(): void {
    const mix = this.wanted();
    const to = (m: Omit<Moving, 'layer'>, target: number) => {
      if (m.target === target && (m.left > 0 || m.gain === target)) return;
      m.target = target;
      m.left = GLIDE;
      m.step = (target - m.gain) / GLIDE;
    };
    to(this.base, mix ? mix.base : 1);
    for (const [id, m] of this.layers) to(m, mix?.gains[id] ?? 0);
    if (!this.playing) this.settleMix();
  }

  private settleMix(): void {
    for (const m of [this.base, ...this.layers.values()]) { m.gain = m.target; m.step = 0; m.left = 0; }
    this.leaving = [];
  }

  /** A layer arrives, or takes the place of an older one of its name: the two cross over. */
  private lay(layer: Layer): void {
    this.dropLayer(layer.id);
    this.layers.set(layer.id, { layer, gain: 0, step: 0, target: 0, left: 0 });
    this.aim();
  }

  private dropLayer(id: string): void {
    const old = this.layers.get(id);
    if (!old) return;
    this.layers.delete(id);
    if (this.playing && old.gain !== 0) this.leaving.push({ ...old, target: 0, left: GLIDE, step: -old.gain / GLIDE });
  }

  /** The song from `pos` on, with what is laid over it. */
  private mixRun(outL: Float32Array, outR: Float32Array, off: number, n: number, pos: number): void {
    const { base, inMix, leaving } = this;
    const srcL = this.srcL!, srcR = this.srcR!;
    while (n > 0) {
      // Up to the next fader that arrives.
      let run = base.left > 0 ? Math.min(n, base.left) : n;
      inMix.length = 0;
      const add = (m: Moving) => {
        if (m.gain === 0 && m.left === 0) return;
        inMix.push(m);
        if (m.left > 0 && m.left < run) run = m.left;
      };
      // In the order the mix names them, as the export adds them up.
      const mix = this.mixOrder;
      for (let i = 0; i < mix.length; i++) { const m = this.layers.get(mix[i]); if (m) add(m); }
      for (const [id, m] of this.layers) if (!mix.includes(id)) add(m);
      for (const m of leaving) add(m);
      if (inMix.length === 0 && base.gain === 1 && base.left === 0 && pos >= 0) {
        for (let i = 0; i < run; i++) { outL[off + i] = srcL[pos + i]; outR[off + i] = srcR[pos + i]; }
      } else {
        mixInto(outL, outR, off, run, srcL, srcR, pos, base, inMix);
        this.arrive(base, run);
        for (const m of inMix) this.arrive(m as Moving, run);
        if (leaving.length > 0) this.leaving = leaving.filter((m) => m.left > 0);
      }
      off += run;
      pos += run;
      n -= run;
    }
  }
  private mixOrder: string[] = [];

  private arrive(m: Omit<Moving, 'layer'>, n: number): void {
    if (m.left === 0) return;
    m.left -= n;
    if (m.left > 0) { m.gain += m.step * n; return; }
    m.left = 0;
    m.step = 0;
    m.gain = m.target;
  }

  /** Where playback starts and ends: the trim's range, or the whole song. */
  private setRange(): void {
    const total = this.srcL ? this.srcL.length : 0;
    const [a, b] = keptRange({ ...this.params, songLengthSec: total / sampleRate });
    this.keepStart = Math.min(total, Math.round(a * sampleRate));
    this.keepEnd = Math.max(this.keepStart, Math.min(total, Math.round(b * sampleRate)));
  }

  /**
   * The chain starts over from nothing: what it was still holding belongs
   * to the place the playhead just left. The sound then comes up over a few
   * milliseconds instead of cutting in.
   */
  private clean(): void {
    this.chain.reset();
    this.meter.reset();
    this.tpL.reset();
    this.tpR.reset();
    this.riseFromSilence();
    this.settleMix();
    this.drain = -1;
    this.clickActive = null;
  }

  /** Silence while the chain's delay fills with what is new, then the sound comes up. */
  private riseFromSilence(): void {
    this.sinceClean = 0;
    this.gate = DECLICK;
  }

  /** Would this message, carried out now, cut or switch the sound mid-wave? */
  private cuts(msg: any): boolean {
    if (!this.playing || !this.srcL) return false;
    switch (msg.type) {
      case 'load': case 'pause': case 'stop': case 'seek': case 'record': return true;
      case 'params': return this.switchesChain(msg.params) || (msg.params.monitor ?? 'stereo') !== (this.params.monitor ?? 'stereo');
      default: return false;
    }
  }

  /** A setting that swaps what the chain puts out, rather than moving it: these never glide. */
  private switchesChain(p: ChainParams): boolean {
    const q = this.params;
    return !!p.bypass !== !!q.bypass || !!p.limiterDelta !== !!q.limiterDelta || !!p.shimmerSolo !== !!q.shimmerSolo
      || !!p.bassMono !== !!q.bassMono || (p.sourceFix ?? 'none') !== (q.sourceFix ?? 'none');
  }

  private onMessage(msg: any): void {
    // Once something waits, everything after it does: order is kept.
    if (this.queue.length === 0 && !this.cuts(msg)) { this.apply(msg); return; }
    if (this.queue.length === 0) this.duckClick = false;
    if (msg.type !== 'params' && msg.type !== 'beats' && msg.type !== 'loop' && msg.type !== 'layer' && msg.type !== 'drop-layer') this.duckClick = true;
    this.queue.push(msg);
  }

  /** The gate is shut (or nothing was sounding): what waited is carried out, in order. */
  private runQueue(): void {
    const waiting = this.queue;
    this.queue = [];
    for (const msg of waiting) this.apply(msg);
  }

  private apply(msg: any): void {
    if (msg.type === 'load' || msg.type === 'play' || msg.type === 'pause' || msg.type === 'seek' || msg.type === 'stop' || msg.type === 'record') this.acks++;
    switch (msg.type) {
      case 'load':
        this.srcL = new Float32Array(msg.l);
        this.srcR = new Float32Array(msg.r);
        this.playhead = 0;
        this.playing = false;
        this.loopStart = -1;
        this.loopEnd = -1;
        this.clickBeats = null;
        // What was laid over the last song went with it.
        this.layers.clear();
        this.clean();
        this.setRange();
        break;
      case 'layer':
        this.lay(msg.layer);
        break;
      case 'drop-layer':
        this.dropLayer(msg.id);
        break;
      case 'beats':
        this.clickBeats = msg.beats && msg.beats.length > 0
          ? Float64Array.from(msg.beats as number[], (s) => s * sampleRate)
          : null;
        this.clickDownbeat = msg.downbeat ?? 0;
        break;
      case 'loop':
        if (msg.start === null || msg.end === null || !Number.isFinite(msg.start) || !Number.isFinite(msg.end)) {
          this.loopStart = -1;
          this.loopEnd = -1;
        } else {
          const len = this.srcL ? this.srcL.length : 0;
          this.loopStart = Math.max(0, Math.round(msg.start));
          this.loopEnd = Math.min(len, Math.round(msg.end));
          if (this.loopEnd <= this.loopStart) { this.loopStart = -1; this.loopEnd = -1; }
        }
        break;
      case 'params':
        // What is still in the chain's delay belongs to the old path.
        if (this.switchesChain(msg.params)) this.riseFromSilence();
        this.params = msg.params;
        // What DE-SHIMMER takes is heard as REF hears the source: past the chain.
        this.chain.setParams(this.params.shimmerSolo ? { ...this.params, bypass: true } : this.params);
        this.mixOrder = Object.keys(this.wanted()?.gains ?? {});
        // Behind the gate a switch is complete: nothing of it glides.
        this.aim();
        if (this.sinceClean === 0) this.settleMix();
        // Nothing is sounding: a setting made while stopped is simply in
        // place when play starts (it used to glide in over the first 40 ms).
        if (!this.playing) this.chain.snapParams();
        this.setRange();
        break;
      case 'play':
        // From the end (or from outside a trim), play starts over.
        if (this.drain >= 0 || this.playhead >= this.keepEnd || this.playhead < this.keepStart) {
          this.playhead = this.keepStart;
          this.clean();
        }
        this.playing = true;
        break;
      case 'pause':
        this.playing = false;
        break;
      case 'seek': {
        if (!Number.isFinite(msg.sample)) break;
        // Never into what a trim cuts off: that audio is muted, and playing
        // through it would be silence until the kept part came round.
        this.playhead = Math.max(this.keepStart, Math.min(this.keepEnd, Math.round(msg.sample)));
        this.clean();
        break;
      }
      case 'stop':
        this.playing = false;
        this.playhead = this.keepStart;
        this.clean();
        break;
      case 'record': {
        // The song rolls from a bar before you come in, which may be before
        // it begins. Any stop, or its end, ends the recording.
        this.endTape();
        const counts: number[] = msg.counts ?? [];
        this.tape = { n: 0, runs: [], next: NaN, stop: 0, tail: msg.tail ?? 0, quiet: !!msg.quiet };
        this.counts = counts;
        // (The CLICK has the bar line after the last count, not a beat that falls beside one.)
        this.countTo = counts.length > 1 ? 1.5 * counts[counts.length - 1] - 0.5 * counts[counts.length - 2] : -Infinity;
        this.playhead = Math.round(msg.roll);
        this.aim();
        this.clean();
        this.playing = true;
        break;
      }
    }
  }

  /** What comes in at the microphone during a block, and what of the song went out with it. */
  private record(input: Float32Array[] | undefined, n: number, rolling: boolean): void {
    const t = this.tape;
    if (!t) return;
    let gone = 0;
    if (rolling) {
      for (let s = 0; s < this.spanCount; s++) {
        const pos = this.spans[3 * s + 1];
        if (pos !== t.next) t.runs.push(t.n + this.spans[3 * s], pos);
        gone = this.spans[3 * s] + this.spans[3 * s + 2];
        t.next = pos + this.spans[3 * s + 2];
      }
      if (gone > 0) t.stop = t.n + gone;
    }
    // Past the song's end the time runs on, for whoever draws it.
    t.next += n - gone;
    const l = input?.[0], r = input && input.length > 1 ? input[1] : l;
    if (r !== l) this.tapeTwo = true;
    for (let i = 0; i < n; i++) {
      if (this.tapeFill === 0) this.tapeAt = t.next - n + i;
      this.tapeL[this.tapeFill] = l ? l[i] : 0;
      this.tapeR[this.tapeFill] = r ? r[i] : 0;
      if (++this.tapeFill === TAPE_PIECE) this.sendTape();
    }
    t.n += n;
    if (!rolling) {
      t.tail -= n;
      if (t.tail <= 0) this.endTape();
    }
  }

  private sendTape(): void {
    if (this.tapeFill === 0) return;
    const l = this.tapeL.slice(0, this.tapeFill), r = this.tapeTwo ? this.tapeR.slice(0, this.tapeFill) : null;
    this.port.postMessage({ type: 'taped', l, r, pos: this.tapeAt }, r ? [l.buffer, r.buffer] : [l.buffer]);
    this.tapeFill = 0;
    this.tapeTwo = false;
  }

  private endTape(): void {
    const t = this.tape;
    if (!t) return;
    this.sendTape();
    this.tape = null;
    this.counts = [];
    this.countTo = -Infinity;
    this.port.postMessage({ type: 'tape-end', total: t.n, runs: t.runs, stop: t.stop });
    this.aim();
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : out[0];
    // Second output: the untouched source at matched loudness, feeding the
    // "before" spectrum analyser. Never routed to the speakers.
    const pre = outputs.length > 1 ? outputs[1] : null;
    const preL = pre ? pre[0] : null;
    const preR = pre && pre.length > 1 ? pre[1] : preL;
    const n = outL.length;

    if (this.queue.length > 0 && (this.gate <= 0 || !this.playing || !this.srcL)) this.runQueue();

    if (!this.srcL || !this.srcR || !this.playing) {
      outL.fill(0);
      outR.fill(0);
      if (preL) preL.fill(0);
      if (preR) preR.fill(0);
      this.record(inputs[0], n, false);
      this.tickMeterClock(n, true);
      return true;
    }

    const srcL = this.srcL, srcR = this.srcR;
    // Playback ends where the trim does.
    const total = this.keepEnd;
    const start = this.playhead;
    // Copy source, wrapping seamlessly at the loop point mid-block if needed.
    const loopOn = this.loopStart >= 0 && this.loopEnd > this.loopStart;
    let pos = start;
    let written = 0;
    this.spanCount = 0;
    while (written < n) {
      const limit = loopOn && pos < this.loopEnd ? this.loopEnd : total;
      const chunk = Math.min(n - written, limit - pos);
      if (chunk <= 0) break; // end of track
      this.mixRun(outL, outR, written, chunk, pos);
      // (Before the song's start there is nothing: a recording is counted in from there.)
      if (preL && preR) for (let i = 0; i < chunk; i++) { const at = pos + i; preL[written + i] = at < 0 ? 0 : srcL[at]; preR[written + i] = at < 0 ? 0 : srcR[at]; }
      if (this.spanCount < MAX_SPANS) {
        const s = 3 * this.spanCount++;
        this.spans[s] = written;
        this.spans[s + 1] = pos;
        this.spans[s + 2] = chunk;
      }
      written += chunk;
      pos += chunk;
      if (loopOn && pos >= this.loopEnd) pos = this.loopStart;
    }
    for (let i = written; i < n; i++) { outL[i] = 0; outR[i] = 0; }
    this.record(inputs[0], n, true);

    if (preL && preR) {
      const g = dbToLin(this.params.stagingGainDb + this.params.refOutputGainDb);
      for (let i = 0; i < written; i++) { preL[i] *= g; if (preR !== preL) preR[i] *= g; }
      for (let i = written; i < n; i++) { preL[i] = 0; preR[i] = 0; }
    }

    // Fades follow the source positions run by run, so a loop that wraps
    // mid-block fades (or doesn't) exactly where the song does.
    this.chain.processBlock(outL, outR, 0, n, start, this.spans, this.spanCount);
    this.playhead = pos;
    {
      const m = this.chain.meters;
      if (m.clipGrDb > this.frameClipGr) this.frameClipGr = m.clipGrDb;
      if (m.compGrDb > this.frameCompGr) this.frameCompGr = m.compGrDb;
      if (m.limiterGrDb > this.frameLimGr) this.frameLimGr = m.limiterGrDb;
      if (m.deharshGrDb > this.frameDeharshGr) this.frameDeharshGr = m.deharshGrDb;
    }

    // Coming up from clean: silence while the chain's delay fills, then a
    // short rise, so a seek into the middle of a note doesn't click.
    const lat = this.chain.latency;
    if (this.sinceClean < lat + DECLICK) {
      let k = this.sinceClean;
      for (let i = 0; i < n && k < lat + DECLICK; i++, k++) {
        const g = k < lat ? 0 : smooth((k - lat) / DECLICK);
        outL[i] *= g;
        outR[i] *= g;
      }
    }
    this.sinceClean += n;

    // Monitor matrix (worklet-only, never in a render): fold or solo AFTER
    // the chain, BEFORE metering, so the meters read what you hear.
    const mon = this.params.monitor ?? 'stereo';
    if (mon !== 'stereo') {
      for (let i = 0; i < n; i++) {
        const l = outL[i], r = outR[i];
        if (mon === 'mono') { const m = 0.5 * (l + r); outL[i] = m; outR[i] = m; }
        else if (mon === 'side') { const s = 0.5 * (l - r); outL[i] = s; outR[i] = s; }
        else if (mon === 'left') { outR[i] = l; }
        else { outL[i] = r; }
      }
    }

    // The gate: shutting for a message that waits, or opening again.
    const shutting = this.queue.length > 0;
    const gated = shutting || this.gate < DECLICK;
    if (gated) {
      const { gateGain } = this;
      let g = this.gate;
      for (let i = 0; i < n; i++) {
        g = shutting ? Math.max(0, g - 1) : Math.min(DECLICK, g + 1);
        const k = smooth(g / DECLICK);
        gateGain[i] = k;
        outL[i] *= k;
        outR[i] *= k;
      }
      this.gate = g;
    }

    // Metering on the processed output.
    this.meter.processBlock(outL, outR, 0, n);
    {
      // Only a new maximum for the frame matters, so each detector skips
      // whatever can't be one.
      let pkL = this.framePeakL, pkR = this.framePeakR;
      for (let i = 0; i < n; i++) {
        const a = this.tpL.process(outL[i], pkL);
        if (a > pkL) pkL = a;
        const b = this.tpR.process(outR[i], pkR);
        if (b > pkR) pkR = b;
      }
      this.framePeakL = pkL; this.framePeakR = pkR;
      this.framePeak = pkL > pkR ? pkL : pkR;
    }
    // Stereo correlation (smoothed), full band and below 150 Hz.
    let lr = 0, ll = 0, rr = 0, blr = 0, bll = 0, brr = 0;
    const { lowL, lowR } = this;
    for (let i = 0; i < n; i++) {
      const l = outL[i], r = outR[i];
      lr += l * r; ll += l * l; rr += r * r;
      const bl = lowL.process(l), br = lowR.process(r);
      blr += bl * br; bll += bl * bl; brr += br * br;
    }
    this.corrLR += this.corrCoef * (lr - this.corrLR);
    this.corrLL += this.corrCoef * (ll - this.corrLL);
    this.corrRR += this.corrCoef * (rr - this.corrRR);
    this.lowLR += this.corrCoef * (blr - this.lowLR);
    this.lowLL += this.corrCoef * (bll - this.lowLL);
    this.lowRR += this.corrCoef * (brr - this.lowRR);

    // The song's last sample has gone in: the chain still holds its tail,
    // which plays out before the transport stops.
    if (written < n) {
      if (this.drain < 0) this.drain = lat;
      this.drain -= n - written;
      if (this.drain <= 0) {
        this.playing = false;
        this.port.postMessage({ type: 'ended', playhead: this.playhead });
        // The next block reports it (stopped, where it stopped) at once.
        this.meterCountdown = 0;
      }
    }

    // Platform-normalization preview: playback level only, after the
    // meters (they keep reading the master), and on the "before" feed too
    // so the spectrum compare stays level. Ramped per block: no clicks.
    const normTarget = dbToLin(Math.min(0, this.params.monitorGainDb ?? 0));
    if (normTarget !== 1 || this.normGain !== 1) {
      const g0 = this.normGain;
      const step = (normTarget - g0) / n;
      const scalePre = preL && preR && preL !== preR;
      for (let i = 0; i < n; i++) {
        const g = g0 + step * (i + 1);
        outL[i] *= g;
        outR[i] *= g;
        if (scalePre) { preL![i] *= g; preR![i] *= g; }
      }
      this.normGain = normTarget;
    }

    // Metronome: mixed in after every meter tap so readings stay honest.
    this.clickGated = gated && this.duckClick;
    this.mixClick(outL, outR, n, lat);

    this.tickMeterClock(n, false);
    return true;
  }

  /**
   * Clicks are placed on source positions, run by run, so when a loop wraps
   * mid-block the loop's first beat still clicks, with its own accent. A
   * drifting track clicks on its tracked beats; others on the fixed grid.
   * Each click waits out the chain's delay, to land with the beat it marks.
   * A recording's count-in clicks whether CLICK is on or not.
   */
  private mixClick(outL: Float32Array, outR: Float32Array, n: number, lat: number): void {
    const p = this.params, counts = this.counts;
    const clicks = !!p.metronome && p.gridBpm > 0 && !this.tape?.quiet;
    if (!clicks && counts.length === 0) {
      this.clickActive = null;
      return;
    }
    const beats = this.clickBeats;
    const period = (sampleRate * 60) / p.gridBpm;
    const firstBeat = p.gridFirstBeatSec * sampleRate;
    let i = 0;
    for (let s = 0; s < this.spanCount; s++) {
      const off = this.spans[3 * s];
      // The position now SOUNDING at the head of this run.
      const src = this.spans[3 * s + 1] - lat;
      const end = off + this.spans[3 * s + 2];
      // The first beat after the sample before this run. (At or after this
      // run's first sample would skip a beat that falls in the fraction of
      // a sample between two runs: one click every 15 s at 128 BPM.)
      const after = Math.max(src - 1, this.countTo);
      let k = 0, next = Infinity;
      if (clicks) {
        if (beats) {
          let lo = 0, hi = beats.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (beats[mid] <= after) lo = mid + 1; else hi = mid;
          }
          k = lo;
        } else {
          k = Math.max(0, Math.floor((after - firstBeat) / period) + 1);
        }
        next = beats ? (k < beats.length ? beats[k] : Infinity) : firstBeat + k * period;
      }
      let c = 0;
      while (c < counts.length && counts[c] <= src - 1) c++;
      for (; i < end; i++) {
        if (c < counts.length && src + (i - off) >= counts[c]) {
          this.clickActive = c % 4 === 0 ? this.clickAccent : this.clickBeat;
          this.clickIdx = 0;
          c++;
        }
        if (src + (i - off) >= next) {
          const bar = beats ? k - this.clickDownbeat : k;
          this.clickActive = ((bar % 4) + 4) % 4 === 0 ? this.clickAccent : this.clickBeat;
          this.clickIdx = 0;
          k++;
          next = beats ? (k < beats.length ? beats[k] : Infinity) : firstBeat + k * period;
        }
        this.clickTail(outL, outR, i);
      }
    }
    // Past the end of the track: let a sounding click finish.
    for (; i < n; i++) this.clickTail(outL, outR, i);
  }

  private clickTail(outL: Float32Array, outR: Float32Array, i: number): void {
    if (this.clickActive && this.clickIdx < this.clickActive.length) {
      const c = this.clickActive[this.clickIdx++] * (this.clickGated ? this.gateGain[i] : 1);
      outL[i] += c;
      outR[i] += c;
    }
  }

  private tickMeterClock(n: number, idle: boolean): void {
    this.meterCountdown -= n;
    if (this.meterCountdown > 0) return;
    this.meterCountdown = METER_INTERVAL;
    const denom = Math.sqrt(this.corrLL * this.corrRR);
    const lowDenom = Math.sqrt(this.lowLL * this.lowRR);
    const db = (v: number) => 20 * Math.log10(Math.max(v, 1e-10));
    this.port.postMessage({
      type: 'meters',
      acks: this.acks,
      playhead: this.playhead,
      // The clock at the end of this block, where the playhead now stands.
      clock: currentTime + n / sampleRate,
      latencySec: this.chain.latency / sampleRate,
      playing: this.playing,
      idle,
      momentary: this.meter.momentary,
      shortTerm: this.meter.shortTerm,
      integrated: this.meter.integrated,
      truePeakDb: db(this.framePeak),
      peakLDb: db(this.framePeakL),
      peakRDb: db(this.framePeakR),
      compGrDb: this.frameCompGr,
      limiterGrDb: this.frameLimGr,
      deharshGrDb: this.frameDeharshGr,
      clipGrDb: this.frameClipGr,
      correlation: denom > 1e-9 ? this.corrLR / denom : 1,
      // Nothing down there to judge reads as in phase.
      correlationLow: lowDenom > 1e-7 ? this.lowLR / lowDenom : 1,
    });
    this.framePeak = 0;
    this.framePeakL = 0;
    this.framePeakR = 0;
    this.frameClipGr = 0;
    this.frameCompGr = 0;
    this.frameLimGr = 0;
    this.frameDeharshGr = 0;
  }
}

registerProcessor('jmaster-processor', JMasterProcessor);
