// What to do with a take: from what its checks found to a few words on a
// stamp, the line that says why, and, when no setting can put it right, a
// note to paste back into the generator. Pure: no store, no engine.
//
// The stamp follows the checks: a take is only sent back for what there is
// no fix for, or only one that leaves the fault in (a fade on a
// song that stops in full flow fades the song, not its ending).
import type { SourceChecks, SourceDiagnostics, TempoDrift } from '../audio/engine';
import { REPAIR_MAX_STRETCH } from '../audio/analysis/repair';
import { issuesOf, type CheckId, type DiagCheck, type DiagIssue } from '../state/diagnosis';
import { bpmText } from './tempo-text';

export type Verdict = 'master' | 'fix' | 'back' | 'killed';

export const STAMP: Record<Verdict, string> = {
  master: 'Good to go', fix: 'Needs fixes', back: 'Make it again', killed: 'Ruled out',
};

export interface TakeFacts {
  lufs: number;
  durationSec: number;
  diagnostics: SourceDiagnostics;
  source: SourceChecks;
  /** Short-term loudness along the take (a point's value is centred on its time). */
  lane: { stepSec: number; values: ArrayLike<number> } | null;
  /** What was looked at in this take, and the fixes there are for it. */
  checks: readonly DiagCheck[];
  issues: readonly DiagIssue[];
  drift: TempoDrift | null;
}

export interface TakeReport {
  /** What the checks make of it (they never kill one: that is for ears). */
  verdict: Exclude<Verdict, 'killed'>;
  /** How many checks ran, and how many of them found something. */
  ran: number;
  failed: number;
  /** The worst of it, in a few words. Null when everything passes. */
  worst: { check: CheckId; says: string } | null;
  /** All of it, one line for each check. */
  found: string[];
  /** What J-Master can do about it. */
  fixes: { what: string; how: string }[];
  /** Directions for the generator, one a line; none when there is nothing to send back for. */
  note: string[];
}

/** Within this much of its own loudness, the first or last second and a half is the song in full flow. */
const IN_FLOW_DB = 8;
/** …and the cut itself, a hundredth of a second long, within this much (it can fall between two beats). */
const CUT_DB = 18;
/** One flat top a second: the song is clipped all the way through, not on a stray hit. */
const FLAT_TOPS_PER_MIN = 60;
/** Tempos further apart than this have no steady one within the repair's reach of both. */
const REPAIR_SPAN = (1 + REPAIR_MAX_STRETCH) / (1 - REPAIR_MAX_STRETCH);

interface Lost { check: CheckId; says: string; note: string }

/** What no setting can put right, in the order it is worst to hear. */
function beyondFixing(t: TakeFacts): Lost[] {
  const out: Lost[] = [];
  const c = t.source;
  const v = t.lane && t.lane.values.length > 0 ? t.lane.values : null;
  const inFlow = (cutDb: number, around: number | undefined) =>
    cutDb > t.lufs - CUT_DB && (around === undefined || around > t.lufs - IN_FLOW_DB);
  const dead = c.abruptEnd && inFlow(c.endLevelDb, v?.[v.length - 1]);
  const midNote = c.abruptStart && inFlow(c.startLevelDb, v?.[0]);
  if (midNote) {
    out.push({
      check: 'edges', says: dead ? 'Cut off at both ends' : 'Starts in the middle of a note',
      note: '[Intro: from silence, the first hit on the beat]',
    });
  }
  if (dead) out.push({ check: 'edges', says: 'Stops dead', note: '[Outro: the last chord rings out]' });
  if (c.clippedRuns >= FLAT_TOPS_PER_MIN * Math.max(0.25, t.durationSec / 60)) {
    out.push({ check: 'peaks', says: 'Clipped all the way through', note: '[Mix: clean and dynamic, nothing clipped]' });
  }
  if (t.drift && t.drift.maxBpm > t.drift.minBpm * REPAIR_SPAN) {
    out.push({
      check: 'tempo', says: 'The tempo drifts too far',
      note: `[Steady tempo from start to end, ${bpmText(t.drift.refBpm)} BPM]`,
    });
  }
  return out;
}

/**
 * What is worst to leave in, when it can all be fixed. The top end comes
 * late: where it stops is the generator's or the codec's doing, the same in
 * every take of a song, and says nothing about which one to keep.
 */
const RANK: Record<CheckId, number> = {
  channels: 9, tempo: 8, highs: 7, shimmer: 6.5, parts: 6, bass: 6, width: 5, edges: 4, silence: 3, top: 2.5, balance: 2, peaks: 1,
};

/** What a check found, short enough for a row, and in the words its fix uses. */
function saysOf(c: DiagCheck, t: TakeFacts): string {
  switch (c.id) {
    case 'edges': return t.source.abruptEnd ? 'Ends abruptly' : 'Starts with a click';
    case 'tempo': return 'The tempo drifts';
    case 'parts': return issuesOf(c.id, t.issues)[0]?.label ?? c.spec;
    case 'peaks': return `Clipped ${c.spec.charAt(0).toLowerCase()}${c.spec.slice(1)}`;
    default: return issuesOf(c.id, t.issues)[0]?.label ?? `${c.label}: ${c.spec}`;
  }
}

export function judgeTake(t: TakeFacts): TakeReport {
  const failed = t.checks.filter((c) => !c.pass);
  const lost = beyondFixing(t);
  const fixes = t.issues.map((i) => ({ what: i.label, how: i.fixLabel }));
  if (t.drift && !lost.some((x) => x.check === 'tempo')) fixes.unshift({ what: 'The tempo drifts', how: 'Steady the tempo' });
  const worst = failed.reduce<DiagCheck | null>((a, c) => (a === null || RANK[c.id] > RANK[a.id] ? c : a), null);
  return {
    verdict: lost.length > 0 ? 'back' : fixes.length > 0 ? 'fix' : 'master',
    ran: t.checks.length,
    failed: failed.length,
    worst: lost.length > 0 ? { check: lost[0].check, says: lost[0].says }
      : worst ? { check: worst.id, says: saysOf(worst, t) } : null,
    found: failed.map((c) => `${c.label}: ${c.spec}`),
    fixes,
    note: lost.map((x) => x.note),
  };
}

/** So much shorter than the longest of them that it was probably cut off before its end. */
export const cutShort = (sec: number, longestSec: number): boolean => sec < longestSec * 0.6;

/** What a take that is kept gets stamped: it still wants its fixes when there are some. */
export function keptAs(r: TakeReport | null): Verdict {
  return r && r.fixes.length > 0 ? 'fix' : 'master';
}
