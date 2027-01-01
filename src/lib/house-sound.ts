// The sound of your releases: what they have in common, as numbers, and the
// correction that brings another track to it. A release is measured once (its
// spectrum in thirds of an octave, its loudness, its width) and let go: those
// numbers and its file name are all that is kept, and none of it leaves the
// machine. Pure: no store, no engine, no audio. The fit to a single reference
// song lives here too, because a house of one release is that fit.
import { MATCH_EQ_CENTERS } from '../audio/dsp/params';
import { slopeDb } from './meter-math';

/** Bands in a profile: thirds of an octave, 20 Hz to 20 kHz. */
export const PROFILE_BANDS = 30;
/** Releases a house holds. Past this many, one more hardly moves the average. */
export const HOUSE_MAX = 24;
/** What they are called until you give them a name of your own. */
export const HOUSE_NAME = 'Your releases';
export const HOUSE_NAME_MAX = 28;
/** Their name inside a sentence: "your releases", or the name you gave them. */
export const houseInText = (name: string): string => (name === HOUSE_NAME ? 'your releases' : name);

/** A song in numbers, as the engine's profile gives it. */
export interface SongNumbers {
  /** Its spectrum, in dB per band. */
  bands: number[];
  lufs: number;
  /** The energy in its sides against its middle, in dB. */
  sideRatioDb: number;
}

/** A release as the house remembers it: its file name and its numbers. */
export interface HouseSong extends SongNumbers { name: string }

export interface HouseSound { name: string; songs: HouseSong[] }

/** What a fit asks of the chain: gains at MATCH_EQ_CENTERS, and a width. */
export interface MatchFit { deltaGains: number[]; suggestedWidth: number }

export interface HouseAverage {
  /** The average spectrum, each song's own level taken out first (a single song's stays as it was measured). */
  bands: number[];
  /** How far the songs scatter in each band: their standard deviation, in dB. */
  spread: number[];
  /** How much of a difference the fit makes up in each band, 0 to 1. */
  weight: number[];
  lufs: number;
  sideRatioDb: number;
}

/** The middle of band `i`, in Hz. */
export const bandHz = (i: number): number => 20 * Math.pow(1000, (i + 0.5) / PROFILE_BANDS);

// ── the fit ────────────────────────────────────────────────────────────

/** How far one spectrum lies above another as a whole, each band counted by its weight. */
export function levelGap(over: ArrayLike<number>, under: ArrayLike<number>, weight?: ArrayLike<number>): number {
  let sum = 0, of = 0;
  for (let i = 0; i < over.length; i++) {
    const d = over[i] - under[i];
    const w = weight ? weight[i] : 1;
    sum += (Number.isFinite(d) ? d : 0) * w;
    of += w;
  }
  return of > 0 ? sum / of : 0;
}

/**
 * The correction that moves a track's spectrum toward a reference's:
 * shape only (the level between them is taken out, loudness is its own
 * axis), lightly smoothed, on the ten match-EQ centres, capped at ±6 dB;
 * and the width that brings its side energy level with the reference's.
 * A `weight` under 1 leaves that much of a band's difference alone.
 */
export function matchDelta(
  refBands: ArrayLike<number>, refSideDb: number, src: { bands: ArrayLike<number>; sideRatioDb: number },
  weight?: ArrayLike<number>,
): MatchFit {
  const n = refBands.length;
  const gap = levelGap(refBands, src.bands, weight);
  const raw = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const d = refBands[i] - src.bands[i];
    raw[i] = ((Number.isFinite(d) ? d : 0) - gap) * (weight ? weight[i] : 1);
  }
  const smoothed = raw.map((v, i) => (raw[Math.max(0, i - 1)] + 2 * v + raw[Math.min(n - 1, i + 1)]) / 4);
  const deltaGains = MATCH_EQ_CENTERS.map((f) => {
    const pos = (Math.log(f / 20) / Math.log(1000)) * n - 0.5;
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(pos)));
    const i1 = Math.min(n - 1, i0 + 1);
    const t = Math.max(0, Math.min(1, pos - i0));
    return +Math.max(-6, Math.min(6, smoothed[i0] * (1 - t) + smoothed[i1] * t)).toFixed(1);
  });
  // Side energy scales with width², so the dB difference / 40 in log10.
  const suggestedWidth = +Math.max(0.7, Math.min(1.6, Math.pow(10, (refSideDb - src.sideRatioDb) / 40))).toFixed(2);
  return { deltaGains, suggestedWidth };
}

// ── the average ────────────────────────────────────────────────────────

/** A fall this steep from one third of an octave to the next is a codec's wall, not a tone. */
const WALL_DB = 12;
/** Walls are looked for from here up (5 kHz). */
const WALL_FROM = 24;

/**
 * Where a file simply stops: the first band past its codec's wall, or
 * PROFILE_BANDS when it goes all the way up. What isn't in the file is no
 * part of its sound: averaged in, one 16 kHz MP3 among the releases would
 * have the house turn every new track's top down.
 */
export function wallOf(bands: ArrayLike<number>): number {
  for (let i = WALL_FROM; i < bands.length; i++) if (bands[i - 1] - bands[i] > WALL_DB) return i;
  return bands.length;
}

/**
 * How much the fit pulls where the songs scatter by `sd` dB: all the way up
 * to 1 dB (closer than that is the same tone twice), half at 3.5 dB, a tenth
 * at 8.5. A band your own releases can't agree on is the song's, not the
 * house's.
 */
export function agreement(sd: number): number {
  const over = Math.max(0, sd - 1) / 2.5;
  return 1 / (1 + over * over);
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// The store replaces the list, never edits it: the array itself is the key.
const averages = new WeakMap<readonly HouseSong[], HouseAverage>();

/** What the releases have in common; null while there are none. */
export function houseAverage(songs: readonly HouseSong[]): HouseAverage | null {
  const n = songs.length;
  if (n === 0) return null;
  let avg = averages.get(songs);
  if (avg) return avg;
  if (n === 1) {
    // One release: exactly what a match to it as the reference song would do.
    const s = songs[0];
    avg = {
      bands: s.bands, spread: s.bands.map(() => 0), weight: s.bands.map(() => 1),
      lufs: s.lufs, sideRatioDb: s.sideRatioDb,
    };
  } else {
    // Each song against its own level, taken over the bands every one of
    // them has: a missing top would otherwise lift the rest of that song.
    const walls = songs.map((s) => wallOf(s.bands));
    const shared = Math.min(...walls);
    const shapes = songs.map((s) => {
      let own = 0;
      for (let i = 0; i < shared; i++) own += s.bands[i];
      own /= shared;
      return s.bands.map((v) => v - own);
    });
    const bands: number[] = [], spread: number[] = [], weight: number[] = [];
    for (let i = 0; i < PROFILE_BANDS; i++) {
      const have = shapes.filter((_, k) => i < walls[k]);
      const from = have.length > 0 ? have : shapes;
      const mean = from.reduce((a, s) => a + s[i], 0) / from.length;
      const sd = from.length > 1
        ? Math.sqrt(from.reduce((a, s) => a + (s[i] - mean) ** 2, 0) / (from.length - 1)) : 0;
      bands.push(mean);
      spread.push(sd);
      // A band only some of them have speaks for that share of the house.
      weight.push(agreement(sd) * (have.length / n));
    }
    avg = {
      bands, spread, weight,
      // The middle one, not the mean: the level the releases share is where
      // most of them are, and one interlude or one loud single among them
      // must not move it. (An average of energies would follow the loudest.)
      lufs: median(songs.map((s) => s.lufs)),
      // The same for the width: a mono release reads -100 dB and worse.
      sideRatioDb: median(songs.map((s) => s.sideRatioDb)),
    };
  }
  averages.set(songs, avg);
  return avg;
}

const fits = new WeakMap<object, { songs: readonly HouseSong[]; fit: MatchFit }>();

/** The correction that brings a song to the house; null while the house is empty. */
export function houseFit(songs: readonly HouseSong[], src: { bands: number[]; sideRatioDb: number }): MatchFit | null {
  const avg = houseAverage(songs);
  if (!avg) return null;
  const known = fits.get(src);
  if (known?.songs === songs) return known.fit;
  const fit = matchDelta(avg.bands, avg.sideRatioDb, src, fitWeight(songs, avg, src.bands));
  fits.set(src, { songs, fit });
  return fit;
}

/** The pull in each band for one track: none past its own wall, where there is nothing to turn up. */
export function fitWeight(songs: readonly HouseSong[], avg: HouseAverage, bands: ArrayLike<number>): number[] | undefined {
  if (songs.length < 2) return undefined;
  const wall = wallOf(bands);
  return avg.weight.map((w, i) => (i < wall ? w : 0));
}

/** From 40 Hz to 16 kHz: under and over that every song wanders, and nobody hears it as the balance. */
const isHeard = (i: number): boolean => bandHz(i) >= 40 && bandHz(i) <= 16000;

/**
 * How far a song's balance sits from the average, in dB: the RMS of what is
 * between them once their levels are lined up.
 */
export function balanceDistance(avg: HouseAverage, bands: ArrayLike<number>): number {
  const wall = wallOf(bands);
  const heard = avg.bands.map((_, i) => (isHeard(i) && i < wall && avg.weight[i] > 0 ? 1 : 0));
  const gap = levelGap(avg.bands, bands, heard);
  let sum = 0, of = 0;
  for (let i = 0; i < heard.length; i++) {
    if (!heard[i]) continue;
    sum += (avg.bands[i] - bands[i] - gap) ** 2;
    of++;
  }
  return of > 0 ? Math.sqrt(sum / of) : 0;
}

// ── the picture ────────────────────────────────────────────────────────

/** What "Match a song" draws, in dB around the middle of what the track is brought to. */
export interface MatchPicture {
  to: number[];
  /** How far the releases differ around it; null for a single one. */
  spread: readonly number[] | null;
  src: number[] | null;
  /** The scale. */
  top: number;
  bottom: number;
}

/**
 * Both spectra as they compare: at one level (the one the fit lines them up
 * at) and tilted so that a balanced mix reads level, as the meters draw it.
 */
export function matchPicture(
  to: ArrayLike<number>, src: ArrayLike<number> | null, spread: readonly number[] | null = null, weight?: ArrayLike<number>,
): MatchPicture {
  const n = to.length;
  const tilted = (v: ArrayLike<number>, by: number) => Array.from({ length: n }, (_, i) => v[i] + slopeDb(bandHz(i)) + by);
  const heard = Array.from({ length: n }, (_, i) => (isHeard(i) ? 1 : 0));
  const mid = levelGap(tilted(to, 0), new Array<number>(n).fill(0), heard);
  const out: MatchPicture = {
    to: tilted(to, -mid), spread,
    src: src ? tilted(src, levelGap(to, src, weight) - mid) : null,
    top: 6, bottom: -6,
  };
  for (let i = 0; i < n; i++) {
    if (!isHeard(i)) continue;
    const s = out.src?.[i] ?? 0, w = spread?.[i] ?? 0;
    out.top = Math.max(out.top, out.to[i] + w, s);
    out.bottom = Math.min(out.bottom, out.to[i] - w, s);
  }
  // Some air at both ends; a song that isn't one doesn't get to flatten the rest.
  out.top = Math.min(24, out.top + 2);
  out.bottom = Math.max(-24, out.bottom - 2);
  return out;
}

/** The open song alone, before there is anything to compare it with. */
export function ownPicture(src: ArrayLike<number>): MatchPicture {
  const own = matchPicture(src, null);
  return { ...own, src: own.to, to: [] };
}

// ── what is kept ───────────────────────────────────────────────────────

const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/**
 * A release, checked: from the settings file, or fresh from the analysis.
 * Null when any number is missing or makes no sense (silence measures
 * -70 LUFS or less): half a spectrum would teach the house a wrong tone.
 */
export function cleanSong(raw: unknown): HouseSong | null {
  const s = raw as Partial<Record<keyof HouseSong, unknown>> | null;
  if (!s || typeof s !== 'object' || typeof s.name !== 'string') return null;
  const name = s.name.trim().slice(0, 200);
  if (!name || !inRange(s.lufs, -69.99, 30) || !inRange(s.sideRatioDb, -300, 300)) return null;
  const bands = s.bands;
  if (!Array.isArray(bands) || bands.length !== PROFILE_BANDS || !bands.every((v) => inRange(v, -200, 200))) return null;
  return { name, lufs: s.lufs, sideRatioDb: s.sideRatioDb, bands: [...bands] };
}

/** The same file measured twice: its name and every number. */
export function sameSong(a: HouseSong, b: HouseSong): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 0.005;
  return a.name === b.name && near(a.lufs, b.lufs) && near(a.sideRatioDb, b.sideRatioDb)
    && a.bands.every((v, i) => near(v, b.bands[i]));
}

/** The name of a house as it is shown: one line, never empty. */
export function cleanHouseName(raw: unknown): string {
  if (typeof raw !== 'string') return HOUSE_NAME;
  // By characters, not code units: a cut never leaves half of one behind.
  const name = [...raw.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, HOUSE_NAME_MAX).join('').trim();
  return name || HOUSE_NAME;
}

/** A house sound from the settings file: what makes sense of it, and no more than it can hold. */
export function cleanHouse(raw: unknown): HouseSound {
  const h = (raw && typeof raw === 'object' ? raw : {}) as { name?: unknown; songs?: unknown };
  const songs: HouseSong[] = [];
  for (const r of Array.isArray(h.songs) ? h.songs : []) {
    if (songs.length >= HOUSE_MAX) break;
    const song = cleanSong(r);
    if (song && !songs.some((x) => sameSong(x, song))) songs.push(song);
  }
  // Up to 3.3 one without a name of its own was saved as MY SOUND.
  return { name: h.name === 'MY SOUND' ? HOUSE_NAME : cleanHouseName(h.name), songs };
}
