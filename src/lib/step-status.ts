// How each step stands, in a few words: on its card in the overview and in
// the step bar. Read from the store; nothing here changes anything.
import { useStore, findPreset, fixApplied, deskPlays, worked } from '../state/store';
import { styleChanged } from '../state/changes';
import { issuesOf, type DiagCheck, type DiagIssue } from '../state/diagnosis';
import { soundAtRest } from '../state/console';
import { PLATFORMS, eqBandActive, type SourceFix } from '../audio/dsp/params';
import { loudnessWord } from './level-text';
import type { StepId, Place } from './places';

type State = ReturnType<typeof useStore.getState>;

/** A minus sign that is one: "−14.0". */
export const signed = (v: number, digits = 1): string => (v < 0 ? `−${Math.abs(v).toFixed(digits)}` : v.toFixed(digits));

/** The fixes that are offered and not in yet, and the ones that are. */
export function problemsOf(s: State): { open: DiagIssue[]; asked: DiagIssue[]; fixed: DiagIssue[] } {
  const open: DiagIssue[] = [], asked: DiagIssue[] = [], fixed: DiagIssue[] = [];
  for (const i of s.diagIssues) {
    if (fixApplied(i, s, s.source?.balanceOffsetDb ?? 0)) fixed.push(i);
    else (i.recommended ? open : asked).push(i);
  }
  return { open, asked, fixed };
}

/**
 * How a check stands: nothing wrong, put right, to be put right, or for you
 * to decide (what would change the music itself, a tempo that drifts, peaks
 * that nothing brings back).
 */
export type CheckState = 'pass' | 'fixed' | 'open' | 'yours';
export function checkState(check: DiagCheck, issues: readonly DiagIssue[], fixed: ReadonlySet<string>): CheckState {
  if (check.pass) return 'pass';
  const left = issuesOf(check.id, issues).filter((i) => !fixed.has(i.id));
  if (left.some((i) => i.recommended)) return 'open';
  return left.length === 0 && issuesOf(check.id, issues).length > 0 ? 'fixed' : 'yours';
}

/** Peaks cut flat before the song got here: the one thing that nothing puts right. */
export const clippedOf = (s: State): DiagCheck | null => s.diagChecks.find((c) => c.id === 'peaks' && !c.pass) ?? null;

/**
 * The two fixes that no slider shows, on although nothing in this song asks
 * for them: its file was made again since the project was saved, say. They
 * get a row of their own, or nothing on screen could take them out.
 */
export const strayBass = (s: State): boolean => s.bassMono && !s.diagIssues.some((i) => i.action.type === 'bassMono');
export const straySide = (s: State): SourceFix => (s.diagIssues.some((i) => i.action.type === 'sourceFix') ? 'none' : s.sourceFix);

/** How many problems are put right, the tempo with them. */
export const putRight = (s: State): number => problemsOf(s).fixed.length + (s.driftRepair ? 1 : 0);

/** What is for you to decide and still as it came. */
export const toDecide = (s: State): number => problemsOf(s).asked.length + (s.tempo?.drift ? 1 : 0) + (clippedOf(s) ? 1 : 0);

/** The style in force, and whether its sliders have been moved since. */
export function styleOf(s: State): { name: string | null; amount: number; changed: boolean } {
  const base = findPreset(s, s.presetId ?? s.lastPresetId);
  if (!base) return { name: null, amount: 1, changed: true };
  return { name: base.name, amount: s.presetAmount, changed: styleChanged(s) };
}

/** Everything on the Sound step still as it came, nothing laid over the song. */
export const soundUntouched = (s: State): boolean => soundAtRest(s) && !deskPlays(s);

/** Whether a tab holds something that is in the master. */
export function inPlay(place: Place, s: State): boolean {
  switch (place) {
    case 'problems': return s.airRestore > 0 || s.deshimmer > 0 || putRight(s) > 0 || strayBass(s) || straySide(s) !== 'none';
    case 'edges': return s.trimStartSec > 0 || s.trimEndSec > 0 || s.fadeInSec > 0 || s.fadeOutSec > 0;
    case 'eq': return s.advEq.some((b) => eqBandActive(b));
    case 'parts': return deskPlays(s) || s.stems.bass !== 0 || s.stems.drums !== 0 || s.stems.vocal !== 0 || s.stems.air !== 0;
    case 'time': return Object.keys(s.rides).length > 0;
    case 'match': return s.matchEqGains.length > 0;
    default: return false;
  }
}

/** Somebody has worked on this song, so there is a master to speak of; what a new song gets by itself is not that. */
export function workedOn(s: State): boolean {
  return worked(s) !== 'no' && (s.undoDepth > 0 || !soundUntouched(s) || (['problems', 'edges'] as Place[]).some((p) => inPlay(p, s)));
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const FORMAT: Record<string, string> = { wav: 'WAV', flac: 'FLAC', mp3: 'MP3', opus: 'Opus' };

/** "WAV, 24-bit", "MP3, 320 kbps". */
export function formatText(s: State): string {
  const f = FORMAT[s.exportFormat] ?? String(s.exportFormat).toUpperCase();
  if (s.exportFormat === 'mp3') return `${f}, ${s.exportMp3Kbps} kbps`;
  if (s.exportFormat === 'opus') return `${f}, ${s.exportOpusKbps} kbps`;
  return `${f}, ${String(s.exportBitDepth).replace(/\D/g, '') || s.exportBitDepth}-bit`;
}

/** Where the master is headed: "Spotify", or null when the figure was set by hand. */
export const destination = (s: State): string | null => PLATFORMS.find((p) => p.id === s.platformId)?.name ?? null;

export interface StepStatus {
  text: string;
  /** The same in fewer words, where the step has less room. */
  brief?: string;
  tone: 'plain' | 'open' | 'busy';
}

export function stepStatus(id: StepId, s: State): StepStatus {
  switch (id) {
    case 'clean': {
      if (s.repairing) {
        const pct = `${Math.round(s.repairing.pct * 100)}%`;
        return { text: `Steadying the tempo, ${pct}`, brief: `Tempo, ${pct}`, tone: 'busy' };
      }
      if (!s.tempo) return { text: 'Listening…', tone: 'busy' };
      const open = problemsOf(s).open.length, fixed = putRight(s), yours = toDecide(s);
      if (open > 0) return { text: `${open} to fix`, tone: 'open' };
      if (fixed > 0) return { text: count(fixed, 'problem fixed', 'problems fixed'), brief: `${fixed} fixed`, tone: 'plain' };
      return yours > 0 ? { text: `${yours} for you to decide`, brief: `${yours} to decide`, tone: 'plain' }
        : { text: 'No problems found', brief: 'No problems', tone: 'plain' };
    }
    case 'sound': {
      if (soundUntouched(s)) return { text: 'As it came', tone: 'plain' };
      const st = styleOf(s);
      if (!st.name) return { text: 'Your own settings', brief: 'Your own', tone: 'plain' };
      if (st.changed) return { text: `${st.name}, changed`, brief: st.name, tone: 'plain' };
      return { text: Math.abs(st.amount - 1) < 0.005 ? st.name : `${st.name}, ${Math.round(st.amount * 100)}%`, brief: st.name, tone: 'plain' };
    }
    case 'loudness': {
      const to = destination(s);
      const est = s.masterEstimate;
      if (est && est.measured && !est.reached) return { text: `Stops at ${signed(est.lufs)} LUFS`, brief: `${signed(est.lufs)} LUFS`, tone: 'open' };
      const level = `${signed(s.targetLufs, Number.isInteger(s.targetLufs) ? 0 : 1)} LUFS`, word = loudnessWord(s.targetLufs);
      return { text: `${to ? `For ${to}` : word}, ${level}`, brief: to ?? word, tone: 'plain' };
    }
    case 'export':
      if (s.exporting) return { text: `Saving, ${Math.round((s.exporting.pct ?? 0) * 100)}%`, tone: 'busy' };
      if (s.exportStats) return { text: 'Saved', tone: 'plain' };
      return { text: formatText(s), brief: formatText(s).replace(' kbps', ''), tone: 'plain' };
  }
}
