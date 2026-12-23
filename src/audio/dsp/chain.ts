// The J-Master chain. One class, used by BOTH the real-time worklet and the
// offline renderer, so the export is numerically the preview:
//
//   staging gain → HPF → AIR RESTORE → tone tilt → shape contour → air shelf
//   → match EQ → advanced EQ (stereo / mid / side bands) → STEM LANES
//   → SMOOTH → CHARACTER (saturation) → DENSITY (glue) → IMPACT (transients)
//   → balance → WIDTH (M/S) → trim + fades → output gain → CLIP → limiter
//
// Continuous params are slewed per block (~15 ms) for a zipperless console.
// A RIDE (a knob that moves with the song) is read at fixed places in the
// song instead: while one is on, a block is taken in pieces that end where
// those places fall, so block size never decides where a knob turns.
//
// Three stages run 4x oversampled (AIR RESTORE, CHARACTER, CLIP) and each
// costs the oversampler's delay. They keep that delay whether they are
// working or resting, so the chain's latency never moves; the fades follow
// each sample's own song position, carried through the same delay.
import { Biquad } from './biquad';
import { Saturator } from './saturator';
import { GlueCompressor } from './compressor';
import { TransientShaper } from './transient';
import { StereoWidth } from './width';
import { Limiter } from './limiter';
import { DeHarsh } from './deharsh';
import { StemLanes } from './stemlanes';
import { AirRestore } from './exciter';
import { Clipper } from './clipper';
import { PositionDelay } from './delay';
import { fadeGainAt } from './fades';
import {
  ChainParams, defaultParams, dbToLin, defaultAdvEq, eqBandActive, keptRange, MATCH_EQ_CENTERS,
  type AdvEqBand, type EqChannel, type MacroValues,
} from './params';
import { RideReader, rideClamp, sameLane, RIDE_GRID, RIDE_KEYS, RIDE_KNOBS, type RideKey } from './ride';
import { MATCH_MIN_DB, tuneAir, tuneBand, tuneMatch, tuneShape, tuneTone } from './eqband';

const SLEW_MS = 15;
/** The knobs that are filters, and the ones that are not: each group is set together. */
const EQ_KNOBS = ['tone', 'shape', 'air'] as const;
const DYN_KNOBS = ['smooth', 'character', 'density', 'impact', 'width'] as const;
/** A LEVEL ride's gain is worked out this often (samples of the song), and runs straight between. */
const LEVEL_GRID = 64;
/** A trimmed edge with no fade of its own gets this ramp, so a cut mid-sound can't click. */
export const TRIM_EDGE_SEC = 0.003;

class Slewed {
  current: number;
  target: number;
  constructor(v: number, private coef: number) { this.current = v; this.target = v; }
  set(v: number): void { this.target = v; }
  /** Advances one block; returns true if the value moved. */
  tick(): boolean {
    const diff = this.target - this.current;
    if (Math.abs(diff) < 1e-5) {
      if (this.current !== this.target) { this.current = this.target; return true; }
      return false;
    }
    this.current += diff * this.coef;
    return true;
  }
}

export interface ChainMeters {
  compGrDb: number;
  limiterGrDb: number;
  deharshGrDb: number;
  clipGrDb: number;
}

/** Gain of the trim and the fades at a song position (seconds of the source). */
export function trimFadeGain(
  sec: number,
  p: Pick<ChainParams, 'fadeInSec' | 'fadeOutSec' | 'fadeInCurve' | 'fadeOutCurve' | 'songLengthSec' | 'trimStartSec' | 'trimEndSec'>,
): number {
  const [start, end] = keptRange(p);
  const trimmedStart = start > 0;
  const trimmedEnd = p.songLengthSec > 0 && end < p.songLengthSec;
  if (trimmedStart && sec < start) return 0;
  if (trimmedEnd && sec >= end) return 0;
  let g = fadeGainAt(sec - start, p.fadeInSec, p.fadeOutSec, p.fadeInCurve, p.fadeOutCurve, end - start);
  if (trimmedStart && sec - start < TRIM_EDGE_SEC) {
    const t = (sec - start) / TRIM_EDGE_SEC;
    g *= t * t * (3 - 2 * t);
  }
  if (trimmedEnd && end - sec < TRIM_EDGE_SEC) {
    const t = Math.max(0, (end - sec) / TRIM_EDGE_SEC);
    g *= t * t * (3 - 2 * t);
  }
  return g;
}

export class MasterChain {
  private fs: number;
  private p: ChainParams = defaultParams();

  private hpfL = new Biquad(); private hpfR = new Biquad();
  private tiltLoL = new Biquad(); private tiltLoR = new Biquad();
  private tiltHiL = new Biquad(); private tiltHiR = new Biquad();
  private shapeAL = new Biquad(); private shapeAR = new Biquad();
  private shapeBL = new Biquad(); private shapeBR = new Biquad();
  private airL = new Biquad(); private airR = new Biquad();

  // Reference-match correction EQ and the advanced parametric EQ: one
  // filter per band for the chain's life. A change retunes coefficients in
  // place and keeps the filter state, so dragging a band never thumps the
  // others; a band at 0 dB is skipped, and starts clean when it returns.
  private matchL = MATCH_EQ_CENTERS.map(() => new Biquad());
  private matchR = MATCH_EQ_CENTERS.map(() => new Biquad());
  private matchOn = MATCH_EQ_CENTERS.map(() => false);
  private matchKey = '';
  // A stereo band uses the pair; a mid or side band uses the first of it.
  private advL = defaultAdvEq().map(() => new Biquad());
  private advR = defaultAdvEq().map(() => new Biquad());
  private advOn = defaultAdvEq().map(() => false);
  private advCh: EqChannel[] = defaultAdvEq().map(() => 'stereo');
  private advShape: string[] = defaultAdvEq().map(() => '');
  private advKey = '';

  private restoreProc: AirRestore;
  private sat: Saturator;
  private comp: GlueCompressor;
  private trans: TransientShaper;
  private widthProc: StereoWidth;
  private deharsh: DeHarsh;
  private stems: StemLanes;
  private clip = new Clipper();
  private limiter: Limiter;
  /** Each sample's song position, delayed as the audio is by the time it fades. */
  private posDelay = new PositionDelay(AirRestore.latency + Saturator.latency);

  /** Where each knob is gliding to, and how far it has got. */
  private knobs: Record<keyof MacroValues, Slewed>;
  private restore: Slewed;
  private balance: Slewed;       // dB, -3..+3
  private stagingGain: Slewed;   // linear
  private outputGain: Slewed;    // linear
  private refGain: Slewed;       // linear, REF (bypass) output gain
  private level: Slewed;         // dB, the LEVEL fader while a pass holds it

  /** What each knob stands at for the stretch being worked on: its own place plus its ride. */
  private at: MacroValues = { tone: 0, shape: 0, air: 0, smooth: 0, character: 0, density: 0, impact: 0, width: 1 };
  private rides: Partial<Record<RideKey, RideReader>> = {};
  /** At least one knob rides. */
  private riding = false;
  /** The rides changed: `at` is worked out afresh. */
  private restale = false;
  /** The song position the next sample in is expected at. */
  private nextPos = 0;
  /** The LEVEL ride's gain across the grid cell last asked for. */
  private levelCell = -1;
  private levelFrom = 1;
  private levelTo = 1;

  /** Samples from input to output: the same at every setting. */
  readonly latency: number;

  /** False when the chain runs without its output stages (offline). */
  private readonly useLimiter: boolean;
  private readonly useClipper: boolean;

  /**
   * `limiter: false` and `clipper: false` leave the output stages out:
   * offline renders run the chain up to the output gain and then solve the
   * loudness through a clipper and limiter of their own.
   */
  constructor(fs: number, blockSize = 128, opts: { limiter?: boolean; clipper?: boolean } = {}) {
    this.fs = fs;
    const slewCoef = 1 - Math.exp(-blockSize / (fs * (SLEW_MS / 1000)));
    this.restoreProc = new AirRestore(fs);
    this.sat = new Saturator(fs);
    this.comp = new GlueCompressor(fs);
    this.trans = new TransientShaper(fs);
    this.widthProc = new StereoWidth(fs);
    this.deharsh = new DeHarsh(fs);
    this.stems = new StemLanes(fs);
    this.limiter = new Limiter(fs);
    this.useLimiter = opts.limiter ?? true;
    this.useClipper = opts.clipper ?? true;
    this.latency = AirRestore.latency + Saturator.latency
      + (this.useClipper ? Clipper.latency : 0)
      + (this.useLimiter ? this.limiter.latency : 0);

    this.hpfL.setHighpass(fs, 18, 0.707);
    this.hpfR.setHighpass(fs, 18, 0.707);

    this.knobs = {
      tone: new Slewed(0, slewCoef), shape: new Slewed(0, slewCoef), air: new Slewed(0, slewCoef),
      smooth: new Slewed(0, slewCoef), character: new Slewed(0, slewCoef), density: new Slewed(0, slewCoef),
      impact: new Slewed(0, slewCoef), width: new Slewed(1, slewCoef),
    };
    this.restore = new Slewed(0, slewCoef);
    this.balance = new Slewed(0, slewCoef);
    this.stagingGain = new Slewed(1, slewCoef);
    this.outputGain = new Slewed(1, slewCoef);
    this.refGain = new Slewed(1, slewCoef);
    this.level = new Slewed(0, slewCoef);
    this.applyEq();
    this.limiter.setCeiling(this.p.ceilingDb);
    this.clip.setCeiling(this.p.ceilingDb);
  }

  setParams(p: ChainParams): void {
    // REF passes these by: whatever they still hold is from when it went on.
    if (this.p.bypass && !p.bypass) this.resetSkippedByRef();
    this.p = { ...p };
    for (const k of RIDE_KNOBS) this.knobs[k].set(p[k]);
    this.level.set(p.levelDb ?? 0);
    this.takeRides(p);
    this.restore.set(p.airRestore ?? 0);
    this.balance.set(p.balanceDb);
    this.stagingGain.set(dbToLin(p.stagingGainDb));
    this.outputGain.set(dbToLin(p.outputGainDb));
    this.refGain.set(dbToLin(p.refOutputGainDb));
    this.limiter.setCeiling(p.ceilingDb);
    this.limiter.deltaMode = p.limiterDelta && !p.bypass;
    this.clip.setCeiling(p.ceilingDb);
    this.clip.setMode(p.clipMode ?? 'off');
    this.restoreProc.setCutoff(p.airRestoreHz ?? 16000);
    this.widthProc.setBassMono(p.bassMono);
    this.stems.setTrims(p.stemBassDb ?? 0, p.stemDrumsDb ?? 0, p.stemVocalDb ?? 0, p.stemAirDb ?? 0);
    this.rebuildStaticEq(p);
  }

  /**
   * The rides as they now stand. Changed while the song plays (a pass just
   * landed, a point was moved), a knob carries on from where it is: what
   * its ride gave it a moment ago goes into its own glide, and wears off
   * from there onto the new line.
   */
  private takeRides(p: ChainParams): void {
    const next = p.rides ?? {};
    const sec = this.nextPos / this.fs;
    for (const k of RIDE_KEYS) {
      const had = this.rides[k];
      const lane = next[k];
      if (sameLane(had?.lane, lane)) continue;
      const now = lane && lane.length >= 2 ? new RideReader(lane) : undefined;
      const s = k === 'level' ? this.level : this.knobs[k];
      s.current = rideClamp(k, s.current + (had ? had.at(sec) : 0)) - (now ? now.at(sec) : 0);
      this.rides[k] = now;
      this.restale = true;
    }
    this.riding = RIDE_KNOBS.some((k) => this.rides[k] !== undefined);
    if (this.restale) this.levelCell = -1;
  }

  private slewed(): Slewed[] {
    return [...RIDE_KNOBS.map((k) => this.knobs[k]), this.restore, this.balance,
      this.stagingGain, this.outputGain, this.refGain, this.level];
  }

  /** Jump all slewed params straight to target (offline render start). */
  snapParams(): void {
    for (const s of this.slewed()) s.current = s.target;
    for (const k of RIDE_KNOBS) this.at[k] = this.knobs[k].current;
    this.applyEq();
    this.applyDynamics();
  }

  /** The stages REF leaves out (the ones it runs keep their delays, so REF and the master stay in step). */
  private resetSkippedByRef(): void {
    for (const b of [this.hpfL, this.hpfR, this.tiltLoL, this.tiltLoR, this.tiltHiL, this.tiltHiR,
      this.shapeAL, this.shapeAR, this.shapeBL, this.shapeBR, this.airL, this.airR,
      ...this.matchL, ...this.matchR, ...this.advL, ...this.advR]) b.reset();
    this.comp.reset();
    this.trans.reset();
    this.widthProc.reset();
    this.deharsh.reset();
    this.stems.reset();
  }

  reset(): void {
    this.resetSkippedByRef();
    this.restoreProc.reset();
    this.sat.reset();
    this.clip.reset();
    this.limiter.reset();
    this.posDelay.reset();
  }

  get meters(): ChainMeters {
    return {
      compGrDb: this.comp.grDb, limiterGrDb: this.limiter.grDb,
      deharshGrDb: this.deharsh.grDb, clipGrDb: this.clip.grDb,
    };
  }

  /** Retunes the match/advanced EQ banks when their specs change. */
  private rebuildStaticEq(p: ChainParams): void {
    const fs = this.fs;
    const matchKey = (p.matchEqGains ?? []).join(',');
    if (matchKey !== this.matchKey) {
      this.matchKey = matchKey;
      const gains = p.matchEqGains ?? [];
      for (let i = 0; i < MATCH_EQ_CENTERS.length; i++) {
        const g = gains[i] ?? 0;
        const on = Math.abs(g) >= MATCH_MIN_DB;
        const bl = this.matchL[i], br = this.matchR[i];
        if (on && !this.matchOn[i]) { bl.reset(); br.reset(); }
        this.matchOn[i] = on;
        if (!on) continue;
        tuneMatch(bl, fs, i, g);
        br.copyCoefficientsFrom(bl);
      }
    }
    const bands = p.advEq ?? [];
    const advKey = bands
      .map((b) => `${b.on ? 1 : 0}:${b.type}:${b.ch ?? 'stereo'}:${b.freq.toFixed(0)}:${b.gainDb.toFixed(2)}:${b.q.toFixed(2)}`)
      .join('|');
    if (advKey !== this.advKey) {
      this.advKey = advKey;
      for (let i = 0; i < this.advL.length; i++) {
        const band = bands[i];
        const on = eqBandActive(band);
        const bl = this.advL[i], br = this.advR[i];
        const ch: EqChannel = band?.ch ?? 'stereo';
        // A band that returns, or changes what it is, starts clean: its old
        // state belongs to another filter (or another signal).
        const shape = band ? `${band.type}:${ch}` : '';
        if (on && (!this.advOn[i] || shape !== this.advShape[i])) { bl.reset(); br.reset(); }
        this.advOn[i] = on;
        this.advCh[i] = ch;
        this.advShape[i] = shape;
        if (!on) continue;
        tuneBand(bl, fs, band);
        br.copyCoefficientsFrom(bl);
      }
    }
  }

  private applyEq(): void {
    const fs = this.fs;
    tuneTone(this.tiltLoL, this.tiltHiL, fs, this.at.tone);
    this.tiltLoR.copyCoefficientsFrom(this.tiltLoL);
    this.tiltHiR.copyCoefficientsFrom(this.tiltHiL);

    tuneShape(this.shapeAL, this.shapeBL, fs, this.at.shape);
    this.shapeAR.copyCoefficientsFrom(this.shapeAL);
    this.shapeBR.copyCoefficientsFrom(this.shapeBL);

    tuneAir(this.airL, fs, this.at.air);
    this.airR.copyCoefficientsFrom(this.airL);
  }

  private applyDynamics(): void {
    this.sat.setDrive(this.at.character);
    this.comp.setAmount(this.at.density);
    this.trans.setAmount(this.at.impact);
    this.widthProc.setWidth(this.at.width);
    this.deharsh.setAmount(this.at.smooth);
    this.restoreProc.setAmount(this.restore.current);
  }

  /** Turns every knob to where it stands at `sec` of the song: its own place, plus its ride. */
  private turnTo(sec: number): void {
    const { at, knobs, rides } = this;
    let eq = false, dyn = false;
    for (const k of EQ_KNOBS) {
      const r = rides[k];
      const v = r ? rideClamp(k, knobs[k].current + r.at(sec)) : knobs[k].current;
      if (v !== at[k]) { at[k] = v; eq = true; }
    }
    for (const k of DYN_KNOBS) {
      const r = rides[k];
      const v = r ? rideClamp(k, knobs[k].current + r.at(sec)) : knobs[k].current;
      if (v !== at[k]) { at[k] = v; dyn = true; }
    }
    if (eq) this.applyEq();
    if (dyn) this.applyDynamics();
  }

  /**
   * Processes a block in place. `positionSamples` is the absolute song
   * position of the first sample going IN (the trim and fades find their
   * place from it, however late the sample comes out).
   * A block that wraps a loop passes its runs instead: `spans` holds
   * [block offset, source position, length] per run, `spanCount` of them.
   */
  processBlock(
    L: Float32Array, R: Float32Array, start: number, len: number, positionSamples: number,
    spans?: ArrayLike<number>, spanCount = 0,
  ): void {
    const p = this.p;

    let eqDirty = this.restale;
    for (const k of EQ_KNOBS) eqDirty = this.knobs[k].tick() || eqDirty;
    let dynDirty = this.restale;
    for (const k of DYN_KNOBS) dynDirty = this.knobs[k].tick() || dynDirty;
    dynDirty = this.restore.tick() || dynDirty;
    this.restale = false;
    if (this.riding) {
      // The knobs are turned stretch by stretch, below; AIR RESTORE doesn't ride.
      this.restoreProc.setAmount(this.restore.current);
    } else {
      if (eqDirty) { for (const k of EQ_KNOBS) this.at[k] = this.knobs[k].current; this.applyEq(); }
      if (dynDirty) { for (const k of DYN_KNOBS) this.at[k] = this.knobs[k].current; this.applyDynamics(); }
    }
    this.level.tick();
    this.balance.tick();
    this.stagingGain.tick();
    this.outputGain.tick();
    this.refGain.tick();

    const staging = this.stagingGain.current;
    const output = this.outputGain.current;

    // The channels themselves, repaired first (REF hears the repair too:
    // it is the source as it should have arrived).
    const fix = p.sourceFix;
    if (fix === 'left') { for (let i = start; i < start + len; i++) R[i] = L[i]; }
    else if (fix === 'right') { for (let i = start; i < start + len; i++) L[i] = R[i]; }
    else if (fix === 'flip') { for (let i = start; i < start + len; i++) R[i] = -R[i]; }

    if (p.bypass) {
      // Reference mode: the loudness-matched raw signal through the same
      // limiter, and through the same delays, so REF and the master play
      // in step.
      const g = staging * this.refGain.current;
      for (let i = start; i < start + len; i++) { L[i] *= g; R[i] *= g; }
      this.restoreProc.processBlock(L, R, start, len, false);
      this.sat.processBlock(L, R, start, len, false);
      // (REF is the source as it came: no ride moves its level.)
      this.applyTrimFades(L, R, start, len, positionSamples, spans, spanCount, false);
      if (this.useClipper) this.clip.processBlock(L, R, start, len, false);
      if (this.useLimiter) this.limiter.processBlock(L, R, start, len);
      return;
    }

    for (let i = start; i < start + len; i++) { L[i] *= staging; R[i] *= staging; }

    if (this.riding) this.eachRun(start, len, positionSamples, spans, spanCount, this.rideRun, L, R);
    else this.stages(L, R, start, len);

    this.applyTrimFades(L, R, start, len, positionSamples, spans, spanCount, true);

    for (let i = start; i < start + len; i++) { L[i] *= output; R[i] *= output; }

    if (this.useClipper) this.clip.processBlock(L, R, start, len);
    if (this.useLimiter) this.limiter.processBlock(L, R, start, len);
  }

  /**
   * Calls `run` for every stretch of the block that follows on in the song,
   * with its place there: one stretch as a rule, several when a loop wraps.
   */
  private eachRun(
    start: number, len: number, positionSamples: number, spans: ArrayLike<number> | undefined, spanCount: number,
    run: (off: number, n: number, pos: number, L: Float32Array, R: Float32Array) => void, L: Float32Array, R: Float32Array,
  ): void {
    if (!spans || spanCount <= 1) { run(start, len, positionSamples, L, R); return; }
    let done = 0;
    for (let k = 0; k < spanCount; k++) {
      const n = spans[3 * k + 2];
      run(start + spans[3 * k], n, spans[3 * k + 1], L, R);
      done += n;
    }
    // Past the last run (the end of the song): positions carry on.
    if (done < len) run(start + done, len - done, positionSamples + done, L, R);
  }

  /** One stretch of a ridden song: the knobs turn at every RIDE_GRID samples of it, wherever the blocks fall. */
  private rideRun = (off: number, n: number, pos: number, L: Float32Array, R: Float32Array): void => {
    const end = off + n;
    while (off < end) {
      const cell = Math.floor(pos / RIDE_GRID);
      const take = Math.min(end - off, (cell + 1) * RIDE_GRID - pos);
      this.turnTo(((cell + 0.5) * RIDE_GRID) / this.fs);
      this.stages(L, R, off, take);
      off += take;
      pos += take;
    }
  };

  /** Everything the knobs work on, from the high-pass to WIDTH, as they now stand. */
  private stages(L: Float32Array, R: Float32Array, start: number, len: number): void {
    this.hpfL.processBlock(L, start, len);
    this.hpfR.processBlock(R, start, len);
    this.restoreProc.processBlock(L, R, start, len);
    this.tiltLoL.processBlock(L, start, len);
    this.tiltLoR.processBlock(R, start, len);
    this.tiltHiL.processBlock(L, start, len);
    this.tiltHiR.processBlock(R, start, len);
    this.shapeAL.processBlock(L, start, len);
    this.shapeAR.processBlock(R, start, len);
    this.shapeBL.processBlock(L, start, len);
    this.shapeBR.processBlock(R, start, len);
    this.airL.processBlock(L, start, len);
    this.airR.processBlock(R, start, len);

    for (let i = 0; i < this.matchL.length; i++) {
      if (!this.matchOn[i]) continue;
      this.matchL[i].processBlock(L, start, len);
      this.matchR[i].processBlock(R, start, len);
    }
    for (let i = 0; i < this.advL.length; i++) {
      if (!this.advOn[i]) continue;
      const ch = this.advCh[i];
      if (ch === 'stereo') {
        this.advL[i].processBlock(L, start, len);
        this.advR[i].processBlock(R, start, len);
      } else {
        // Mid or side only: the filter's change to that component goes
        // back onto both channels (with the sides' sign for a side band).
        const bq = this.advL[i];
        const sgn = ch === 'mid' ? 1 : -1;
        for (let k = start; k < start + len; k++) {
          const c = 0.5 * (L[k] + sgn * R[k]);
          const d = bq.process(c) - c;
          L[k] += d;
          R[k] += sgn * d;
        }
      }
    }

    this.stems.processBlock(L, R, start, len);
    this.deharsh.processBlock(L, R, start, len);
    this.sat.processBlock(L, R, start, len);
    this.comp.processBlock(L, R, start, len);
    this.trans.processBlock(L, R, start, len);

    // Balance ahead of WIDTH, so the mid and the side are split from a
    // centred image. Behind it, the trim pulled bass that BASS MONO had just
    // centred over to the other side, and a wider or narrower setting had
    // already stretched or shrunk the lean it was measured to take out.
    const balDb = this.balance.current;
    if (Math.abs(balDb) > 0.001) {
      const gL = dbToLin(-balDb / 2);
      const gR = dbToLin(balDb / 2);
      for (let i = start; i < start + len; i++) { L[i] *= gL; R[i] *= gR; }
    }
    this.widthProc.processBlock(L, R, start, len);
  }

  /**
   * The trim, the fades and the LEVEL ride. Every input sample's song
   * position goes into a delay as long as the stages before this one; what
   * comes out is the position of the sample now at hand. Positions come run
   * by run when a loop wraps in the block, so the loop fades (and rides)
   * exactly where the song does.
   */
  private applyTrimFades(
    L: Float32Array, R: Float32Array, start: number, len: number, positionSamples: number,
    spans: ArrayLike<number> | undefined, spanCount: number, levelled: boolean,
  ): void {
    const p = this.p;
    const shaped = p.fadeInSec > 0 || p.fadeOutSec > 0 || p.trimStartSec > 0 || p.trimEndSec > 0;
    const ride = levelled ? this.rides.level : undefined;
    const held = levelled ? this.level.current : 0;
    const heldGain = held === 0 ? 1 : dbToLin(held);
    const fs = this.fs;
    const delay = this.posDelay;
    const run = (off: number, n: number, pos: number) => {
      this.nextPos = pos + n;
      if (!shaped && !ride && heldGain === 1) {
        for (let i = 0; i < n; i++) delay.push(pos + i);
        return;
      }
      for (let i = 0; i < n; i++) {
        const at = delay.push(pos + i);
        let g = shaped ? trimFadeGain(at / fs, p) : 1;
        if (ride) g *= this.rideGain(ride, at);
        if (heldGain !== 1) g *= heldGain;
        L[off + i] *= g;
        R[off + i] *= g;
      }
    };
    this.eachRun(start, len, positionSamples, spans, spanCount, run, L, R);
  }

  /** The LEVEL ride's gain at a song position: exact on its grid, a straight line between. */
  private rideGain(ride: RideReader, pos: number): number {
    const cell = Math.floor(pos / LEVEL_GRID);
    if (cell !== this.levelCell) {
      this.levelCell = cell;
      this.levelFrom = dbToLin(ride.at((cell * LEVEL_GRID) / this.fs));
      this.levelTo = dbToLin(ride.at(((cell + 1) * LEVEL_GRID) / this.fs));
    }
    return this.levelFrom + (this.levelTo - this.levelFrom) * (pos / LEVEL_GRID - cell);
  }
}
