// Files land whole or not at all. A disk that fills up, a stick pulled
// half-way or a power cut must never cost the project or master being
// replaced, nor leave a cut-short file that looks like a finished one.
import { open, rename, unlink, realpath, type FileHandle } from 'node:fs/promises';
import { extname, join } from 'node:path';

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? '';
/** Refused by permissions, or by another program holding the file open. */
const REFUSED = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** What was written never reached the disk. */
const LOST = new Set(['EIO', 'ENOSPC']);

/**
 * Waits until what was written is on the disk itself. Windows keeps it in
 * memory for some seconds, also once the file is closed, but notes the name
 * and the length down at once: a power cut in between leaves a file that
 * looks right and has nothing in it.
 */
async function onDisk(file: FileHandle): Promise<void> {
  try {
    await file.sync();
  } catch (err) {
    // Some network and cloud drives can't be asked to: they have the file all the same.
    if (LOST.has(codeOf(err))) throw err;
  }
}

/** Writes a file, and is done when it is on the disk. */
export async function writeDown(path: string, data: Buffer | string, flag: 'w' | 'wx' = 'w'): Promise<void> {
  const file = await open(path, flag);
  try {
    await file.writeFile(data);
    await onDisk(file);
  } finally {
    await file.close();
  }
}

/** The same for a file that was written bit by bit. One that another program holds just now is left as it is. */
export async function settleOnDisk(path: string): Promise<void> {
  const file = await open(path, 'r+').catch(() => null);
  if (!file) return;
  try {
    await onDisk(file);
  } finally {
    await file.close();
  }
}

/** Writes a file that didn't exist, and takes it away again if it can't be finished. */
export async function writeNew(path: string, data: Buffer | string): Promise<void> {
  try {
    await writeDown(path, data, 'wx');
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
 * Replaces `name` in `dir`, or takes a numbered name beside it when another
 * program holds the old one so that it can't be written at all. Returns
 * where it went.
 */
export async function writeOver(dir: string, name: string, data: Buffer): Promise<string> {
  const full = join(dir, name);
  try {
    await writeWhole(full, data);
    return full;
  } catch (err) {
    if (!REFUSED.has(codeOf(err))) throw err;
    return writeUnique(dir, name, data);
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
    await writeDown(target, data);
  }
}
