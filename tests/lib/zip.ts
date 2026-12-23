// A small ZIP, as a generator would hand its stems out in one.
import { deflateRawSync } from 'node:zlib';

const number64 = (...values: number[]): DataView => {
  const v = new DataView(new ArrayBuffer(8 * values.length));
  values.forEach((x, i) => v.setBigUint64(8 * i, BigInt(x), true));
  return v;
};

/**
 * The files as a ZIP; deflated or stored as each one says, else every other
 * one deflated. `long`: with every number in the 64-bit form, as some
 * packers write it whatever the size.
 */
export async function zipOf(files: readonly [name: string, data: Uint8Array, packed?: boolean][], long = false): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let at = 0;
  files.forEach(([name, data, asked], i) => {
    const deflated = asked ?? i % 2 === 1;
    const n = new TextEncoder().encode(name), packed = deflated ? new Uint8Array(deflateRawSync(data)) : data;
    const local = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    entry.setUint32(0, 0x02014b50, true);
    for (const [v, o] of [[local, 0], [entry, 2]] as const) {
      v.setUint16(6 + o, 0x800, true);
      v.setUint16(8 + o, deflated ? 8 : 0, true);
      v.setUint32(18 + o, long ? 0xffffffff : packed.length, true);
      v.setUint32(22 + o, long ? 0xffffffff : data.length, true);
      v.setUint16(26 + o, n.length, true);
    }
    entry.setUint32(42, long ? 0xffffffff : at, true);
    // (Another field before the one that counts: a reader has to look for it.)
    const more = long ? new Uint8Array(4 + 5 + 4 + 24) : new Uint8Array(0);
    if (long) {
      const m = new DataView(more.buffer);
      m.setUint16(0, 0x5455, true); m.setUint16(2, 5, true);
      m.setUint16(9, 1, true); m.setUint16(11, 24, true);
      more.set(new Uint8Array(number64(data.length, packed.length, at).buffer), 13);
    }
    entry.setUint16(30, more.length, true);
    parts.push(new Uint8Array(local.buffer), n, packed);
    dir.push(new Uint8Array(entry.buffer), n, more);
    at += 30 + n.length + packed.length;
  });
  const size = dir.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22)), tail: Uint8Array[] = [];
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, long ? 0xffff : files.length, true);
  end.setUint16(10, long ? 0xffff : files.length, true);
  end.setUint32(12, long ? 0xffffffff : size, true);
  end.setUint32(16, long ? 0xffffffff : at, true);
  if (long) {
    const last = new DataView(new ArrayBuffer(24)), where = new DataView(new ArrayBuffer(20));
    last.setUint32(0, 0x06064b50, true);
    last.setBigUint64(4, 44n, true);
    where.setUint32(0, 0x07064b50, true);
    where.setBigUint64(8, BigInt(at + size), true);
    where.setUint32(16, 1, true);
    tail.push(new Uint8Array(last.buffer), new Uint8Array(number64(files.length, files.length, size, at).buffer), new Uint8Array(where.buffer));
  }
  return new Blob([...parts, ...dir, ...tail, new Uint8Array(end.buffer)] as BlobPart[]).arrayBuffer();
}
