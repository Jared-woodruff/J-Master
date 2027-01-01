// What a song's file says about itself: its title, who made it, the album
// and its cover, read from MP3, WAV, AIFF, FLAC, Ogg, Opus and M4A alike.
// Nothing else is taken: comments and whatever a generator has left there
// stay behind. A file that breaks off or lies about its sizes gives what
// could be read of it, and never throws.

export interface SongTags {
  title?: string;
  artist?: string;
  album?: string;
  picture?: { mime: string; data: Uint8Array };
}

/** No cover is larger than this; a size beyond it is a broken file. */
const MOST = 32 * 1024 * 1024;

const latin = (b: Uint8Array): string => new TextDecoder('windows-1252').decode(b);
const utf8 = (b: Uint8Array): string => new TextDecoder().decode(b);
const clean = (s: string): string | undefined => s.replace(/\0[\s\S]*$/, '').replace(/\s+/g, ' ').trim().slice(0, 300) || undefined;
const be32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const le32 = (b: Uint8Array, at: number): number => ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;

/** What kind of picture it is by its first bytes; what the tag says is often wrong. */
function pictureOf(data: Uint8Array): SongTags['picture'] {
  if (data.length < 16 || data.length > MOST) return undefined;
  const mime = data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : be32(data, 0) === 0x89504e47 ? 'image/png'
    : latin(data.subarray(0, 4)) === 'RIFF' && latin(data.subarray(8, 12)) === 'WEBP' ? 'image/webp' : latin(data.subarray(0, 3)) === 'GIF' ? 'image/gif' : null;
  return mime ? { mime, data: data.slice() } : undefined;
}

/** The first one there is of each stays; a picture marked as the front cover goes before others. */
function put(tags: SongTags, key: 'title' | 'artist' | 'album', value: string | undefined): void {
  if (value && !tags[key]) tags[key] = value;
}

// ── ID3 (MP3, and inside WAV and AIFF) ────────────────────────────────
const synchsafe = (b: Uint8Array, at: number): number => ((b[at] & 127) << 21) | ((b[at + 1] & 127) << 14) | ((b[at + 2] & 127) << 7) | (b[at + 3] & 127);

function id3Text(b: Uint8Array): string | undefined {
  const text = b.subarray(1);
  if (b[0] === 1) {
    const big = text[0] === 0xfe && text[1] === 0xff, mark = big || (text[0] === 0xff && text[1] === 0xfe);
    return clean(new TextDecoder(big ? 'utf-16be' : 'utf-16le').decode(mark ? text.subarray(2) : text));
  }
  return clean(b[0] === 2 ? new TextDecoder('utf-16be').decode(text) : b[0] === 3 ? utf8(text) : latin(text));
}

/** Past the text at `at`, in the frame's own alphabet, and the zero that ends it. */
function pastText(b: Uint8Array, at: number, wide: boolean): number {
  if (!wide) { while (at < b.length && b[at] !== 0) at++; return at + 1; }
  while (at + 1 < b.length && (b[at] !== 0 || b[at + 1] !== 0)) at += 2;
  return at + 2;
}

/** Undoes the zero that was put after every 0xFF. */
function synced(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; }
  return out.subarray(0, n);
}

/** Some programs write 2.4 with the sizes of 2.3: told by where the frames after the first ones begin. */
function plainSizes(body: Uint8Array, from: number): boolean {
  const walks = (sizeAt: (b: Uint8Array, at: number) => number): boolean => {
    let at = from;
    while (at + 10 < body.length && body[at] !== 0) {
      if (!/^[A-Z0-9]{4}$/.test(latin(body.subarray(at, at + 4)))) return false;
      at += 10 + sizeAt(body, at + 4);
    }
    return at <= body.length;
  };
  return !walks(synchsafe) && walks(be32);
}

const ID3: Record<string, 'title' | 'artist' | 'album'> = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album' };

function readId3(b: Uint8Array, tags: SongTags): void {
  if (b.length < 10 || latin(b.subarray(0, 3)) !== 'ID3') return;
  const version = b[3], flags = b[5], end = Math.min(b.length, 10 + synchsafe(b, 6));
  let body = b.subarray(10, end);
  if (version < 2 || version > 4) return;
  if (flags & 0x80 && version < 4) body = synced(body);
  let at = 0, front = false;
  if (flags & 0x40 && version > 2) at = version === 4 ? synchsafe(body, 0) : be32(body, 0) + 4;
  const head = version === 2 ? 6 : 10, plain = version === 4 && plainSizes(body, at);
  while (at + head < body.length && body[at] !== 0) {
    const id = latin(body.subarray(at, at + (version === 2 ? 3 : 4)));
    const size = version === 2 ? (body[at + 3] << 16) | (body[at + 4] << 8) | body[at + 5] : version === 4 && !plain ? synchsafe(body, at + 4) : be32(body, at + 4);
    const how = version === 2 ? 0 : body[at + 9];
    let f = body.subarray(at + head, at + head + size);
    at += head + size;
    if (size === 0) continue;
    if (version === 4) {
      if (how & 0x0c) continue; // packed or locked
      if (how & 0x01) f = f.subarray(4);
      if (how & 0x02 || flags & 0x80) f = synced(f);
    } else if (version === 3 && how & 0xc0) continue;
    if (ID3[id]) put(tags, ID3[id], id3Text(f));
    else if (id === 'APIC' || id === 'PIC') {
      const wide = f[0] === 1 || f[0] === 2, kindAt = id === 'PIC' ? 4 : pastText(f, 1, false), kind = f[kindAt];
      const picture = pictureOf(f.subarray(pastText(f, kindAt + 1, wide)));
      if (picture && (!tags.picture || (kind === 3 && !front))) { tags.picture = picture; front = kind === 3; }
    }
  }
}

// ── FLAC, Ogg and Opus ────────────────────────────────────────────────
const COMMENT: Record<string, 'title' | 'artist' | 'album'> = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album' };

function readFlacPicture(b: Uint8Array, tags: SongTags): void {
  const kind = be32(b, 0);
  let at = 4;
  for (let i = 0; i < 2; i++) at += 4 + be32(b, at);
  at += 16;
  if (at + 4 > b.length) return;
  const picture = pictureOf(b.subarray(at + 4, at + 4 + be32(b, at)));
  if (picture && (!tags.picture || kind === 3)) tags.picture = picture;
}

function readComments(b: Uint8Array, tags: SongTags): void {
  let at = 4 + le32(b, 0);
  const count = le32(b, at);
  at += 4;
  for (let i = 0; i < count && at + 4 <= b.length; i++) {
    const size = le32(b, at), line = b.subarray(at + 4, at + 4 + size), eq = line.indexOf(61);
    at += 4 + size;
    if (eq < 1) continue;
    const key = latin(line.subarray(0, eq)).toUpperCase();
    if (COMMENT[key]) put(tags, COMMENT[key], clean(utf8(line.subarray(eq + 1))));
    else if (key === 'METADATA_BLOCK_PICTURE' && line.length < MOST) {
      try { readFlacPicture(Uint8Array.from(atob(latin(line.subarray(eq + 1)).trim()), (c) => c.charCodeAt(0)), tags); } catch { /* not a picture after all */ }
    }
  }
}

function readFlac(b: Uint8Array, tags: SongTags): void {
  for (let at = 4; at + 4 <= b.length;) {
    const kind = b[at] & 127, size = be32(b, at) & 0xffffff, block = b.subarray(at + 4, at + 4 + size);
    if (kind === 4) readComments(block, tags); else if (kind === 6) readFlacPicture(block, tags);
    if (b[at] & 128) return;
    at += 4 + size;
  }
}

function readOgg(b: Uint8Array, tags: SongTags): void {
  // The second packet of the stream holds the comments; it may run over many pages.
  let packets = 0, serial = -1, held: Uint8Array[] = [], size = 0;
  for (let at = 0; at + 27 <= b.length && latin(b.subarray(at, at + 4)) === 'OggS' && size < MOST;) {
    const segments = b[at + 26], table = b.subarray(at + 27, at + 27 + segments);
    let from = at + 27 + segments, run = 0;
    const id = be32(b, at + 14);
    if (serial < 0) serial = id;
    for (const s of table) {
      run += s;
      if (s === 255) continue;
      if (id === serial) {
        if (packets === 1) { held.push(b.subarray(from, from + run)); return readOggComments(held, tags); }
        packets++;
      }
      from += run;
      run = 0;
    }
    if (run > 0 && id === serial && packets === 1) { held = [...held, b.subarray(from, from + run)]; size += run; }
    at = from + run;
  }
}
function readOggComments(parts: Uint8Array[], tags: SongTags): void {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  if (latin(all.subarray(0, 8)) === 'OpusTags') readComments(all.subarray(8), tags);
  else if (latin(all.subarray(1, 7)) === 'vorbis') readComments(all.subarray(7), tags);
}

// ── WAV and AIFF ──────────────────────────────────────────────────────
function readChunks(b: Uint8Array, tags: SongTags, little: boolean): void {
  const info: SongTags = {};
  for (let at = 12; at + 8 <= b.length;) {
    const id = latin(b.subarray(at, at + 4)), size = little ? le32(b, at + 4) : be32(b, at + 4), body = b.subarray(at + 8, at + 8 + size);
    if (/^id3 $/i.test(id)) readId3(body, tags);
    else if (id === 'LIST' && latin(body.subarray(0, 4)) === 'INFO') {
      for (let k = 4; k + 8 <= body.length;) {
        const name = latin(body.subarray(k, k + 4)), n = le32(body, k + 4), text = body.subarray(k + 8, k + 8 + n);
        const key = name === 'INAM' ? 'title' : name === 'IART' ? 'artist' : name === 'IPRD' ? 'album' : null;
        if (key) put(info, key, clean(readable(text)));
        k += 8 + n + (n & 1);
      }
    } else if (!little && (id === 'NAME' || id === 'AUTH')) put(info, id === 'NAME' ? 'title' : 'artist', clean(readable(body)));
    at += 8 + size + (size & 1);
  }
  for (const key of ['title', 'artist', 'album'] as const) put(tags, key, info[key]);
}
/** Text whose alphabet nobody wrote down: UTF-8 where it can be. */
function readable(b: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return latin(b); }
}

// ── M4A ───────────────────────────────────────────────────────────────
const ATOM: Record<string, 'title' | 'artist' | 'album'> = { '\u00a9nam': 'title', '\u00a9ART': 'artist', '\u00a9alb': 'album' };
function readAtoms(b: Uint8Array, tags: SongTags, depth = 0): void {
  for (let at = 0; at + 8 <= b.length;) {
    let size = be32(b, at), head = 8;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (size === 1) { size = be32(b, at + 8) * 2 ** 32 + be32(b, at + 12); head = 16; }
    if (size === 0) size = b.length - at;
    if (size < head) return;
    const body = b.subarray(at + head, at + size);
    if (depth < 4 && (type === 'moov' || type === 'udta' || type === 'ilst')) readAtoms(body, tags, depth + 1);
    else if (depth < 4 && type === 'meta') readAtoms(body.subarray(be32(body, 4) === 0x68646c72 ? 0 : 4), tags, depth + 1);
    else if ((ATOM[type] || type === 'covr') && latin(body.subarray(4, 8)) === 'data') {
      const value = body.subarray(16, be32(body, 0));
      if (ATOM[type]) put(tags, ATOM[type], clean(utf8(value))); else tags.picture ??= pictureOf(value);
    }
    at += size;
  }
}

export function readTags(data: ArrayBuffer): SongTags {
  const b = new Uint8Array(data), tags: SongTags = {};
  try {
    const at4 = latin(b.subarray(0, 4)), kind = latin(b.subarray(8, 12));
    if (at4.startsWith('ID3')) {
      readId3(b, tags);
      const next = b.subarray(10 + synchsafe(b, 6));
      if (latin(next.subarray(0, 4)) === 'fLaC') readFlac(next, tags);
    } else if (at4 === 'fLaC') readFlac(b, tags);
    else if (at4 === 'OggS') readOgg(b, tags);
    else if (at4 === 'RIFF' || at4 === 'RF64') readChunks(b, tags, true);
    else if (at4 === 'FORM') readChunks(b, tags, false);
    else if (latin(b.subarray(4, 8)) === 'ftyp') readAtoms(b, tags);
  } catch { /* what was read so far is what there is */ }
  return tags;
}
