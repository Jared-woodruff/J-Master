// Words for the tempo and its drift, shared by the song bar, Clean up and
// the waveform.
import type { TempoDrift } from '../audio/engine';

/** m:ss, floored like the transport's timecode. */
export function mmss(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A tempo as a file name or a toast says it: "138", "138.5". */
export function bpmText(bpm: number): string {
  const r = Math.round(bpm * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** "138.0 to 145.9 BPM" */
export function driftRange(d: TempoDrift): string {
  return `${d.refBpm.toFixed(1)} to ${d.endBpm.toFixed(1)} BPM`;
}

/** How far a fixed grid slides, in time and in beats: "1.57 s (3.7 beats)". */
export function slipText(d: TempoDrift, bpm: number): string {
  const time = d.maxSlipSec >= 1 ? `${d.maxSlipSec.toFixed(2)} s` : `${Math.round(d.maxSlipSec * 1000)} ms`;
  const beats = (d.maxSlipSec * bpm) / 60;
  return `${time} (${beats >= 1 ? beats.toFixed(1) : beats.toFixed(2)} beat${beats >= 0.995 && beats < 1.005 ? '' : 's'})`;
}
