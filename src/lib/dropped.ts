// What is in a drop. A folder stands for the files in it, and it takes a
// moment to look through one: long enough for something else to be asked for.
import { isImageFile, isLoadableFile } from './filepath';

/** The songs, stems and pictures in what was dropped, folders opened, in the order their names have. */
export async function filesIn(entries: readonly FileSystemEntry[], depth = 0): Promise<File[]> {
  const out: File[] = [];
  for (const x of [...entries].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
    if (x.isFile) {
      const file = await new Promise<File | null>((go) => (x as FileSystemFileEntry).file(go, () => go(null)));
      if (file && (isLoadableFile(file) || isImageFile(file) || /\.zip$/i.test(file.name))) out.push(file);
    } else if (depth < 3) {
      const reader = (x as FileSystemDirectoryEntry).createReader(), inside: FileSystemEntry[] = [];
      // (It hands them over a hundred at a time.)
      for (let more = true; more;) {
        const some = await new Promise<FileSystemEntry[]>((go) => reader.readEntries(go, () => go([])));
        more = some.length > 0;
        inside.push(...some);
      }
      out.push(...await filesIn(inside, depth + 1));
    }
  }
  return out;
}

let folders = 0;
/**
 * The same for a drop with a folder in it. Whatever is asked for last
 * counts: null when another folder was dropped by now, or `asked`, the
 * number of songs and projects asked for so far, has moved on.
 */
export async function lookThrough(entries: readonly FileSystemEntry[], asked: () => number): Promise<File[] | null> {
  const mine = ++folders, before = asked();
  const found = await filesIn(entries);
  return mine === folders && before === asked() ? found : null;
}
