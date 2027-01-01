// The parts of a song: what each is called on screen (the analysis names
// them by how loud they are; these are the words for that), and which one a
// moment is in.
import type { SectionLabel, SongSection } from '../audio/analysis/tempo';

const NAME: Readonly<Record<SectionLabel, string>> = {
  INTRO: 'Intro', LOW: 'Quiet', MID: 'Medium', PEAK: 'Loud', OUTRO: 'Outro', SILENCE: 'Silence', TRACK: 'Music',
};

export const sectionName = (label: SectionLabel): string => NAME[label];

/**
 * The names a part can go by where one is to be picked, the longest first:
 * people look for the chorus, and the analysis only knows how loud a part is.
 */
export const partNames = (label: SectionLabel): readonly string[] =>
  (label === 'PEAK' ? ['Loud, often the chorus', 'Loud, chorus?', NAME.PEAK] : [sectionName(label)]);

const NEARLY_SEC = 0.02;

/** Which of the parts the song stands in, by its place among them. Sent to where a part starts, it may stand a few samples before it. */
export function partIndexAt(parts: readonly SongSection[], sec: number): number {
  let i = parts.length - 1;
  while (i > 0 && sec < parts[i].startSec - NEARLY_SEC) i--;
  return i;
}

/** A stretch of the song that is changed as one. */
export interface SongPart {
  a: number;
  b: number;
  name: string;
  /** All of it: there are no parts to tell apart. */
  whole: boolean;
}

/** The stretch a moment belongs to: the loop it is in, or the part of the song. */
export function partAt(
  s: {
    loopStartSec: number | null; loopEndSec: number | null;
    tempo: { sections: readonly SongSection[] } | null; source: { durationSec: number } | null;
  },
  sec: number,
): SongPart {
  if (s.loopStartSec !== null && s.loopEndSec !== null && sec >= s.loopStartSec && sec <= s.loopEndSec) {
    return { a: s.loopStartSec, b: s.loopEndSec, name: 'the loop', whole: false };
  }
  const parts = s.tempo?.sections ?? [];
  if (parts.length < 2) return { a: 0, b: s.source?.durationSec ?? 0, name: 'the whole song', whole: true };
  const p = parts[partIndexAt(parts, sec)];
  return { a: p.startSec, b: p.endSec, name: sectionName(p.label), whole: false };
}
