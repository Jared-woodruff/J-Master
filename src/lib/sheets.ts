// The sheets over the console: which are open, which one Esc closes, and
// clearing the way for a track that arrives while one is up.
import { useStore } from '../state/store';

type State = ReturnType<typeof useStore.getState>;

export const anySheetOpen = (s: State) =>
  s.paletteOpen || s.keysOpen || s.aboutOpen || s.albumOpen || !!s.masterItReport || s.matchOpen || s.repairOpen
  || s.diagOpen || s.batchOpen || s.exportOpen || s.takesOpen;

/**
 * Esc closes the sheet on top (the last one rendered), with the same guard
 * as a click on its scrim: nothing closes mid-render. True if a sheet was
 * open, so the key is spent either way.
 */
export function closeTopSheet(s: State): boolean {
  if (s.paletteOpen) s.openPalette(false);
  else if (s.keysOpen) s.openKeys(false);
  else if (s.aboutOpen) s.openAbout(false);
  else if (s.albumOpen) { if (s.albumAssembling === null) s.openAlbum(false); }
  else if (s.masterItReport) s.closeMasterItReport();
  else if (s.matchOpen) { if (!s.matchLoading) s.openMatch(false); }
  // A repair keeps stretching behind a closed sheet (CANCEL REPAIR stops it).
  else if (s.repairOpen) s.openRepair(false);
  else if (s.diagOpen) s.openDiag(false);
  else if (s.batchOpen) { if (!s.batchRunning) s.openBatch(false); }
  else if (s.exportOpen) { if (s.exporting === null) s.openExport(false); }
  else if (s.takesOpen) s.openTakes(false);
  else return false;
  return true;
}

/** The sheets that only show something: a track dropped on one closes it and loads. */
export function closeReadOnlySheets(): void {
  const s = useStore.getState();
  if (s.paletteOpen) s.openPalette(false);
  if (s.keysOpen) s.openKeys(false);
  if (s.aboutOpen) s.openAbout(false);
  if (s.masterItReport) s.closeMasterItReport();
  if (s.repairOpen) s.openRepair(false);
  if (s.diagOpen) s.openDiag(false);
}

/**
 * Every sheet that will close: for a file opened from outside the window,
 * which would otherwise load out of sight. One in the middle of a render
 * stays (and the load is refused, with the reason).
 */
export function closeAllSheets(): void {
  for (let i = 0; i < 12 && anySheetOpen(useStore.getState()); i++) closeTopSheet(useStore.getState());
}
