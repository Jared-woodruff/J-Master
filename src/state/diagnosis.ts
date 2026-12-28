// What is wrong with a song: from what was measured at load to the problems
// it names and the fixes it offers. Pure: no store, no engine.
//
// The rule that shapes all of it: a fix is never applied silently. Each is
// offered with the number that prompted it, and the ones that add or take
// away music (the fade-out) are never part of "Fix all".
import type { SourceDiagnostics, SourceChecks, TempoInfo } from '../audio/engine';
import type { SourceFix } from '../audio/dsp/params';
import { FULL_BAND_HZ } from '../audio/analysis/source-checks';
import { driftRange, mmss } from '../lib/tempo-text';
import { tipLaid, tipWhere, type RideTip } from '../audio/analysis/ride-tips';
import type { Rides } from '../audio/dsp/ride';

export type DiagAction =
  | { type: 'bassMono' }
  | { type: 'width'; value: number }
  | { type: 'balance' }
  | { type: 'smooth'; value: number }
  | { type: 'sourceFix'; mode: SourceFix }
  | { type: 'restoreAir'; hz: number; amount: number }
  | { type: 'deshimmer'; amount: number }
  | { type: 'trim'; startSec: number; endSec: number }
  | { type: 'fadeIn'; sec: number }
  | { type: 'fadeOut'; sec: number }
  | { type: 'ride'; tip: RideTip };

export interface DiagIssue {
  id: string;
  /** What is wrong, as a person would say it. */
  label: string;
  /** What that does to the song, and what the fix does about it. */
  why: string;
  /** The number that prompted it. */
  spec: string;
  /** The fix, as the button says it. */
  fixLabel: string;
  action: DiagAction;
  /** Part of "Fix all". What changes the music itself (an ending, a chorus) never is: that is offered on its own. */
  recommended: boolean;
}

/** What was looked at; the names are only what it is called on screen. */
export type CheckId =
  | 'channels' | 'bass' | 'width' | 'balance' | 'highs' | 'shimmer' | 'top' | 'silence' | 'edges' | 'peaks' | 'tempo' | 'parts';

export interface DiagCheck {
  id: CheckId;
  label: string;
  /** What was found, in a few words. */
  spec: string;
  /** The measurement behind it. */
  detail: string;
  pass: boolean;
}

/** The fixes each check leads to, by their ids. */
const ISSUES_OF: Partial<Record<CheckId, readonly string[]>> = {
  channels: ['channels'], bass: ['bassmono'], width: ['width'], balance: ['balance'], highs: ['smooth'], shimmer: ['shimmer'],
  top: ['air'], silence: ['trim'], edges: ['fadein', 'fadeout'],
};

/** What a check found wrong, as the fixes on offer for it. */
export function issuesOf(check: CheckId, issues: readonly DiagIssue[]): DiagIssue[] {
  if (check === 'parts') return issues.filter((i) => i.action.type === 'ride');
  const ids = ISSUES_OF[check];
  return ids ? issues.filter((i) => ids.includes(i.id)) : [];
}

export interface DriftRepair {
  targetBpm: number;
  /** The drift it removed: the tempo the file set out at and ended on. */
  fromBpm: number;
  toBpm: number;
  originalDurationSec: number;
}

/** Silence before the music longer than this is worth cutting… */
const HEAD_TRIM_SEC = 0.5;
/** …and after it, longer than this (a reverb tail can hang for a second or two). */
const TAIL_TRIM_SEC = 2;
/** A trim leaves this much room before the first sound and after the last. */
const HEAD_ROOM_SEC = 0.05;
const TAIL_ROOM_SEC = 0.5;
/** A song leans once one side is this much louder, dB. */
const LEAN_DB = 0.3;
/** A cut no further into the music than this is the silence's own: steadied, a song measures its quiet ends a little differently. */
const HEAD_SAME_SEC = 0.25;
const TAIL_SAME_SEC = 1;
/** How much of a rebuilt top end is offered: the new band 14 dB under the octave it grows from. */
const RESTORE_OFFER = 0.4;
/** From here on the top end's stripes jump more than they move together (clean songs measure up to about 0.45, plain shimmer 0.8). */
const FLICKER_BAD = 0.6;

const NOT_JUDGED = { spec: 'Not checked yet', detail: 'The stereo checks mean nothing until both sides play as they should', pass: true };

/** What is wrong with a song, and everything that was looked at, from its measurements. */
export function deriveDiagnosis(
  d: SourceDiagnostics,
  balanceOffsetDb: number,
  c: SourceChecks | null | undefined,
  durationSec: number,
): { issues: DiagIssue[]; checks: DiagCheck[] } {
  const issues: DiagIssue[] = [];
  const checks: DiagCheck[] = [];

  // ── the channels themselves, first: the stereo checks mean nothing on a
  // file with a dead or inverted side ────────────────────────────────────
  const inverted = !d.deadChannel && d.corrMean < -0.5;
  const channelFault = !!d.deadChannel || inverted;
  if (d.deadChannel) {
    const dead = d.deadChannel;
    const live = dead === 'right' ? 'left' : 'right';
    checks.push({ id: 'channels', label: 'Stereo', spec: `The ${dead} side is silent`, detail: `Nothing at all on the ${dead}`, pass: false });
    issues.push({
      id: 'channels', label: `The ${dead} side is silent`, why: `Everything plays from the ${live} speaker only.`,
      spec: `Nothing at all on the ${dead}`,
      fixLabel: `Play the ${live} side on both`,
      action: { type: 'sourceFix', mode: live }, recommended: true,
    });
  } else if (inverted) {
    const spec = `Correlation ${d.corrMean.toFixed(2)}: below zero the sides cancel out`;
    checks.push({ id: 'channels', label: 'Stereo', spec: 'The sides cancel each other', detail: spec, pass: false });
    issues.push({
      id: 'channels', label: 'The two sides cancel each other',
      why: 'One side is upside down, so the song goes thin or vanishes on a phone or any single speaker.',
      spec, fixLabel: 'Turn one side over',
      action: { type: 'sourceFix', mode: 'flip' }, recommended: true,
    });
  } else {
    checks.push({ id: 'channels', label: 'Stereo', spec: 'Both sides play', detail: `Correlation ${d.corrMean.toFixed(2)}: the sides are in step`, pass: true });
  }

  const bassBad = !channelFault && d.sideBassRelDb > -12;
  const bassDetail = `Under 140 Hz the sides are ${Math.abs(d.sideBassRelDb).toFixed(1)} dB ${d.sideBassRelDb > 0 ? 'over' : 'under'} the centre`;
  checks.push({ id: 'bass', label: 'Bass', ...(channelFault ? NOT_JUDGED
    : { spec: bassBad ? 'Spread to the sides' : 'In the centre', detail: bassDetail, pass: !bassBad }) });
  if (bassBad) {
    issues.push({
      id: 'bassmono', label: 'The bass is spread too wide',
      why: 'Wide bass sounds weak on big systems and on phones. This brings it to the centre.',
      spec: bassDetail, fixLabel: 'Centre the bass',
      action: { type: 'bassMono' }, recommended: true,
    });
  }

  const widthBad = !channelFault && (d.corrWorst < 0.15 || d.corrMean < 0.5);
  const widthDetail = `Correlation ${d.corrMean.toFixed(2)} on average, ${d.corrWorst.toFixed(2)} at its lowest`;
  checks.push({ id: 'width', label: 'Stereo width', ...(channelFault ? NOT_JUDGED
    : { spec: widthBad ? 'Jumps around' : 'Steady', detail: widthDetail, pass: !widthBad }) });
  if (widthBad) {
    const suggested = d.corrWorst < 0 || d.corrMean < 0.35 ? 0.85 : 0.92;
    issues.push({
      id: 'width', label: 'The stereo width jumps around',
      why: 'Parts of the song may get lost on a single speaker. This holds it together.',
      spec: widthDetail, fixLabel: `Narrow it to ${Math.round(suggested * 100)}%`,
      action: { type: 'width', value: suggested }, recommended: true,
    });
  }

  const leanBad = !channelFault && Math.abs(balanceOffsetDb) >= LEAN_DB;
  const louder = balanceOffsetDb >= 0 ? 'right' : 'left';
  const leanDetail = `The ${louder} is ${Math.abs(balanceOffsetDb).toFixed(1)} dB louder`;
  checks.push({ id: 'balance', label: 'Left and right', ...(channelFault ? NOT_JUDGED
    : { spec: leanBad ? `Leans to the ${louder}` : 'Centred', detail: leanDetail, pass: !leanBad }) });
  if (leanBad) {
    issues.push({
      id: 'balance', label: `The ${louder} side is louder`,
      why: `The song leans to the ${louder}. This puts it back in the middle.`,
      spec: leanDetail, fixLabel: 'Centre it',
      action: { type: 'balance' }, recommended: true,
    });
  }

  const harshBad = d.harshRelDb > -10;
  const harshDetail = `The highs above 4.5 kHz are ${Math.abs(d.harshRelDb).toFixed(1)} dB ${d.harshRelDb > 0 ? 'over' : 'under'} the rest`;
  checks.push({ id: 'highs', label: 'Highs', spec: harshBad ? 'Harsh' : 'Smooth', detail: harshDetail, pass: !harshBad });
  if (harshBad) {
    const suggested = d.harshRelDb > -7 ? 0.5 : 0.3;
    issues.push({
      id: 'smooth', label: 'The highs are harsh',
      why: 'Cymbals and s-sounds stick out. This calms them as they happen.',
      spec: harshDetail, fixLabel: 'Smooth the highs',
      action: { type: 'smooth', value: suggested }, recommended: true,
    });
  }

  if (!c) return { issues, checks };

  if (c.flicker !== undefined) {
    const pct = c.flicker === null ? 0 : Math.round(c.flicker * 100);
    const flickers = c.flicker !== null && c.flicker >= FLICKER_BAD;
    const detail = c.flicker === null ? 'There is no top end to judge'
      : `${pct}% of the movement in the highs is flicker, and from ${Math.round(FLICKER_BAD * 100)}% on you hear it`;
    checks.push({
      id: 'shimmer', label: 'Metallic shimmer',
      spec: c.flicker === null ? 'Not checked' : flickers ? 'You can hear it' : 'None you would hear',
      detail, pass: !flickers,
    });
    if (flickers) {
      issues.push({
        id: 'shimmer', label: 'The highs shimmer like metal',
        why: 'Generated voices and cymbals often have this glassy flicker. This evens it out and leaves the rest alone.',
        spec: detail, fixLabel: 'Remove the shimmer',
        action: { type: 'deshimmer', amount: 1 }, recommended: true,
      });
    }
  }

  // ── how the file was made ─────────────────────────────────────────────
  const cut = c.cutoffHz;
  const limited = cut !== null && cut < FULL_BAND_HZ;
  const khz = (hz: number) => (hz / 1000).toFixed(1);
  const topDetail = limited ? `The sound stops at ${khz(cut!)} kHz, falling ${Math.round(c.cutoffDropDb)} dB at once` : 'The sound reaches 20 kHz';
  checks.push({ id: 'top', label: 'Top end', spec: limited ? `Stops at ${khz(cut!)} kHz` : 'Complete', detail: topDetail, pass: !limited });
  if (limited) {
    issues.push({
      id: 'air', label: 'The top end is missing',
      why: `Nothing plays above ${khz(cut!)} kHz, as in most generated songs and MP3s. This grows it back.`,
      spec: topDetail, fixLabel: 'Rebuild the top end',
      action: { type: 'restoreAir', hz: cut!, amount: RESTORE_OFFER }, recommended: true,
    });
  }

  const trimHead = c.headSilenceSec > HEAD_TRIM_SEC;
  const trimTail = c.tailSilenceSec > TAIL_TRIM_SEC;
  const quiet = [
    c.headSilenceSec >= 0.05 ? `${c.headSilenceSec.toFixed(1)} s before the music` : '',
    c.tailSilenceSec >= 0.05 ? `${c.tailSilenceSec.toFixed(1)} s after it` : '',
  ].filter(Boolean).join(', ') || 'The music fills the file';
  checks.push({
    id: 'silence', label: 'Silence', detail: quiet, pass: !(trimHead || trimTail),
    spec: trimHead && trimTail ? 'At the start and the end' : trimHead ? 'At the start' : trimTail ? 'At the end' : 'None to cut',
  });
  if (trimHead || trimTail) {
    const startSec = trimHead ? +Math.max(0, c.headSilenceSec - HEAD_ROOM_SEC).toFixed(3) : 0;
    const endSec = trimTail ? +Math.min(durationSec, durationSec - c.tailSilenceSec + TAIL_ROOM_SEC).toFixed(3) : 0;
    issues.push({
      id: 'trim', label: trimHead && trimTail ? 'There is silence at both ends' : `There is silence at the ${trimHead ? 'start' : 'end'}`,
      why: [
        trimHead ? `${c.headSilenceSec.toFixed(1)} seconds pass before the music starts` : '',
        trimTail ? `${c.tailSilenceSec.toFixed(1)} ${trimHead ? 'after it ends' : 'seconds pass after the music ends'}` : '',
      ].filter(Boolean).join(' and ') + '.',
      spec: `The music plays from ${mmss(c.headSilenceSec)} to ${mmss(durationSec - c.tailSilenceSec)}`,
      fixLabel: 'Cut the silence',
      action: { type: 'trim', startSec, endSec }, recommended: true,
    });
  }

  const edgeDetail = `${c.startLevelDb.toFixed(0)} dBFS at the first sample, ${c.endLevelDb.toFixed(0)} dBFS at the last`;
  checks.push({
    id: 'edges', label: 'Start and end', detail: edgeDetail, pass: !(c.abruptStart || c.abruptEnd),
    spec: c.abruptStart && c.abruptEnd ? 'Both cut into a sound'
      : c.abruptStart ? 'The start cuts into a sound'
      : c.abruptEnd ? 'The end cuts into a sound'
      : 'Clean',
  });
  if (c.abruptStart) {
    issues.push({
      id: 'fadein', label: 'It starts with a click',
      why: 'The song begins in the middle of a sound. A fade of a hundredth of a second takes the click away.',
      spec: `${c.startLevelDb.toFixed(0)} dBFS at the first sample`, fixLabel: 'Remove the click',
      action: { type: 'fadeIn', sec: 0.01 }, recommended: true,
    });
  }
  if (c.abruptEnd) {
    const sec = +Math.max(0.5, Math.min(3, durationSec / 6)).toFixed(1);
    issues.push({
      id: 'fadeout', label: 'It ends abruptly',
      why: 'The song stops in the middle of a sound. A fade changes the ending.',
      spec: `${c.endLevelDb.toFixed(0)} dBFS at the last sample`, fixLabel: `Fade out over ${sec.toFixed(1)} s`,
      action: { type: 'fadeOut', sec }, recommended: false,
    });
  }

  checks.push({
    id: 'peaks', label: 'Clipped peaks', pass: c.clippedRuns < 5,
    spec: c.clippedRuns > 0 ? `In ${c.clippedRuns.toLocaleString('en')} place${c.clippedRuns > 1 ? 's' : ''}` : 'None',
    detail: c.clippedRuns > 0 ? 'The song was clipped before it got here, and that can’t be undone' : 'No peak was cut flat before it got here',
  });

  return { issues, checks };
}

/** What the tempo says: steady, drifting, or not to be told. */
export function tempoCheck(t: TempoInfo, repair: DriftRepair | null): DiagCheck {
  const row = { id: 'tempo', label: 'Tempo' } as const;
  if (t.drift) {
    return { ...row, spec: 'Drifts', detail: `${driftRange(t.drift)}, from ${mmss(t.drift.regions[0]?.startSec ?? 0)} on`, pass: false };
  }
  const vals = (t.curve?.bpm ?? []).filter(Number.isFinite);
  if (t.confidence < 0.25 || vals.length === 0) {
    return { ...row, spec: 'No clear beat', detail: 'Without a clear beat there is no tempo to judge', pass: true };
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return {
    ...row, spec: repair ? 'Steady, repaired' : 'Steady', pass: true,
    detail: `${t.bpm.toFixed(1)} BPM, ${repair ? 'after the repair' : `give or take ${((hi - lo) / 2).toFixed(2)}`}`,
  };
}

/** How the song's loud parts compare with each other (`faults`: what a change over time would put right). */
export function partsCheck(t: TempoInfo, faults: readonly RideTip[]): DiagCheck {
  const row = { id: 'parts', label: 'Loud parts' } as const;
  if (faults.length > 0) {
    return { ...row, spec: 'They don’t match', detail: faults.map((f) => f.found).join(', '), pass: false };
  }
  const peaks = t.sections.filter((s) => s.label === 'PEAK').length;
  return peaks > 1 && t.measures
    ? { ...row, spec: 'They match', detail: `${peaks} loud parts, alike in level, highs and harshness`, pass: true }
    : { ...row, spec: 'Nothing to compare', detail: 'The song has one loud part at most', pass: true };
}

/** A change over time to offer. It alters how the song moves, so it is never part of "Fix all". */
export function rideIssue(tip: RideTip): DiagIssue {
  return {
    id: `ride-${tip.id}`, label: tip.name, why: `${tip.found}.`, spec: `${tip.does}, ${tipWhere(tip)}`,
    fixLabel: tip.fix, action: { type: 'ride', tip }, recommended: false,
  };
}

interface Ends { trimStartSec: number; trimEndSec: number }
type SilenceCut = Extract<DiagAction, { type: 'trim' }>;

/** The silence cut, as far as it is still there: an end that was cut into the music by hand stays where it is. */
export function silenceOut(a: SilenceCut, s: Ends): Ends {
  const trimStartSec = Math.max(a.startSec, s.trimStartSec);
  const trimEndSec = a.endSec > 0 && s.trimEndSec > 0 ? Math.min(a.endSec, s.trimEndSec) : a.endSec || s.trimEndSec;
  // (An end that was cut before the music starts leaves nothing to keep.)
  return trimEndSec > 0 && trimEndSec - trimStartSec < 1 ? { trimStartSec: a.startSec, trimEndSec: a.endSec } : { trimStartSec, trimEndSec };
}

/** The silence back. What was cut into the music by hand stays, unless there is nothing else to take back. */
export function silenceBack(a: SilenceCut, s: Ends): Ends {
  const start = a.startSec > 0 && s.trimStartSec <= a.startSec + HEAD_SAME_SEC;
  const end = a.endSec > 0 && s.trimEndSec >= a.endSec - TAIL_SAME_SEC;
  const both = !start && !end;
  return { trimStartSec: start || (both && a.startSec > 0) ? 0 : s.trimStartSec, trimEndSec: end || (both && a.endSec > 0) ? 0 : s.trimEndSec };
}

/**
 * Whether a fix is already covered by the settings as they stand: whether
 * its problem is gone, not whether the figure is the one that was offered.
 * A song measures a little differently once its tempo is steadied, and a
 * cut or a balance set by hand is as good as the button's.
 */
export function fixApplied(
  i: DiagIssue,
  s: {
    macros: { width: number; smooth: number }; bassMono: boolean; balanceDb: number; sourceFix: SourceFix;
    airRestore: number; deshimmer: number; trimStartSec: number; trimEndSec: number; fadeInSec: number; fadeOutSec: number;
    rides: Rides;
  },
  balanceOffsetDb: number,
): boolean {
  const a = i.action;
  switch (a.type) {
    case 'bassMono': return s.bassMono;
    case 'width': return s.macros.width <= a.value + 0.005;
    case 'smooth': return s.macros.smooth >= a.value - 0.005;
    case 'balance': {
      const wanted = Math.max(-3, Math.min(3, +(-balanceOffsetDb).toFixed(1)));
      return Math.abs(s.balanceDb - wanted) <= 0.05 || Math.abs(balanceOffsetDb + s.balanceDb) < LEAN_DB - 1e-6;
    }
    case 'sourceFix': return s.sourceFix === a.mode;
    case 'restoreAir': return s.airRestore > 0.001;
    case 'deshimmer': return s.deshimmer > 0.001;
    case 'trim':
      // What is left of either silence is too short to be worth cutting.
      return (a.startSec <= 0 || (s.trimStartSec > 0 && a.startSec + HEAD_ROOM_SEC - s.trimStartSec <= HEAD_TRIM_SEC))
        && (a.endSec <= 0 || (s.trimEndSec > 0 && s.trimEndSec - (a.endSec - TAIL_ROOM_SEC) <= TAIL_TRIM_SEC));
    case 'fadeIn': return s.fadeInSec >= a.sec - 1e-6;
    case 'fadeOut': return s.fadeOutSec >= Math.min(a.sec, 0.25);
    case 'ride': return tipLaid(a.tip, s.rides);
  }
}
