// The sheets over the app: which are open, which one Esc closes, and
// clearing the way for a song that arrives while one is up.
import { useStore } from '../state/store';

type State = ReturnType<typeof useStore.getState>;

export const anySheetOpen = (s: State) =>
  s.paletteOpen || s.keysOpen || s.aboutOpen || s.albumOpen || s.repairOpen || s.batchOpen || s.takesOpen;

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
  // A repair keeps stretching behind a closed sheet (its own Cancel stops it).
  else if (s.repairOpen) s.openRepair(false);
  else if (s.batchOpen) { if (!s.batchRunning) s.openBatch(false); }
  else if (s.takesOpen) s.openTakes(false);
  else return false;
  return true;
}

/** The sheets that only show something: a song dropped on one closes it and loads. */
export function closeReadOnlySheets(): void {
  const s = useStore.getState();
  if (s.paletteOpen) s.openPalette(false);
  if (s.keysOpen) s.openKeys(false);
  if (s.aboutOpen) s.openAbout(false);
  if (s.repairOpen) s.openRepair(false);
}

/**
 * Every sheet that will close: for a file opened from outside the window,
 * which would otherwise load out of sight. One in the middle of a render
 * stays (and the load is refused, with the reason).
 */
export function closeAllSheets(): void {
  for (let i = 0; i < 12 && anySheetOpen(useStore.getState()); i++) closeTopSheet(useStore.getState());
}
