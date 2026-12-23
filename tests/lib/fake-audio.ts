// An audio output that plays nothing and remembers everything: enough of an
// AudioContext to ask, for any moment, which files are sounding, where in
// each, and how loud. Gains follow their automation as the browser's do.
type Event = { type: 'set' | 'ramp'; at: number; value: number };

export class FakeParam {
  value = 1;
  private events: Event[] = [];
  private add(e: Event): this {
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].at > e.at) i--;
    this.events.splice(i, 0, e);
    return this;
  }
  setValueAtTime(value: number, at: number): this { return this.add({ type: 'set', at, value }); }
  linearRampToValueAtTime(value: number, at: number): this { return this.add({ type: 'ramp', at, value }); }
  cancelScheduledValues(at: number): this { this.events = this.events.filter((e) => e.at < at); return this; }
  cancelAndHoldAtTime(at: number): this {
    const next = this.events.find((e) => e.at > at);
    const held = this.at(at);
    this.events = this.events.filter((e) => e.at <= at);
    return next?.type === 'ramp' ? this.add({ type: 'ramp', at, value: held }) : this;
  }
  /** Its value at a moment. */
  at(t: number): number {
    let v = this.value, from = -Infinity;
    for (const e of this.events) {
      if (e.at > t) return e.type === 'ramp' && from > -Infinity ? v + (e.value - v) * ((t - from) / (e.at - from)) : v;
      v = e.value;
      from = e.at;
    }
    return v;
  }
}

class FakeNode {
  out: any = null;
  connect(to: any): any { this.out = to; return to; }
  disconnect(): void { this.out = null; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }

export class FakeBuffer {
  readonly length: number;
  readonly duration: number;
  readonly sampleRate: number;
  private data: Float32Array[];
  /** Tests that only need a length and a name say so with `durationSec`. */
  constructor(o: { length?: number; numberOfChannels?: number; sampleRate?: number; durationSec?: number; name?: string }) {
    this.sampleRate = o.sampleRate ?? 48000;
    this.length = o.length ?? Math.round((o.durationSec ?? 0) * this.sampleRate);
    this.duration = o.durationSec ?? this.length / this.sampleRate;
    this.name = o.name ?? '';
    this.data = [0, 1].map(() => new Float32Array(o.durationSec === undefined ? this.length : 0));
  }
  name: string;
  copyToChannel(from: Float32Array, ch: number): void { this.data[ch].set(from); }
  getChannelData(ch: number): Float32Array { return this.data[ch]; }
}

export class FakeSource extends FakeNode {
  buffer: any = null;
  when: number | null = null;
  offset = 0;
  until = Infinity;
  onended: (() => void) | null = null;
  start(when: number, offset = 0, duration = Infinity): void {
    this.when = when;
    this.offset = offset;
    this.until = when + Math.min(duration, this.buffer.duration - offset);
  }
  stop(at: number): void { this.until = Math.min(this.until, at); }
}

export class FakeContext {
  currentTime = 100;
  sampleRate = 48000;
  outputLatency = 0;
  baseLatency = 0;
  state = 'running';
  destination = new FakeNode();
  sources: FakeSource[] = [];
  async resume(): Promise<void> { this.state = 'running'; }
  createGain(): FakeGain { return new FakeGain(); }
  createBufferSource(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }

  /** Every file sounding at `t`, silent ones included: where it is, and its gain on the way out. */
  sounding(t: number): { buffer: any; pos: number; gain: number }[] {
    return this.sources.filter((s) => s.when !== null && t >= s.when - 1e-9 && t < s.until - 1e-9).map((s) => ({
      buffer: s.buffer, pos: s.offset + t - s.when!, gain: s.out.gain.at(t) * s.out.out.gain.at(t),
    }));
  }
  /** Only those let through. */
  heard(t: number): { buffer: any; pos: number; gain: number }[] {
    return this.sounding(t).filter((x) => x.gain > 1e-6);
  }
}
