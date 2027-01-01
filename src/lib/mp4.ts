// An MP4 file with one H.264 picture track and one AAC sound track, written
// as it is made. The index goes to the front, where a player on the web
// looks first: its room is set aside at the start and filled in at the end,
// so nothing has to be moved or held in memory.

export interface Mp4Plan {
  width: number;
  height: number;
  fps: number;
  frames: number;
  sampleRate: number;
  /** How long the sound is, in samples; what the encoder added before and after is left out by the index. */
  samples: number;
  /** AAC frames there will be. */
  soundFrames: number;
  /** Samples the encoder puts before the first one of the song. */
  priming: number;
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
}

/** What the picture's colours are measured in, as the encoder says. */
export interface Colour { primaries?: string | null; transfer?: string | null; matrix?: string | null; fullRange?: boolean | null }

/** What an encoder has to say about its track before anybody can read it. */
export interface Codecs { avcC: Uint8Array; colour: Colour | null; aac: Uint8Array }

/** Bytes that go over some written before. */
export interface Patch { offset: number; data: Uint8Array }

/** One AAC frame. */
export const AAC_FRAME = 1024;

type Part = Uint8Array | number[];
const text = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
const u16 = (v: number): number[] => [(v >>> 8) & 255, v & 255];
const u32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u64 = (v: number): number[] => [...u32(Math.floor(v / 2 ** 32)), ...u32(v % 2 ** 32)];
const zeros = (n: number): number[] => new Array(n).fill(0);

function join(parts: readonly Part[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function box(type: string, ...parts: Part[]): Uint8Array {
  const size = parts.reduce((n, p) => n + p.length, 8);
  return join([u32(size), text(type), ...parts]);
}

/** A box with a version and flags. */
const full = (type: string, version: number, flags: number, ...parts: Part[]): Uint8Array =>
  box(type, [version, ...u32(flags).slice(1)], ...parts);

/** Many numbers at once: a long video has thousands. */
function table(values: ArrayLike<number>, wide = false): Uint8Array {
  const out = new Uint8Array(values.length * (wide ? 8 : 4));
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) {
    if (wide) { view.setUint32(i * 8, Math.floor(values[i] / 2 ** 32)); view.setUint32(i * 8 + 4, values[i] % 2 ** 32); } else view.setUint32(i * 4, values[i]);
  }
  return out;
}

const UNITY = [...u32(0x10000), ...zeros(12), ...u32(0x10000), ...zeros(12), ...u32(0x40000000)];

/** One track's samples: where they lie and how big they are. */
class Track {
  readonly sizes: number[] = [];
  readonly keys: number[] = [];
  /** Where each run of samples starts in the file, and how many are in it. */
  readonly runs: { at: number; count: number }[] = [];

  index(length: number): Uint8Array[] {
    const perRun: number[] = [];
    let last = -1, entries = 0;
    this.runs.forEach((r, i) => {
      if (r.count === last) return;
      perRun.push(i + 1, r.count, 1);
      last = r.count;
      entries++;
    });
    return [
      full('stts', 0, 0, u32(1), u32(this.sizes.length), u32(length)),
      ...(this.keys.length > 0 && this.keys.length < this.sizes.length ? [full('stss', 0, 0, u32(this.keys.length), table(this.keys))] : []),
      full('stsc', 0, 0, u32(entries), table(perRun)),
      full('stsz', 0, 0, u32(0), u32(this.sizes.length), table(this.sizes)),
      full('co64', 0, 0, u32(this.runs.length), table(this.runs.map((r) => r.at), true)),
    ];
  }
}

const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13 };
const MATRIX: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

/** A descriptor inside an 'esds' box. */
const descriptor = (tag: number, body: Part): number[] => [tag, 0x80, 0x80, 0x80, body.length, ...body];

export class Mp4Writer {
  private readonly picture = new Track();
  private readonly sound = new Track();
  /** Where the next byte goes. */
  private at = 0;
  private readonly head = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
  private readonly room: number;
  private readonly plan: Mp4Plan;

  constructor(plan: Mp4Plan) {
    this.plan = plan;
    // A run of each track for every second, and the odd one more.
    const runs = Math.ceil(plan.frames / plan.fps) + 2;
    const words = [plan.title, plan.artist, plan.album, plan.year].reduce((n, s) => n + (s ? s.length * 3 + 32 : 0), 0);
    this.room = 2048 + words + plan.frames * 8 + plan.soundFrames * 4 + runs * 2 * (8 + 12);
  }

  /** The first bytes of the file: what it is, the index's room, and the start of the media. */
  begin(): Uint8Array {
    const out = join([this.head, u32(this.room), text('free'), new Uint8Array(this.room - 8), u32(1), text('mdat'), u64(16)]);
    this.at = out.length;
    return out;
  }

  /** A stretch of the video: its frames, then the sound under them. */
  stretch(frames: readonly { data: Uint8Array; key: boolean }[], sound: readonly Uint8Array[]): Uint8Array {
    const parts: Uint8Array[] = [];
    const run = (track: Track, samples: readonly Uint8Array[]) => {
      if (samples.length === 0) return;
      track.runs.push({ at: this.at, count: samples.length });
      for (const s of samples) { track.sizes.push(s.length); parts.push(s); this.at += s.length; }
    };
    frames.forEach((f, i) => { if (f.key) this.picture.keys.push(this.picture.sizes.length + i + 1); });
    run(this.picture, frames.map((f) => f.data));
    run(this.sound, sound);
    return join(parts);
  }

  /** What has to be put in once everything is written: the index, and how much media there is. */
  finish(codecs: Codecs): Patch[] {
    const index = this.index(codecs);
    const left = this.room - index.length;
    if (left < 8) throw new Error('the video’s index has outgrown its room');
    const media = this.head.length + this.room;
    return [
      { offset: this.head.length, data: join([index, u32(left), text('free')]) },
      { offset: media + 8, data: new Uint8Array(u64(this.at - media)) },
    ];
  }

  private index({ avcC, colour, aac }: Codecs): Uint8Array {
    const p = this.plan;
    // Everything is counted in samples of the sound.
    const scale = p.sampleRate;
    const pictureLength = Math.round((this.picture.sizes.length / p.fps) * scale);
    const length = Math.max(pictureLength, p.samples);
    const track = (id: number, duration: number, volume: number, w: number, h: number): Uint8Array => full(
      'tkhd', 0, 3, zeros(8), u32(id), zeros(4), u32(duration), zeros(8), u16(0), u16(id === 1 ? 0 : 1), u16(volume), u16(0),
      UNITY, u32(w * 0x10000), u32(h * 0x10000));
    const media = (timescale: number, duration: number, kind: string, name: string, header: Uint8Array, entry: Uint8Array, samples: Uint8Array[]) => box('mdia',
      full('mdhd', 0, 0, zeros(8), u32(timescale), u32(duration), u16(0x55c4), u16(0)),
      full('hdlr', 0, 0, zeros(4), text(kind), zeros(12), text(name), [0]),
      box('minf', header, box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box('stbl', full('stsd', 0, 0, u32(1), entry), ...samples)));
    const colr = colour && box('colr', text('nclx'),
      u16(PRIMARIES[colour.primaries ?? ''] ?? 2), u16(TRANSFER[colour.transfer ?? ''] ?? 2), u16(MATRIX[colour.matrix ?? ''] ?? 2), [colour.fullRange ? 0x80 : 0]);
    const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(p.width), u16(p.height), u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(24), u16(0xffff),
      box('avcC', avcC), ...(colr ? [colr] : []), box('pasp', u32(1), u32(1)));
    const rate = Math.round((this.sound.sizes.reduce((a, b) => a + b, 0) * 8 * p.sampleRate) / Math.max(1, this.sound.sizes.length * AAC_FRAME));
    const esds = full('esds', 0, 0, descriptor(3, [...u16(2), 0,
      ...descriptor(4, [0x40, 0x15, 0, 0, 0, ...u32(rate), ...u32(rate), ...descriptor(5, aac)]),
      ...descriptor(6, [2])]));
    const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(2), u16(16), zeros(4), u32(p.sampleRate * 0x10000), esds);
    const pictureUnit = 1000;
    return box('moov',
      full('mvhd', 0, 0, zeros(8), u32(scale), u32(length), u32(0x10000), u16(0x100), zeros(10), UNITY, zeros(24), u32(3)),
      box('trak', track(1, pictureLength, 0, p.width, p.height),
        media(p.fps * pictureUnit, this.picture.sizes.length * pictureUnit, 'vide', 'Picture', full('vmhd', 0, 1, zeros(8)), avc1, this.picture.index(pictureUnit))),
      box('trak', track(2, p.samples, 0x100, 0, 0),
        // The song starts after what the encoder put before it, and ends where it ends.
        box('edts', full('elst', 0, 0, u32(1), u32(p.samples), u32(p.priming), u32(0x10000))),
        media(p.sampleRate, this.sound.sizes.length * AAC_FRAME, 'soun', 'Sound', full('smhd', 0, 0, zeros(4)), mp4a, this.sound.index(AAC_FRAME))),
      ...this.words());
  }

  /** Title, artist, album and year, where players look for them. */
  private words(): Uint8Array[] {
    const p = this.plan;
    const item = (type: number[], value?: string) => (value ? [box('    ', full('data', 0, 1, zeros(4), new TextEncoder().encode(value)))].map((b) => { b.set(type, 4); return b; }) : []);
    const items = [
      ...item([0xa9, ...text('nam')], p.title), ...item([0xa9, ...text('ART')], p.artist),
      ...item([0xa9, ...text('alb')], p.album), ...item([0xa9, ...text('day')], p.year),
    ];
    if (items.length === 0) return [];
    return [box('udta', full('meta', 0, 0, full('hdlr', 0, 0, zeros(4), text('mdirappl'), zeros(9)), box('ilst', ...items)))];
  }
}
