// Where the file dialogs start. Since Electron 43 a dialog given no folder
// opens in Downloads every time, so the app remembers two folders across
// launches: where the last track was loaded from, and where the last master
// (or report, project, output folder) was saved. Saving starts beside the
// tracks until something has been saved.
import { readFileSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute, sep } from 'node:path';

/** Network (UNC) and device paths: they reach other machines. */
export const isNetworkPath = (p: string) => /^[\\/]{2}/.test(p);

export type FolderKind = 'open' | 'save';
type Remembered = Partial<Record<FolderKind, string>>;

const isFolder = (p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory(), () => false);

/**
 * How long a dialog waits to hear that its folder is there. A disk answers at
 * once. A network drive whose server is gone takes most of a minute to say so.
 */
const PATIENCE_MS = 1000;

export class FolderMemory {
  private dirs: Remembered | null = null;
  /** Folders that are still being asked after, and what is known in time. */
  private readonly asked = new Map<string, Promise<boolean>>();

  /** `file`: where the folders are kept (asked for on first use). */
  constructor(
    private readonly file: () => string,
    private readonly answers: (dir: string) => Promise<boolean> = isFolder,
    private readonly patienceMs = PATIENCE_MS,
  ) {}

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

  /** It is there, and says so in time. One that doesn't is asked once: the next dialog doesn't wait for it again. */
  private there(dir: string): Promise<boolean> {
    const open = this.asked.get(dir);
    if (open) return open;
    let late: ReturnType<typeof setTimeout>;
    const inTime = Promise.race([
      this.answers(dir).finally(() => { clearTimeout(late); this.asked.delete(dir); }),
      new Promise<boolean>((no) => { late = setTimeout(no, this.patienceMs, false); }),
    ]);
    this.asked.set(dir, inTime);
    return inTime;
  }

  /**
   * The folder for a dialog of this kind to open in, or undefined for the
   * dialog's own default. It ends in a separator, so a folder that goes
   * before the dialog shows is never taken for a file name.
   */
  async start(kind: FolderKind): Promise<string | undefined> {
    const d = this.read();
    const dirs = (kind === 'save' ? [d.save, d.open] : [d.open]).filter((dir): dir is string => !!dir);
    const there = await Promise.all(dirs.map((dir) => this.there(dir)));
    const dir = dirs.find((_, i) => there[i]);
    return dir && !dir.endsWith(sep) ? dir + sep : dir;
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
