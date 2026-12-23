// What to do with a take: from what its checks found to one word on a
// stamp, the line that says why, and, when no console can put it right, a
// note to paste back into the generator. Pure: no store, no engine.
//
// The stamp follows the check sheet: a take is only sent back for what the
// sheet has no fix for, or only one that leaves the fault in (a fade on a
// song that stops in full flow fades the song, not its ending).
import type { SourceChecks, SourceDiagnostics, TempoDrift } from '../audio/engine';
import { REPAIR_MAX_STRETCH } from '../audio/analysis/repair';
import { PARTS_CHECK, TEMPO_CHECK, type DiagCheck, type DiagIssue } from '../state/diagnosis';
import { bpmText } from './tempo-text';

export type Verdict = 'master' | 'fix' | 'back' | 'killed';

export const STAMP: Record<Verdict, string> = {
  master: 'MASTER IT', fix: 'FIX IT', back: 'SEND IT BACK', killed: 'KILLED',
};

export interface TakeFacts {
  lufs: number;
  durationSec: number;
  diagnostics: SourceDiagnostics;
  source: SourceChecks;
  /** Short-term loudness along the take (a point's value is centred on its time). */
  lane: { stepSec: number; values: ArrayLike<number> } | null;
  /** The check sheet's own rows for this take, and the fixes it offers. */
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
  /** The worst of it: the check, and what it says. Null when everything passes. */
  worst: { check: string; says: string } | null;
  /** All of it, in the check sheet's words. */
  found: string[];
  /** What the console offers for it. */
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

interface Lost { check: string; says: string; note: string }

/** What no console can put right, in the order it is worst to hear. */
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
      check: 'EDGES', says: dead ? 'CUT AT BOTH ENDS' : 'STARTS MID-NOTE',
      note: '[Intro: from silence, the first hit on the beat]',
    });
  }
  if (dead) out.push({ check: 'EDGES', says: 'STOPS DEAD', note: '[Outro: the last chord rings out]' });
  if (c.clippedRuns >= FLAT_TOPS_PER_MIN * Math.max(0.25, t.durationSec / 60)) {
    out.push({ check: 'PEAKS', says: 'FLAT TOPS THROUGHOUT', note: '[Mix: clean and dynamic, nothing clipped]' });
  }
  if (t.drift && t.drift.maxBpm > t.drift.minBpm * REPAIR_SPAN) {
    out.push({
      check: TEMPO_CHECK, says: 'DRIFTS TOO FAR',
      note: `[Steady tempo from start to end, ${bpmText(t.drift.refBpm)} BPM]`,
    });
  }
  return out;
}

/**
 * What is worst to leave in, when it can all be fixed. A check this list
 * has never heard of comes in the middle. BANDWIDTH comes late: where the
 * top stops is the generator's or the codec's doing, the same in every
 * take of a song, and says nothing about which one to keep.
 */
const RANK: Record<string, number> = {
  CHANNELS: 9, [TEMPO_CHECK]: 8, 'HF TEXTURE': 7, SHIMMER: 6.5, [PARTS_CHECK]: 6, 'BASS PLACEMENT': 6,
  'WIDTH STABILITY': 5, EDGES: 4, 'TOP & TAIL': 3, BANDWIDTH: 2.5, 'IMAGE BALANCE': 2, PEAKS: 1,
};

/** What a check found, short enough for a row. */
function saysOf(c: DiagCheck, t: TakeFacts): string {
  const db = (x: number) => `${x.toFixed(1)} dB`;
  const first = c.spec.split(' · ')[0];
  switch (c.label) {
    case 'BASS PLACEMENT': return `TOO WIDE · ${db(t.diagnostics.sideBassRelDb)}`;
    case 'WIDTH STABILITY': return `UNSTABLE · CORR ${t.diagnostics.corrWorst.toFixed(2)}`;
    case 'HF TEXTURE': return `HARSH · ${db(t.diagnostics.harshRelDb)}`;
    case 'TOP & TAIL': {
      const air = t.issues.find((i) => i.action.type === 'trim');
      return air && !air.spec.includes(' · ') ? `DEAD AIR · ${air.spec}` : 'DEAD AIR AT BOTH ENDS';
    }
    case 'EDGES': return t.source.abruptEnd ? `TAIL CUT SHORT · ${t.source.endLevelDb.toFixed(0)} dBFS` : first;
    case TEMPO_CHECK: return first.replace(/ FROM .*$/, '');
    case PARTS_CHECK: return t.issues.find((i) => i.action.type === 'ride')?.label ?? first;
    default: return first;
  }
}

export function judgeTake(t: TakeFacts): TakeReport {
  const failed = t.checks.filter((c) => !c.pass);
  const lost = beyondFixing(t);
  const fixes = t.issues.map((i) => ({ what: i.label, how: i.fixLabel }));
  if (t.drift && !lost.some((x) => x.check === TEMPO_CHECK)) fixes.unshift({ what: 'TEMPO DRIFT', how: 'DRIFT REPAIR' });
  const rank = (c: DiagCheck) => RANK[c.label] ?? 5.5;
  const worst = failed.reduce<DiagCheck | null>((a, c) => (a === null || rank(c) > rank(a) ? c : a), null);
  return {
    verdict: lost.length > 0 ? 'back' : fixes.length > 0 ? 'fix' : 'master',
    ran: t.checks.length,
    failed: failed.length,
    worst: lost.length > 0 ? { check: lost[0].check, says: lost[0].says }
      : worst ? { check: worst.label, says: saysOf(worst, t) } : null,
    found: failed.map((c) => `${c.label}: ${c.spec}`),
    fixes,
    note: lost.map((x) => x.note),
  };
}

const CYCLE: readonly Verdict[] = ['master', 'fix', 'back', 'killed'];

/** The next stamp round, for a click on the one that is there. */
export function nextVerdict(v: Verdict): Verdict {
  return CYCLE[(CYCLE.indexOf(v) + 1) % CYCLE.length];
}

/** What a take that is kept gets stamped: it still wants its fixes when there are some. */
export function keptAs(r: TakeReport | null): Verdict {
  return r && r.fixes.length > 0 ? 'fix' : 'master';
}
