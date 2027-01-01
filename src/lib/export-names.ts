// The names on the Export step. Until something is typed, the file is called
// after the song and its quality, and the title is the one in the song's file. What was typed
// stays while another step, or what was saved, is on screen. Another song has
// its own.
import { create } from 'zustand';
import type { ExportFormat } from '../audio/encode';
import { encodeOptionsFrom, masterFileName, masterSourceName, masterTitle, useStore, withFormatExt, type JMasterState } from '../state/store';

interface Typed {
  song: string;
  /** The format it was typed under: the name ends with it. */
  format: ExportFormat;
  file: string | null;
  title: string | null;
}

export const useTyped = create<Typed>(() => ({ song: '', format: 'wav', file: null, title: null }));

/** (Its tempo steadied, it is still the same song.) */
const songOf = (s: JMasterState): string => `${s.trackPath ?? ''}|${masterSourceName(s)}`;

export function exportNames(s: JMasterState, typed: Typed): { file: string; title: string } {
  const name = masterSourceName(s);
  const t = typed.song === songOf(s) ? typed : null;
  let file = t?.file ?? masterFileName(name, encodeOptionsFrom(s));
  // Another format: a name typed by hand only changes its ending.
  if (t?.file && t.format !== s.exportFormat) file = withFormatExt(t.file, s.exportFormat);
  return { file, title: t?.title ?? masterTitle(s) };
}

/** Typed by hand; null for the usual one again. */
export function typeName(p: { file?: string | null; title?: string | null }): void {
  const s = useStore.getState(), t = useTyped.getState(), mine = t.song === songOf(s);
  useTyped.setState({
    song: songOf(s), format: s.exportFormat,
    file: mine && t.file !== null ? exportNames(s, t).file : null, title: mine ? t.title : null, ...p,
  });
}
