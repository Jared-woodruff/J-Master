// Compare versions: the takes of one song, all running from one clock. Every
// take plays all the time, in step, and only the one being listened to is let
// through: a switch is a crossfade between two sounds that are already
// running, so it lands on the same spot, at once.
import type { SongSection } from './engine';

/** The same time in every take, or each take's own hook, or its own ending. */
export type TakePlace = 'time' | 'hook' | 'end';

/** One take up as the other goes down, in a straight line: what they share holds its level. */
export const SWITCH_SEC = 0.015;
export const HOOK_SEC = 16;
export const ENDING_SEC = 12;
/** The quiet before a place comes round again: after an ending, long enough to hear that it ended. */
const HOOK_REST_SEC = 0.4, ENDING_REST_SEC = 1.2;
/** Takes brought to a new common loudness get there in this long. */
const LEVEL_SEC = 0.06;
/** A start this far ahead is the same start for every take, whatever this thread is doing. */
const LEAD_SEC = 0.05;
/** A fade begins past what the audio thread has already rendered, or its first step is a click. */
const FADE_LEAD_SEC = 0.01;
/** The next time round is set up this long before it comes. */
const AHEAD_SEC = 1.5;

export interface TakeSpan { id: number; durationSec: number; hookSec: number }

/** Where in each take a place is, and how it is played. */
export interface Stage {
  place: TakePlace;
  /** Where the place begins in each take, s. Below zero for a take shorter than the place: it comes in that much later. */
  starts: ReadonlyMap<number, number>;
  lengthSec: number;
  restSec: number;
}

/** Where `place` begins in a take, s. */
export function startIn(place: TakePlace, t: Omit<TakeSpan, 'id'>): number {
  return place === 'time' ? 0 : place === 'hook' ? t.hookSec : t.durationSec - ENDING_SEC;
}

export function stageOf(place: TakePlace, takes: readonly TakeSpan[]): Stage {
  return {
    place,
    starts: new Map(takes.map((t) => [t.id, startIn(place, t)])),
    lengthSec: place === 'hook' ? HOOK_SEC : place === 'end' ? ENDING_SEC : Math.max(0, ...takes.map((t) => t.durationSec)),
    restSec: place === 'hook' ? HOOK_REST_SEC : place === 'end' ? ENDING_REST_SEC : 0,
  };
}

/** Shorter than this, a peak is a hit rather than a part. */
const MIN_PEAK_SEC = 5;

/**
 * Where a take's hook begins: the loudest of its PEAK parts, or in a song
 * without one its loudest stretch. The hook always fits before the end.
 */
export function hookStart(
  durationSec: number, sections: readonly SongSection[],
  lane: { stepSec: number; values: ArrayLike<number> } | null,
): number {
  const latest = Math.max(0, durationSec - HOOK_SEC);
  /** Mean energy from `a` to `b`, from the 3 s windows that lie inside. */
  const loud = (a: number, b: number): number => {
    if (!lane) return 0;
    let e = 0, n = 0;
    for (let i = Math.max(0, Math.ceil((a + 1.5) / lane.stepSec)); i * lane.stepSec <= b - 1.5 && i < lane.values.length; i++) {
      e += Math.pow(10, lane.values[i] / 10);
      n++;
    }
    return n > 0 ? e / n : 0;
  };
  let at = -1, best = -1;
  for (const s of sections) {
    if (s.label !== 'PEAK' || s.endSec - s.startSec < MIN_PEAK_SEC) continue;
    const e = loud(s.startSec, s.endSec);
    if (e > best) { best = e; at = s.startSec; }
  }
  if (at >= 0) return Math.min(at, latest);
  if (!lane) return latest / 3;
  for (let t = 0; t <= latest; t += lane.stepSec) {
    const e = loud(t, t + HOOK_SEC);
    if (e > best) { best = e; at = t; }
  }
  return Math.max(0, at);
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Where the place began in this take when it was started. */
  start: number;
  /** The last move of its gain: known here, so the next one starts from exactly where it is. */
  fade: { from: number; to: number; at: number; sec: number };
}
/** One time through the place: every take, started together. */
interface Round {
  place: TakePlace;
  /** When it starts, on the audio clock, and where in the place that is. */
  at: number;
  from: number;
  /** It comes in half-way through the songs, so it was faded in. */
  soft: boolean;
  bus: GainNode;
  voices: Map<number, Voice>;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export class TakesPlayer {
  private ctx: AudioContext | null = null;
  private takes = new Map<number, { buffer: AudioBuffer; level: number }>();
  private stage: Stage = stageOf('time', []);
  private on: number | null = null;
  /** The one playing, then the one that comes after it once it is set up. */
  private rounds: Round[] = [];
  /** Where in the place it stands while nothing plays. */
  private at = 0;
  /** Bumped by every play and pause: a start still waiting for the audio to wake then knows it is stale. */
  private turn = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  playing = false;
  /** Told when the whole song has played out. */
  onEnded: () => void = () => undefined;

  constructor(private readonly output: () => Promise<AudioContext>) {}

  /** A take that can be heard from now on, `level` (at most 1) being what brings it to the common loudness. */
  load(id: number, buffer: AudioBuffer, level = 1): void {
    this.takes.set(id, { buffer, level });
  }

  drop(id: number): void {
    for (const r of this.rounds) {
      const v = r.voices.get(id);
      if (!v) continue;
      const at = this.soon();
      fadeTo(v, 0, at, SWITCH_SEC);
      v.src.stop(at + SWITCH_SEC);
      r.voices.delete(id);
    }
    this.takes.delete(id);
    if (this.on === id) this.on = null;
    if (this.takes.size === 0) this.clear();
  }

  clear(): void {
    this.pause();
    this.takes.clear();
    this.on = null;
    this.at = 0;
  }

  setLevels(levels: ReadonlyMap<number, number>): void {
    for (const [id, level] of levels) {
      const t = this.takes.get(id);
      if (t) t.level = level;
    }
    this.aim(LEVEL_SEC);
  }

  /** Lets this take through instead of the one there was. */
  select(id: number): void {
    if (this.on === id) return;
    this.on = id;
    this.aim(SWITCH_SEC);
  }

  /**
   * Another place, or the same one with other takes in it. Without `at`
   * whatever is playing plays on, and a take that is new joins it in step.
   */
  setStage(stage: Stage, at?: number): void {
    const cur = this.rounds[0];
    // A place that moved under a take that is playing it: from the same spot again.
    const moved = !!cur && [...cur.voices].some(([id, v]) => {
      const start = stage.starts.get(id);
      return start !== undefined && Math.abs(start - v.start) > 1e-6;
    });
    const to = at ?? (moved ? this.position() : null);
    this.stage = stage;
    if (to !== null) { this.go(to); return; }
    this.at = Math.min(this.at, stage.lengthSec);
    for (const r of this.rounds) for (const id of this.takes.keys()) this.join(r, id);
  }

  /** To a moment of the place, s from its beginning. */
  go(at: number): void {
    const to = Math.max(0, Math.min(this.stage.lengthSec, Number.isFinite(at) ? at : 0));
    this.at = to;
    if (!this.ctx || this.rounds.length === 0) return;
    const start = this.ctx.currentTime + LEAD_SEC;
    for (const r of this.rounds) this.retire(r, start);
    this.rounds = [];
    this.begin(start, to);
  }

  /** Where in the place it is, s. */
  position(): number { return this.positionAt(0); }

  /** The same as it reaches the ear: the clock runs ahead of the speakers. */
  heard(): number { return this.positionAt(this.ctx?.outputLatency || this.ctx?.baseLatency || 0); }

  private positionAt(lag: number): number {
    if (!this.playing || !this.ctx || this.rounds.length === 0) return this.at;
    const now = this.ctx.currentTime - lag;
    const next = this.rounds[1];
    const r = next && next.at <= now ? next : this.rounds[0];
    return Math.min(this.stage.lengthSec, r.from + Math.max(0, now - r.at));
  }

  async play(): Promise<void> {
    if (this.playing || this.takes.size === 0) return;
    this.playing = true;
    const turn = ++this.turn;
    try {
      const ctx = await this.output();
      if (turn !== this.turn) return;
      this.ctx = ctx;
      if (ctx.state !== 'running') await ctx.resume();
      if (turn !== this.turn) return;
    } catch (err) {
      if (turn === this.turn) this.playing = false;
      throw err;
    }
    this.begin(this.ctx.currentTime + LEAD_SEC, this.at);
    this.timer = setInterval(() => this.pump(), 100);
  }

  pause(): void {
    if (!this.playing) return;
    this.at = this.position();
    this.playing = false;
    this.turn++;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const r of this.rounds) this.retire(r, this.soon());
    this.rounds = [];
  }

  /** Keeps the clock's appointments: the next time round, or the end of the song. */
  pump(): void {
    if (!this.playing || !this.ctx || this.rounds.length === 0) return;
    const now = this.ctx.currentTime;
    if (this.stage.place === 'time') {
      if (now < this.endOf(this.rounds[0])) return;
      this.pause();
      this.at = 0;
      this.onEnded();
      return;
    }
    while (this.rounds.length > 1 && this.rounds[1].at <= now) this.rounds.shift();
    const again = this.endOf(this.rounds[this.rounds.length - 1]) + this.stage.restSec;
    if (again - now < AHEAD_SEC) this.begin(Math.max(again, now + LEAD_SEC), 0);
  }

  private endOf(r: Round): number {
    const length = r.place === 'hook' ? HOOK_SEC : r.place === 'end' ? ENDING_SEC : this.stage.lengthSec;
    return r.at + length - r.from;
  }

  private soon(): number { return this.ctx!.currentTime + FADE_LEAD_SEC; }

  /** To a whole sample. Started between two of them, a take is interpolated from there on, and loses top end the others keep. */
  private grid(sec: number): number {
    const fs = this.ctx!.sampleRate;
    return Math.round(sec * fs) / fs;
  }

  private begin(startAt: number, startFrom: number): void {
    const ctx = this.ctx!, place = this.stage.place;
    const at = this.grid(startAt), from = this.grid(startFrom);
    const bus = ctx.createGain();
    bus.connect(ctx.destination);
    // Coming in half-way through a song would click. Its own beginning is
    // left as it is: whether THAT clicks is what you are listening for.
    const soft = from > 0 || place !== 'time';
    if (soft) {
      bus.gain.setValueAtTime(0, at);
      bus.gain.linearRampToValueAtTime(1, at + SWITCH_SEC);
    }
    const r: Round = { place, at, from, soft, bus, voices: new Map() };
    // A hook is left half-way too. An ending ends as the file does.
    if (place === 'hook') {
      const end = this.endOf(r);
      bus.gain.setValueAtTime(1, Math.max(at + SWITCH_SEC, end - SWITCH_SEC));
      bus.gain.linearRampToValueAtTime(0, Math.max(at + SWITCH_SEC, end));
    }
    this.rounds.push(r);
    for (const id of this.takes.keys()) this.join(r, id);
  }

  /** Starts a take in a round: with the others, or, when they are under way, where they will be by then. */
  private join(r: Round, id: number): void {
    const ctx = this.ctx!, take = this.takes.get(id), start = this.stage.starts.get(id);
    if (!take || start === undefined || r.voices.has(id)) return;
    let when = Math.max(r.at, this.grid(ctx.currentTime + LEAD_SEC / 2));
    let offset = this.grid(start) + r.from + (when - r.at);
    if (offset < 0) { when -= offset; offset = 0; }
    const left = this.endOf(r) - when;
    if (offset >= take.buffer.duration || left <= 0) return;
    const src = ctx.createBufferSource();
    src.buffer = take.buffer;
    const gain = ctx.createGain();
    const level = id === this.on ? take.level : 0;
    gain.gain.value = level;
    src.connect(gain);
    gain.connect(r.bus);
    src.onended = () => { src.disconnect(); gain.disconnect(); };
    if (r.place === 'time') src.start(when, offset);
    else src.start(when, offset, left);
    r.voices.set(id, { src, gain, start, fade: { from: level, to: level, at: 0, sec: 0 } });
  }

  /** Every take to where it should be: the chosen one at its level, the rest out. */
  private aim(sec: number): void {
    for (const r of this.rounds) {
      for (const [id, v] of r.voices) fadeTo(v, id === this.on ? this.takes.get(id)?.level ?? 0 : 0, this.soon(), sec);
    }
  }

  /** Lets a round go at `t`, without a click. */
  private retire(r: Round, t: number): void {
    const up = r.soft ? clamp01((t - r.at) / SWITCH_SEC) : 1;
    const down = r.place === 'hook' ? clamp01((this.endOf(r) - t) / SWITCH_SEC) : 1;
    r.bus.gain.cancelAndHoldAtTime(t);
    r.bus.gain.setValueAtTime(Math.min(up, down), t);
    r.bus.gain.linearRampToValueAtTime(0, t + SWITCH_SEC);
    for (const v of r.voices.values()) v.src.stop(t + SWITCH_SEC);
  }
}

/** To `to` in a straight line, from wherever an earlier fade has got to by `at`. */
function fadeTo(v: Voice, to: number, at: number, sec: number): void {
  const f = v.fade;
  if (f.to === to) return;
  const from = f.sec > 0 ? f.from + (f.to - f.from) * clamp01((at - f.at) / f.sec) : f.to;
  const p = v.gain.gain;
  p.cancelAndHoldAtTime(at);
  p.setValueAtTime(from, at);
  p.linearRampToValueAtTime(to, at + sec);
  v.fade = { from, to, at, sec };
}
