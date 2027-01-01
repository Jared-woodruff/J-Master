// Stems and recordings as data: what lies on the desk over the song. The generator's
// stems, the rest (whatever they leave out), and what you sang or played on top,
// a fader each. What the faders ask for is the same few lines of arithmetic
// for what plays and for what is written. Pure: no store, no audio.
import type { ChainParams } from '../audio/dsp/params';
import { TAKE } from '../audio/layers';

/** The lane for what the stems leave out; without stems it is the whole song. */
export const REST = 'rest';
/** A stem's id begins with this (a take's with TAKE). */
export const STEM = 'stem:';
/**
 * A stem of another render of the song begins with this: it isn't in the
 * file, so it can't be turned down in it. A set of them plays in the song's
 * place, and the rest, which is then the whole song, stays silent.
 */
export const APART = 'alt:';
export const isApart = (lane: { id: string }): boolean => lane.id.startsWith(APART);
/** The song's place is taken by stems of another render: the rest is out, and is no lane of its own. */
export const songReplaced = (stems: readonly { id: string; missing?: boolean }[]): boolean => stems.some((s) => isApart(s) && !s.missing);

export const FADER_MIN = -24;
export const FADER_MAX = 12;
export const NUDGE_MAX_MS = 500;
export const ROOM_START = 0.25;
/** More than this is no desk any more, and too much for a small machine's memory. */
export const MAX_STEMS = 12;

/** One lane's controls. A lane nobody touched stands at 0 dB. */
export interface Fader {
  db: number;
  mute?: boolean;
  /** A take's own: moved by this (ms, later is more), the room around it (0..1), left as it was recorded. */
  nudge?: number;
  room?: number;
  raw?: boolean;
}
export type Faders = Readonly<Record<string, Fader>>;

export type StemKind = 'vocal' | 'instrumental' | 'part';

export interface DeskStem {
  id: string;
  /** What the lane is called: Vocals, Drums. */
  name: string;
  kind: StemKind;
  /** The file it came from, and where that is (null: nowhere to go back to). */
  file: string;
  path: string | null;
  /** Its name inside a zip. */
  entry?: string;
  /** How it lies in the song: moved by so many samples, turned by so much. And what its file is known by: how long it was, and how it went. */
  laid?: { lag: number; gain: number; length: number; mark: number[] };
  /** Its file wasn't there any more when the project opened, or held another sound. */
  missing?: boolean;
}

export interface DeskTake {
  id: string;
  name: string;
  /** The recording on disk (null when it could not be saved). */
  path: string | null;
  /** Where in the song its first sample goes, before any nudge. */
  at: number;
  lengthSec: number;
  /** What its file is known by, with its length: how it went. */
  mark: number[];
  /** Recorded here; otherwise a file laid on top. */
  recorded: boolean;
  /** Being worked into the song, in it, or not found again. */
  status: 'sitting' | 'ready' | 'missing';
  /** In it, and being worked over: its room was changed. */
  working?: boolean;
}

const REST_FADER: Fader = { db: 0 };
export const faderOf = (faders: Faders, id: string): Fader => faders[id] ?? REST_FADER;

/** A lane as it was found: nothing of it needs saving. */
const atRest = (f: Fader): boolean => f.db === 0 && !f.mute && !f.nudge && f.room === undefined && !f.raw;

export function withFader(faders: Faders, id: string, patch: Partial<Fader>): Faders {
  const next = { ...faderOf(faders, id), ...patch };
  for (const k of ['mute', 'raw', 'nudge'] as const) if (!next[k]) delete next[k];
  const out: Record<string, Fader> = { ...faders };
  if (atRest(next)) delete out[id]; else out[id] = next;
  return out;
}

const lin = (db: number): number => (db === 0 ? 1 : Math.pow(10, db / 20));

type Lane = { id: string };

/**
 * What the faders make of the song, in the terms the mix is made in: the
 * source at one gain, and each layer added or taken away from it. A stem is
 * in the source already, so its gain is by how much it differs from the rest's;
 * a take is not, so its gain is its own. Null when nothing moves: with every
 * fader at 0 it is the file itself that plays.
 *
 * `solo`: the lanes heard on their own (a way of listening, never written).
 */
export function deskMix(
  stems: readonly Lane[], takes: readonly Lane[], faders: Faders, solo: readonly string[] = [],
): ChainParams['mix'] {
  const gain = (id: string): number => {
    const f = faderOf(faders, id);
    if (solo.length > 0 ? !solo.includes(id) : f.mute) return 0;
    return lin(f.db);
  };
  const base = gain(REST);
  const gains: Record<string, number> = {};
  for (const lane of stems) {
    const by = gain(lane.id) - (isApart(lane) ? 0 : base);
    if (by !== 0) gains[lane.id] = by;
  }
  for (const { id } of takes) {
    const g = gain(id);
    if (g !== 0) gains[id] = g;
  }
  return base === 1 && Object.keys(gains).length === 0 ? null : { base, gains };
}

/** The lanes a master goes without although their faders ask for them: their files are gone. */
export function deskLost(stems: readonly DeskStem[], takes: readonly DeskTake[], faders: Faders): (DeskStem | DeskTake)[] {
  const asked = deskMix(stems, takes, faders)?.gains ?? {};
  return [...stems.filter((x) => x.missing), ...takes.filter((x) => x.status === 'missing')].filter((x) => x.id in asked);
}

/** That, in words; null when nothing is missed. */
export function lostText(lost: readonly { id: string; name: string }[]): string | null {
  if (lost.length === 0) return null;
  const one = lost.length === 1, sound = lost.every((x) => x.id.startsWith(TAKE));
  const without = sound ? (one ? 'it' : 'them') : one ? 'its volume change' : 'their volume changes';
  return `Not found: ${lost.map((x) => x.name).join(', ')}. The master goes out without ${without}.`;
}

/** The number the next recording over this song gets. */
export const nextTakeNumber = (takes: readonly { name: string }[]): number =>
  takes.reduce((top, t) => Math.max(top, Number(/^Recording (\d+)$/.exec(t.name)?.[1] ?? 0)), 0) + 1;

// ── versions: the same song without its singer, or with nothing else ──
export type Version = 'full' | 'instrumental' | 'acapella';

/** The version the mutes make, when it is one with a name; null when they make something else. */
export function versionOf(stems: readonly DeskStem[], faders: Faders): Version | null {
  const out = (id: string) => !!faderOf(faders, id).mute;
  const sung = stems.filter((s) => s.kind === 'vocal');
  const others = [...stems.filter((s) => s.kind !== 'vocal').map((s) => s.id), ...(songReplaced(stems) ? [] : [REST])];
  if (sung.length === 0) return others.some(out) ? null : 'full';
  if (sung.every((s) => !out(s.id))) return others.every(out) ? 'acapella' : others.some(out) ? null : 'full';
  return sung.every((s) => out(s.id)) && !others.some(out) ? 'instrumental' : null;
}

/** A file's name with the version in it: "Song (Instrumental).wav". */
export function versionName(name: string, version: Version | null): string {
  const said = version === 'instrumental' ? 'Instrumental' : version === 'acapella' ? 'Acapella' : null;
  if (!said || name.toLowerCase().includes(said.toLowerCase())) return name;
  return name.replace(/(\.[^.]+)?$/, (ext) => ` (${said})${ext}`);
}

/** The faders with the mutes of a version. Levels stay as they are, and so do your own takes. */
export function asVersion(stems: readonly DeskStem[], faders: Faders, version: Version): Faders {
  let out = faders;
  for (const s of stems) {
    const mute = version === 'instrumental' ? s.kind === 'vocal' : version === 'acapella' ? s.kind !== 'vocal' : false;
    out = withFader(out, s.id, { mute });
  }
  return withFader(out, REST, { mute: version === 'acapella' || songReplaced(stems) });
}

/** What a report or an export says of the desk: "Vocals +1.5 dB", "Drums muted", "Recording 1". */
export function deskSummary(stems: readonly DeskStem[], takes: readonly DeskTake[], faders: Faders): string[] {
  const out: string[] = [];
  const say = (name: string, f: Fader) => {
    if (f.mute) out.push(`${name} muted`);
    else if (f.db !== 0) out.push(`${name} ${faderText(f.db)}`);
  };
  for (const s of stems) say(s.name, faderOf(faders, s.id));
  if (!songReplaced(stems)) say(stems.length > 0 ? 'The rest' : 'The song', faderOf(faders, REST));
  for (const t of takes) {
    const f = faderOf(faders, t.id);
    if (!f.mute) out.push(f.db === 0 ? t.name : `${t.name} ${faderText(f.db)}`);
  }
  return out;
}

/** Where a level is along a fader (0..1), and the other way round. */
export const faderPlace = (db: number): number => (Math.max(FADER_MIN, Math.min(FADER_MAX, db)) - FADER_MIN) / (FADER_MAX - FADER_MIN);
/** (Within a hair of 0 dB it is 0 dB: that is where the song is your file.) */
export const faderDb = (place: number): number => {
  const db = FADER_MIN + Math.max(0, Math.min(1, place)) * (FADER_MAX - FADER_MIN);
  return Math.abs(db) < 0.3 ? 0 : Math.round(db * 10) / 10;
};

export const faderText = (db: number): string => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`;

// ── what a stem is, from what its file is called ──────────────────────
/** Most telling first: "no vocals" is not a vocal, "bass guitar" is a bass. */
const PARTS: [RegExp, string, StemKind][] = [
  [/\b(no|without|minus|less)[\s_-]*(voc|voice|vox)|instrumental|\binst\b|karaoke|minus[\s_-]*one|accompan/i, 'Instrumental', 'instrumental'],
  [/back(ing|ground|up)?[\s_-]*(voc|vox|voice|sing)|\bbgv|\bbv[sx]?\b|harmon(y|ies)|choir|adlib|ad-lib/i, 'Backing vocals', 'vocal'],
  [/voc|\bvox\b|voice|\bsing(er|ing)?\b|a[\s_-]?cap+ella/i, 'Vocals', 'vocal'],
  [/perc/i, 'Percussion', 'part'],
  [/drum|\bkit\b|\bbeat/i, 'Drums', 'part'],
  [/bass|\b808/i, 'Bass', 'part'],
  [/guit|\bgtr/i, 'Guitar', 'part'],
  [/piano|\bkeys?\b|keyboard|organ|rhodes/i, 'Keys', 'part'],
  [/synth|\bpads?\b|\barp/i, 'Synth', 'part'],
  [/string|violin|viola|cello|orchest/i, 'Strings', 'part'],
  [/brass|horns?\b|trumpet|trombone|\bsax/i, 'Brass', 'part'],
  [/woodwind|flute|clarinet|oboe/i, 'Woodwinds', 'part'],
  [/\bs?fx\b|effects?\b/i, 'Effects', 'part'],
  [/\bother|\brest\b|residual|\bmisc|\bmusic\b/i, 'Other', 'part'],
];

/** A name `readStemNames` gave because it knew the part, not one of the file's own. */
export const isPartName = (name: string): boolean => PARTS.some(([, part]) => part === name.replace(/ \d+$/, ''));

const bare = (file: string): string => file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
/** Digits and letters apart: "0_Vocals" and "Song-01drums" read as words. */
const words = (s: string): string => s.replace(/[_\-.()[\]]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(\d)([a-z])/gi, '$1 $2');

/** What the files have in common at the start: the song's name, most likely. */
function commonStart(names: readonly string[]): number {
  if (names.length < 2) return 0;
  let n = 0;
  const [a] = names;
  while (n < a.length && names.every((x) => x[n]?.toLowerCase() === a[n].toLowerCase())) n++;
  // Not in the middle of a word: "Bass" and "Backing" share a B, not a name.
  while (n > 0 && /[a-z0-9]/i.test(a[n - 1]) && names.some((x) => /[a-z0-9]/i.test(x[n] ?? ''))) n--;
  return n;
}

const partOf = (text: string) => PARTS.find(([re]) => re.test(words(text)));

/**
 * What each file holds, from its name: the song's own name put aside first,
 * so a stem of "Bassline Bully" isn't a bass for that.
 */
export function readStemNames(files: readonly string[], song: string | null): { name: string; kind: StemKind }[] {
  const names = files.map(bare);
  const cut = commonStart(names);
  const title = song ? bare(song).toLowerCase() : '';
  const seen = new Map<string, number>();
  return names.map((full) => {
    let rest = full.slice(cut);
    if (title.length > 2 && rest.toLowerCase().startsWith(title)) rest = rest.slice(title.length);
    const part = partOf(rest) ?? (rest === full ? undefined : partOf(full));
    const own = words(rest).trim() || words(full).trim();
    const name = part ? part[1] : own.slice(0, 18).trim() || 'Stem';
    const key = name.toLowerCase(), n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { name: n === 1 ? name : `${name} ${n}`, kind: part ? part[2] : 'part' };
  });
}

/** Several files that name the parts of a song: its stems, not an album. */
export function lookLikeStems(files: readonly string[], song: string | null): boolean {
  if (files.length < 2) return false;
  const names = files.map(bare);
  const cut = commonStart(names);
  const title = song ? bare(song).toLowerCase() : '';
  const named = names.filter((full) => {
    const rest = full.slice(cut);
    return !!partOf(title.length > 2 && rest.toLowerCase().startsWith(title) ? rest.slice(title.length) : rest);
  }).length;
  return named >= 2 && named / files.length >= 0.6;
}

/**
 * Which of the files is the song itself, the others being its stems: -1 when
 * none is. Either every other name starts with its name, or it is the only one
 * that names no part.
 */
export function songAmong(files: readonly string[]): number {
  if (files.length < 3) return -1;
  const names = files.map((f) => bare(f).toLowerCase());
  const named = names.map((n, i) => names.every((x, k) => k === i || (x.length > n.length && x.startsWith(n) && !/[a-z0-9]/i.test(x[n.length]))));
  const alone = names.map((n, i) => !partOf(n) && names.every((x, k) => k === i || !!partOf(x)));
  const at = named.indexOf(true) >= 0 ? named.indexOf(true) : alone.indexOf(true);
  return at >= 0 && lookLikeStems(files.filter((_, i) => i !== at), files[at]) ? at : -1;
}

/** A name that says which part of a song it is. */
export const namesPart = (file: string): boolean => !!partOf(bare(file));

// ── what a recording is cut into ──────────────────────────────────────
/** From recorded sample `index` on, the song went in from `pos` on. */
export interface Run { index: number; pos: number }
/** Samples [a, b) of the recording, sung to the song from `at` on. */
export interface Cut { a: number; b: number; at: number }

/**
 * What was sung to which moment of the song. `late` is how long a sample of
 * the song takes to reach the ears, and what they answer with to come back:
 * sample `i` of the recording belongs to what went in `late` samples before
 * it. A loop's laps come out one by one, the last one up to `stop`, where
 * the song stopped. Nothing from before `from` is kept (the count-in), and
 * no scrap shorter than `least`.
 */
export function cutRecording(
  total: number, runs: readonly Run[], stop: number, late: number, from: number, least: number,
): Cut[] {
  const out: Cut[] = [];
  runs.forEach((run, i) => {
    let a = run.index + late, at = run.pos;
    const b = Math.min(total, (runs[i + 1]?.index ?? stop) + late);
    if (at < from) { a += from - at; at = from; }
    // Asked for so early that what was sung to it came before the tape ran.
    if (a < 0) { at -= a; a = 0; }
    if (b - a >= least) out.push({ a, b, at });
  });
  return out;
}

/** Where recording sets in, in samples of the song. Before 0 the song hasn't begun: its beat has. */
export interface PunchIn {
  /** The bar line (or the moment) you come in on. */
  from: number;
  /** Where the song starts to roll. */
  roll: number;
  /** The beats counted. */
  counts: number[];
}

/**
 * One bar counted in before the bar the playhead is in (or the next, when it
 * is all but there), and never before the song's first bar line. A song that
 * drifts is counted on its tracked beats; one without a pulse just rolls two
 * seconds early, and nothing is counted.
 */
export function punchIn(
  at: number, fs: number,
  tempo: { bpm: number; firstBarSec: number; beats: readonly number[]; downbeat: number; drift: unknown } | null, countIn: boolean,
): PunchIn {
  const lead = 2 * fs;
  if (!tempo || !(tempo.bpm > 0)) return { from: at, roll: countIn ? at - lead : at, counts: [] };
  const beat = (60 / tempo.bpm) * fs;
  let from: number, period = beat;
  const followed = tempo.drift && tempo.beats.length > 8;
  if (followed) {
    const bars = tempo.beats.filter((_, i) => (i - tempo.downbeat) % 4 === 0).map((s) => s * fs);
    // The last bar line at or before the playhead (or a hair past it).
    let k = -1;
    while (k + 1 < bars.length && bars[k + 1] <= at + beat / 4) k++;
    k = Math.max(0, k);
    from = bars[k];
    if (bars[k + 1]) period = (bars[k + 1] - bars[k]) / 4;
  } else {
    const bar = 4 * beat, first = tempo.firstBarSec * fs;
    from = first + Math.floor((at + beat / 4 - first) / bar) * bar;
    while (from < -beat / 4) from += bar;
  }
  from = Math.round(from);
  if (!countIn) return { from, roll: from, counts: [] };
  return { from, roll: Math.round(from - 4 * period - fs * 0.05), counts: [4, 3, 2, 1].map((k) => Math.round(from - k * period)) };
}

// ── from disk ─────────────────────────────────────────────────────────
const within = (v: unknown, lo: number, hi: number, dflt: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt);
/** A short loop sung over for a quarter of an hour. */
const MOST_TAKES = 500;
const LANE_ID = new RegExp(`^(${REST}|(${STEM}|${APART}|${TAKE})\\d{1,6})$`);

export function cleanFaders(raw: unknown): Faders {
  const out: Record<string, Fader> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 2 * MOST_TAKES)) {
    if (!LANE_ID.test(id) || !v || typeof v !== 'object') continue;
    const f = v as Record<string, unknown>;
    const next: Fader = { db: within(f.db, FADER_MIN, FADER_MAX, 0) };
    if (f.mute === true) next.mute = true;
    if (id.startsWith(TAKE)) {
      const nudge = within(f.nudge, -NUDGE_MAX_MS, NUDGE_MAX_MS, 0);
      if (nudge) next.nudge = nudge;
      if (typeof f.room === 'number') next.room = within(f.room, 0, 1, ROOM_START);
      if (f.raw === true) next.raw = true;
    }
    if (!atRest(next)) out[id] = next;
  }
  return out;
}

/** The desk in a project: where each lane's sound is, and what it is called. */
export interface SavedDesk {
  stems: Pick<DeskStem, 'id' | 'name' | 'kind' | 'file' | 'path' | 'entry' | 'laid'>[];
  takes: Pick<DeskTake, 'id' | 'name' | 'path' | 'at' | 'lengthSec' | 'mark' | 'recorded'>[];
  /** How long the song was that it was laid over, in samples: another file is another song. */
  songLength: number;
}

const text = (v: unknown, most: number): string => (typeof v === 'string' ? v.slice(0, most) : '');
/**
 * A lane's name out of a project. Up to 3.3 the desk wrote its own in
 * capitals (VOCALS, TAKE 2): those read as it would give them now.
 */
function laneName(v: unknown): string {
  const name = text(v, 24), said = name.replace(/ \d+$/, '');
  const now = said === 'TAKE' ? 'Recording' : said === 'STEM' ? 'Stem' : said === 'FX' ? 'Effects'
    : PARTS.find(([, part]) => part.toUpperCase() === said)?.[1];
  return now ? now + name.slice(said.length) : name;
}
const markOf = (v: unknown): number[] => (Array.isArray(v) ? v : []).slice(0, 16).filter((x) => typeof x === 'number' && Number.isFinite(x));

export function cleanDesk(raw: unknown): SavedDesk | null {
  const r = raw as { stems?: unknown; takes?: unknown; songLength?: unknown } | null;
  if (!r || typeof r !== 'object') return null;
  const ids = new Set<string>();
  const fresh = (id: unknown, ...starts: string[]): id is string => {
    if (typeof id !== 'string' || !starts.some((x) => id.startsWith(x)) || !LANE_ID.test(id) || ids.has(id)) return false;
    ids.add(id);
    return true;
  };
  const stems = (Array.isArray(r.stems) ? r.stems : []).slice(0, MAX_STEMS).flatMap((s: any): SavedDesk['stems'] => {
    if (!s || !text(s.path, 1000) || !fresh(s.id, STEM, APART)) return [];
    const kind: StemKind = s.kind === 'vocal' || s.kind === 'instrumental' ? s.kind : 'part';
    const laid = s.laid && [s.laid.lag, s.laid.gain, s.laid.length].every((v) => typeof v === 'number' && Number.isFinite(v))
      && Math.abs(s.laid.lag) <= 48000 && Math.abs(s.laid.gain) <= 4 ? {
        lag: s.laid.lag, gain: s.laid.gain, length: s.laid.length, mark: markOf(s.laid.mark),
      } : null;
    return [{
      id: s.id, name: laneName(s.name) || 'Stem', kind, file: text(s.file, 300), path: text(s.path, 1000),
      ...(text(s.entry, 500) ? { entry: text(s.entry, 500) } : {}),
      ...(laid ? { laid } : {}),
    }];
  });
  const takes = (Array.isArray(r.takes) ? r.takes : []).slice(-MOST_TAKES).flatMap((t: any): SavedDesk['takes'] => {
    if (!t || !text(t.path, 1000) || !fresh(t.id, TAKE)) return [];
    return [{
      id: t.id, name: laneName(t.name) || 'Recording', path: text(t.path, 1000),
      at: Math.round(within(t.at, -48000 * 60, 48000 * 36000, 0)), lengthSec: within(t.lengthSec, 0, 36000, 0), mark: markOf(t.mark),
      recorded: t.recorded !== false,
    }];
  });
  if (stems.length === 0 && takes.length === 0) return null;
  return { stems, takes, songLength: Math.round(within(r.songLength, 0, 48000 * 36000, 0)) };
}

/** The highest number in use, so a lane that arrives now gets one of its own. */
export function lastLaneNumber(lanes: readonly Lane[], faders: Faders): number {
  let top = 0;
  for (const id of [...lanes.map((l) => l.id), ...Object.keys(faders)]) top = Math.max(top, Number(id.split(':')[1]) || 0);
  return top;
}
