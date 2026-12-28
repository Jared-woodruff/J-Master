// One pass of a ride being recorded: what each slider has written since it
// was first touched. A slider that has been touched stays with the pass
// (where you leave it is where it holds) until the pass lands: on pause, at
// the end of a lap, when recording is switched off, or when something else
// wants the console.
// Pure: no store, no engine.
import { layPass, rideClamp, type RideKey, type RideLane, type Rides } from '../audio/dsp/ride';
import type { ChainParams } from '../audio/dsp/params';

/** A knob that hasn't moved for this long was standing still, not on its way (the notches of a wheel come closer than this). */
const STOOD_SEC = 0.12;
/** …and sets off this long before it is next seen somewhere else. */
const MOVE_SEC = 0.012;

export class RidePass {
  private lanes = new Map<RideKey, RideLane>();
  /** The furthest the song has been heard to since the pass began. */
  private heard = 0;

  get running(): boolean { return this.lanes.size > 0; }
  get keys(): RideKey[] { return [...this.lanes.keys()]; }

  /** What a knob has written so far. */
  points(key: RideKey): RideLane | undefined { return this.lanes.get(key); }

  /** Where the pass holds each knob it has. */
  holds(): Partial<Record<RideKey, number>> {
    const out: Partial<Record<RideKey, number>> = {};
    for (const [k, p] of this.lanes) out[k] = p[p.length - 1];
    return out;
  }

  /** A knob stands at `offset` as `sec` of the song is heard. */
  move(key: RideKey, sec: number, offset: number): void {
    this.hear(sec);
    const p = this.lanes.get(key);
    if (!p) { this.lanes.set(key, [sec, offset]); return; }
    const last = p[p.length - 2];
    // (Two moves inside one tick of the audio clock, or a clock that ran back a hair.)
    if (sec < last + 0.002) { p[p.length - 1] = offset; return; }
    if (sec - last > STOOD_SEC) p.push(sec - MOVE_SEC, p[p.length - 1]);
    p.push(sec, offset);
  }

  hear(sec: number): void {
    if (sec > this.heard || this.lanes.size === 0) this.heard = sec;
  }

  /**
   * The rides with this pass laid over them. `sec`: where the song was when
   * the pass was let go (it holds to there); `endSec`: where it ends.
   */
  land(rides: Rides, sec: number | null, endSec: number): Rides {
    const to = Math.min(endSec, Math.max(this.heard, sec ?? 0));
    const out: Rides = { ...rides };
    for (const [k, p] of this.lanes) {
      const pts = p.slice();
      if (to > pts[pts.length - 2] + 0.001) pts.push(to, pts[pts.length - 1]);
      // Set, but let go before any of the song was heard with it.
      if (pts[pts.length - 2] - pts[0] < 0.01) continue;
      const lane = layPass(k, rides[k], pts, endSec);
      if (lane) out[k] = lane; else delete out[k];
    }
    this.clear();
    return out;
  }

  clear(): void {
    this.lanes.clear();
    this.heard = 0;
  }

  /** The console as the pass holds it: its knobs where the hand has them, not on their lines. */
  over(p: ChainParams): ChainParams {
    if (!this.running) return p;
    const out: ChainParams = { ...p, rides: { ...p.rides } };
    for (const [k, pts] of this.lanes) {
      const offset = pts[pts.length - 1];
      delete out.rides[k];
      if (k === 'level') out.levelDb = offset;
      else out[k] = rideClamp(k, p[k] + offset);
    }
    return out;
  }
}
