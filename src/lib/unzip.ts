// Reading a ZIP: generators hand a song's stems out as one. Only what is
// asked for is read and unpacked, one file at a time, so a pack of a dozen
// WAVs never has to fit in memory twice. Nothing is written to disk.

export interface ZipEntry {
  /** Its path inside the zip. */
  name: string;
  /** Unpacked, bytes. */
  size: number;
  packed: number;
  /** 0 stored, 8 deflated. */
  method: number;
  /** Where its own header is. */
  at: number;
}

/** What a Blob gives that this needs (a File is one). */
type Slices = Pick<Blob, 'size' | 'slice'>;

const END = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
/** The 64-bit form's end record, and what says where it is. Some packers write it for the smallest pack too. */
const END64 = 0x06064b50, WHERE64 = 0x07064b50;
/** What stands in a field whose number is told in the 64-bit form. */
const LONG16 = 0xffff, LONG32 = 0xffffffff;
/** No stem is this long; a file that says it is would only fill the memory. */
const MOST = 2 ** 31;
/** …and no pack of them has this much of a list. */
const MOST_LIST = 2 ** 26;

const view = async (zip: Slices, from: number, to: number): Promise<DataView> =>
  new DataView(await zip.slice(Math.max(0, from), Math.min(zip.size, to)).arrayBuffer());

const long = (v: DataView, at: number): number => Number(v.getBigUint64(at, true));

/** The files in a zip, in its own order (folders left out). */
export async function zipEntries(zip: Slices): Promise<ZipEntry[]> {
  try {
    return await list(zip);
  } catch (err) {
    // A number in it points outside the file.
    throw err instanceof RangeError ? new Error('the ZIP is damaged') : err;
  }
}

async function list(zip: Slices): Promise<ZipEntry[]> {
  // The end record is the last thing in the file, but for a comment.
  const tailFrom = Math.max(0, zip.size - 65557);
  const tail = await view(zip, tailFrom, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('it isn’t a ZIP file');
  let count = tail.getUint16(end + 10, true);
  let size = tail.getUint32(end + 12, true), from = tail.getUint32(end + 16, true);
  if ((count === LONG16 || size === LONG32 || from === LONG32) && end >= 20 && tail.getUint32(end - 20, true) === WHERE64) {
    const at = long(tail, end - 12), last = await view(zip, at, at + 56);
    if (last.getUint32(0, true) !== END64) throw new Error('the ZIP is damaged');
    count = long(last, 32);
    size = long(last, 40);
    from = long(last, 48);
  }
  if (size > MOST_LIST) throw new Error('the ZIP is damaged');
  const dir = await view(zip, from, from + size);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= dir.byteLength; i++) {
    if (dir.getUint32(p, true) !== CENTRAL) throw new Error('the ZIP is damaged');
    const flags = dir.getUint16(p + 8, true);
    const nameLen = dir.getUint16(p + 28, true);
    const bytes = new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen);
    // Names are UTF-8 where they say so; older packers' ASCII reads the same.
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'windows-1252').decode(bytes);
    const entry: ZipEntry = {
      name, method: dir.getUint16(p + 10, true),
      packed: dir.getUint32(p + 20, true), size: dir.getUint32(p + 24, true), at: dir.getUint32(p + 42, true),
    };
    if (flags & 1) throw new Error('the ZIP has a password, so unpack it first');
    const extra = p + 46 + nameLen, next = extra + dir.getUint16(p + 30, true);
    if (entry.size === LONG32 || entry.packed === LONG32 || entry.at === LONG32) {
      // The numbers left out, in this order, in the extra field with the id 1.
      let x = extra;
      while (x + 4 <= next && dir.getUint16(x, true) !== 1) x += 4 + dir.getUint16(x + 2, true);
      if (x + 4 > next) throw new Error('the ZIP is damaged');
      x += 4;
      for (const k of ['size', 'packed', 'at'] as const) if (entry[k] === LONG32) { entry[k] = long(dir, x); x += 8; }
    }
    if (!name.endsWith('/')) out.push(entry);
    p = next + dir.getUint16(p + 32, true);
  }
  return out;
}

/** One file's bytes. */
export async function unzip(zip: Slices, e: ZipEntry): Promise<ArrayBuffer> {
  if (e.size > MOST || e.packed > MOST) throw new Error(`${e.name} is too large`);
  if (e.method !== 0 && e.method !== 8) throw new Error(`${e.name} is packed in a way J-Master can’t read`);
  const head = await view(zip, e.at, e.at + 30);
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new Error('the ZIP is damaged');
  const from = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const packed = zip.slice(from, from + e.packed);
  if (e.method === 0) return packed.arrayBuffer();
  const out = new Uint8Array(e.size);
  let n = 0;
  const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // It unpacks to more than it said: not to be trusted with the memory.
    if (n + value.length > out.length) { void reader.cancel(); throw new Error('the ZIP is damaged'); }
    out.set(value, n);
    n += value.length;
  }
  if (n !== out.length) throw new Error('the ZIP is damaged');
  return out.buffer;
}
