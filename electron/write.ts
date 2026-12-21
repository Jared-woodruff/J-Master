// Files land whole or not at all. A disk that fills up, or a stick pulled
// half-way, must never cost the project or master being replaced, nor leave
// a cut-short file that looks like a finished one.
import { writeFile, rename, unlink, realpath } from 'node:fs/promises';
import { extname, join } from 'node:path';

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? '';
/** Refused by permissions, or by another program holding the file open. */
const REFUSED = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Writes a file that didn't exist, and takes it away again if it can't be finished. */
export async function writeNew(path: string, data: Buffer | string): Promise<void> {
  try {
    await writeFile(path, data, { flag: 'wx' });
  } catch (err) {
    // EEXIST is somebody else's file: that one stays.
    if (codeOf(err) !== 'EEXIST') await unlink(path).catch(() => undefined);
    throw err;
  }
}

/** `name` in `dir`, numbered " (2)", " (3)"… past files that already exist. */
export async function writeUnique(dir: string, name: string, data: Buffer): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) {
    const full = join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    try {
      await writeNew(full, data);
      return full;
    } catch (err) {
      if (codeOf(err) !== 'EEXIST' || n >= 999) throw err;
    }
  }
}

/**
 * Replaces a file in one step: written beside it under a temporary name,
 * then moved over it. Until that move the old file is untouched. Where the
 * folder won't take a second file, or another program holds the old one, it
 * is written in place, as any other program would.
 */
export async function writeWhole(path: string, data: Buffer | string): Promise<void> {
  // A link stays a link: the file it points at is the one replaced.
  const target = await realpath(path).catch(() => path);
  const tmp = `${target}.${process.pid}-${Date.now().toString(36)}.tmp`;
  try {
    await writeNew(tmp, data);
    await rename(tmp, target);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    if (!REFUSED.has(codeOf(err))) throw err;
    await writeFile(target, data);
  }
}
