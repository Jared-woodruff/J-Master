// Where the file dialogs start. Since Electron 43 a dialog given no folder
// opens in Downloads every time, so the app remembers two folders across
// launches: where the last track was loaded from, and where the last master
// (or report, project, output folder) was saved. Saving starts beside the
// tracks until something has been saved.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { isAbsolute, sep } from 'node:path';

/** Network (UNC) and device paths: they reach other machines. */
export const isNetworkPath = (p: string) => /^[\\/]{2}/.test(p);

export type FolderKind = 'open' | 'save';
type Remembered = Partial<Record<FolderKind, string>>;

const isFolder = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

export class FolderMemory {
  private dirs: Remembered | null = null;

  /** `file`: where the folders are kept (asked for on first use). */
  constructor(private readonly file: () => string) {}

  private read(): Remembered {
    if (this.dirs) return this.dirs;
    const dirs: Remembered = {};
    try {
      const s = JSON.parse(readFileSync(this.file(), 'utf8')) as Record<string, unknown> | null;
      for (const k of ['open', 'save'] as const) {
        const v = s?.[k];
        if (typeof v === 'string' && isAbsolute(v) && !v.includes('\0')) dirs[k] = v;
      }
    } catch { /* nothing remembered yet */ }
    this.dirs = dirs;
    return dirs;
  }

  /**
   * The folder for a dialog of this kind to open in, or undefined for the
   * dialog's own default. It ends in a separator, so a folder that goes
   * before the dialog shows is never taken for a file name.
   */
  start(kind: FolderKind): string | undefined {
    const d = this.read();
    for (const dir of kind === 'save' ? [d.save, d.open] : [d.open]) {
      // A network folder is left for the dialog to reach: checking it here
      // would reach the other machine, and wait on it when it is gone.
      if (dir && (isNetworkPath(dir) || isFolder(dir))) return dir.endsWith(sep) ? dir : dir + sep;
    }
    return undefined;
  }

  /** Remembers where a dialog of this kind was left. */
  remember(kind: FolderKind, dir: string): void {
    if (typeof dir !== 'string' || !isAbsolute(dir)) return;
    const d = this.read();
    if (d[kind] === dir) return;
    d[kind] = dir;
    try {
      writeFileSync(this.file(), JSON.stringify(d));
    } catch { /* remembered until the app closes */ }
  }
}
