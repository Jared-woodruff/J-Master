// What "Master it for me" did to this song, one thing at a time, in the
// words a person would use. Each has a switch: out, to hear the song without
// it or to leave it out, and back in.
import type { useStore } from '../state/store';
import { findPreset, fixApplied, masterLufs } from '../state/store';
import { LOUDER_DB, loudnessIn, ownTarget, styleIn } from '../state/changes';
import { louderBy, louderText, loudnessLevel } from './level-text';
import { styleOf } from './step-status';

type State = ReturnType<typeof useStore.getState>;

export interface Change {
  /** What the store's setChange takes: a fix by its issue's id, 'style' or 'loudness'. */
  id: string;
  /** It is in the master now. */
  on: boolean;
  text: string;
  /** Why it was done. */
  why: string;
}

/** Each fix, as something that has been done. */
export const DONE: Record<string, string> = {
  channels: 'Both sides play',
  bassmono: 'Bass centred',
  width: 'Stereo width steadied',
  balance: 'Song centred',
  smooth: 'Harsh highs smoothed',
  shimmer: 'Shimmer removed',
  air: 'Top end rebuilt',
  trim: 'Silence cut',
  fadein: 'Click at the start removed',
};

/** "Electronic style", "Electronic style, 60%". */
const styleText = (name: string | null, amount: number): string =>
  (!name ? 'Your own settings' : `${name} style${Math.abs(amount - 1) < 0.005 ? '' : `, ${Math.round(amount * 100)}%`}`);

/** Empty when it hasn't run on this song, or was taken back. */
export function changesOf(s: State): Change[] {
  const r = s.masterItReport, src = s.source;
  if (!r || !src) return [];
  const out: Change[] = s.diagIssues.filter((i) => r.fixed.includes(i.id))
    .map((i) => ({ id: i.id, on: fixApplied(i, s, src.balanceOffsetDb), text: DONE[i.id] ?? i.label, why: i.why }));

  const styled = styleIn(s), now = styleOf(s), off = r.parked.style;
  const name = styled ? now.name : findPreset(s, off ? off.presetId ?? off.lastPresetId : r.presetId)?.name ?? null;
  out.push({
    id: 'style', on: styled, text: styleText(name, styled ? now.amount : off?.presetAmount ?? r.amount),
    why: name === r.presetName ? [r.why, r.eased].filter(Boolean).join(' ') : 'The style you picked.',
  });

  const own = ownTarget(s), moved = loudnessIn(s);
  const lands = moved ? masterLufs(s) : r.parked.loudness?.targetLufs ?? r.targetLufs;
  // A song that is as loud as its style already is left as it is: nothing to switch.
  if (own !== null && Math.abs(lands - own) >= LOUDER_DB) {
    out.push({
      id: 'loudness', on: moved, text: louderText(louderBy(src.lufs, lands)),
      why: `That makes it ${loudnessLevel(lands)}. Without this it is as loud as it came.`,
    });
  }
  return out;
}

/** "3 changes": how much of it is in the master now. Empty when it hasn't run. */
export function changesText(s: State): string {
  const list = changesOf(s), n = list.filter((c) => c.on).length;
  return list.length === 0 ? '' : n === 0 ? 'No changes' : `${n} change${n === 1 ? '' : 's'}`;
}
