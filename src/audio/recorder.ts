// The microphone for your recordings: opens it as it is (no echo canceller, no automatic
// gain: those are for calls, and ruin a voice), shows how loud it is, and
// gathers what the audio thread recorded into one piece. The audio thread
// does the recording itself, in step with the song (worklet/processor.ts).
import type { Run } from '../lib/desk';

export interface InputDevice { id: string; label: string }

export interface OpenInput extends InputDevice {
  /** What the system says it takes from the air to here, s. */
  latencySec: number;
}

export interface Recording {
  l: Float32Array;
  /** The same array as `l` when one channel came in. */
  r: Float32Array;
  runs: Run[];
  /** The recorded sample at which the song stopped rolling. */
  stop: number;
  /** Samples from the song going in to its echo coming back (see cutRecording). */
  late: number;
}

/** Where to start recording, in samples of the song, and what to count (lib/desk.ts, punchIn). */
export interface Roll {
  roll: number;
  counts: readonly number[];
  /** The song itself stays silent: only the count is heard. */
  quiet?: boolean;
}

/** The waveform of a recording under way: a low and a high per piece, each at its place in the song. */
export interface LiveWave { at: number[]; lo: number[]; hi: number[]; piece: number }

/** The page's own part of the way in: the stream's buffers between the driver and the audio thread, s. */
const STREAM_SEC = 0.01;
/** However late the ears are: what is recorded past the stop reaches this far. */
const TAIL_SEC = 0.75;

export const inputProblem = (err: unknown): 'blocked' | 'none' | 'busy' => {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'busy';
};

export class Recorder {
  input: OpenInput | null = null;
  /** The microphone was unplugged, or taken away. */
  onLost: (() => void) | null = null;
  live: LiveWave = { at: [], lo: [], hi: [], piece: 1024 };

  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private meter: AnalyserNode | null = null;
  private heard: Float32Array<ArrayBuffer> = new Float32Array(2048);
  private opening = 0;
  /** The way in of the microphone in use, or last in use: what it recorded is still timed by it once it is gone. */
  private latencySec = 0;
  private pieces: { l: Float32Array; r: Float32Array | null }[] = [];
  private finish: ((r: Recording) => void) | null = null;

  constructor(private ctx: AudioContext, private node: AudioWorkletNode) {}

  /** The microphones there are. (Their names are only told once one has been opened.) */
  static async devices(): Promise<InputDevice[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    // "Default" and "Communications" stand for one of the others.
    const own = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.deviceId !== '');
    return own.map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' }));
  }

  /** Opens a microphone (null: the system's own choice). Null when a later call, or a close, overtook this one. */
  async open(id: string | null): Promise<OpenInput | null> {
    const mine = ++this.opening;
    this.release();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(id ? { deviceId: { exact: id } } : {}),
          echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 },
        },
      });
    } catch (err) {
      // Nobody waits any more for one that was overtaken.
      if (mine !== this.opening) return null;
      throw err;
    }
    if (mine !== this.opening) { stream.getTracks().forEach((t) => t.stop()); return null; }
    const track = stream.getAudioTracks()[0];
    const set = track.getSettings() as MediaTrackSettings & { latency?: number };
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.source.connect(this.node, 0, 0);
    this.meter ??= new AnalyserNode(this.ctx, { fftSize: 2048 });
    this.source.connect(this.meter);
    track.onended = () => { if (this.stream === stream) { this.release(); this.onLost?.(); } };
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (mine !== this.opening) return null;
    this.latencySec = (set.latency ?? 0.01) + STREAM_SEC;
    this.input = { id: set.deviceId ?? id ?? '', label: track.label || 'Microphone', latencySec: this.latencySec };
    return this.input;
  }

  close(): void {
    this.opening++;
    this.release();
  }

  private release(): void {
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.stream = null;
    this.input = null;
  }

  /** The loudest sample of the last 43 ms, dBFS. */
  peakDb(): number {
    if (!this.source || !this.meter) return -Infinity;
    this.meter.getFloatTimeDomainData(this.heard);
    let peak = 0;
    for (let i = 0; i < this.heard.length; i++) { const a = Math.abs(this.heard[i]); if (a > peak) peak = a; }
    return 20 * Math.log10(peak);
  }

  /** How long a sample of the song takes to be heard and answered, in samples. */
  late(chainSec: number, offsetSec: number): number {
    const out = Number.isFinite(this.ctx.outputLatency) && this.ctx.outputLatency > 0 ? this.ctx.outputLatency : this.ctx.baseLatency || 0;
    return Math.round((chainSec + out + this.latencySec + offsetSec) * this.ctx.sampleRate);
  }

  /** Rolls. The promise is kept when the song has stopped, whatever stopped it. */
  record(o: Roll, late: () => number): Promise<Recording> {
    this.pieces = [];
    this.live = { at: [], lo: [], hi: [], piece: 1024 };
    this.lateNow = late;
    return new Promise((resolve) => {
      this.finish = resolve;
      this.node.port.postMessage({
        type: 'record', roll: o.roll, counts: [...o.counts], quiet: !!o.quiet, tail: Math.round(TAIL_SEC * this.ctx.sampleRate),
      });
    });
  }
  private lateNow: () => number = () => 0;

  /** A message of the audio thread's about the recording. */
  take(d: { type: 'taped'; l: Float32Array; r: Float32Array | null; pos: number } | { type: 'tape-end'; total: number; runs: number[]; stop: number }): void {
    if (d.type === 'taped') {
      if (!this.finish) return;
      this.pieces.push({ l: d.l, r: d.r });
      let lo = 0, hi = 0;
      for (const x of [d.l, d.r]) if (x) for (let i = 0; i < x.length; i++) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
      this.live.at.push(d.pos - this.lateNow());
      this.live.lo.push(lo);
      this.live.hi.push(hi);
      return;
    }
    const done = this.finish;
    if (!done) return;
    this.finish = null;
    const n = this.pieces.reduce((s, p) => s + p.l.length, 0);
    const two = this.pieces.some((p) => p.r);
    const l = new Float32Array(n), r = two ? new Float32Array(n) : l;
    let at = 0;
    for (const p of this.pieces) { l.set(p.l, at); if (two) r.set(p.r ?? p.l, at); at += p.l.length; }
    this.pieces = [];
    const runs: Run[] = [];
    for (let k = 0; k < d.runs.length; k += 2) runs.push({ index: d.runs[k], pos: d.runs[k + 1] });
    done({ l, r, runs, stop: d.stop, late: this.lateNow() });
  }
}
