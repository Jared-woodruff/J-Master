// Which style suits a song: read from its pace, its bass, its highs and how
// far it moves between quiet and loud. What "Master it for me" gives a song,
// and what every song of a list gets when each is to have its own. A first
// pick, never a verdict: every other style stays one press away.

export interface SongMeasures {
  /** Its spectrum in even steps from 20 Hz to 20 kHz, dB; null when it couldn't be read. */
  bands: ArrayLike<number> | null;
  /** 0 when it has no steady beat. */
  bpm: number;
  lufs: number;
  truePeakDb: number;
  /** From its quiet parts to its loud ones, LU. */
  lra: number;
  /** Where its sound stops, when it stops short. */
  cutoffHz: number | null;
}

export interface Suit {
  presetId: string;
  /** Why this one, in a sentence about the song. */
  why: string;
  /** How much of it: a song that came squashed gets less of everything. */
  amount: number;
}

export function suits(m: SongMeasures): Suit {
  // More glue and drive on top of 6 dB of dynamics only crushes a song.
  const plr = m.truePeakDb - m.lufs;
  const amount = m.lufs > -70 && plr < 8 ? 0.6 : m.lufs > -70 && plr < 10 ? 0.8 : 1;
  return { ...styleFor(m), amount };
}

function styleFor({ bands, bpm, lra, cutoffHz }: SongMeasures): { presetId: string; why: string } {
  const fallback = { presetId: 'pop', why: 'Nothing points to one style, so it got the one that suits most songs.' };
  if (!bands || bands.length === 0) return fallback;
  // Each range against the song's own average level.
  const n = bands.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += bands[i];
  const mean = sum / n;
  const bandAt = (fLo: number, fHi: number): number => {
    let total = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const f = 20 * Math.pow(1000, (i + 0.5) / n);
      if (f >= fLo && f < fHi) { total += bands[i]; cnt++; }
    }
    return cnt > 0 ? total / cnt - mean : -60;
  };
  const sub = bandAt(20, 90);
  // A song that stops short has nothing above its cut: judged on what it
  // does have, or every such song would read as dark.
  const top = cutoffHz && cutoffHz < 16000 ? cutoffHz : 16000;
  const bright = bandAt(Math.min(6000, top / 2.5), top);
  const middle = bandAt(250, 2000);
  const at = `${Math.round(bpm)} BPM`;
  if (bpm >= 155 && sub > 2) return { presetId: 'dnb', why: `It is fast (${at}) with heavy sub bass.` };
  if (bpm >= 118 && bpm <= 138 && sub > 1.5) return { presetId: 'house', why: `It has a club tempo (${at}) and strong bass.` };
  if (bpm >= 95 && bpm < 118 && sub > 1.5) return { presetId: 'electronic', why: `It has a medium tempo (${at}) and strong bass.` };
  if (bpm >= 80 && bpm <= 108 && sub > 3.5) return { presetId: 'hiphop', why: `The bass leads a slow groove (${at}).` };
  if (bpm > 0 && bpm < 92 && bright < -5) return { presetId: 'rnb', why: `It is slow (${at}) with soft, dark highs.` };
  if (bpm <= 0 && lra > 9) return { presetId: 'cinematic', why: 'It has no steady beat and moves from very quiet to loud.' };
  if (bpm <= 0) return { presetId: 'ambient', why: 'It has no steady beat.' };
  if (bright > 1.5 && bpm >= 100 && bpm <= 145) return { presetId: 'pop', why: `It is bright, at a pop tempo (${at}).` };
  if (middle > 1) return { presetId: 'rock', why: 'Its middle range leads, where guitars and voices are.' };
  return fallback;
}
