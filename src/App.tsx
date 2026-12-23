import { useEffect } from 'react';
import { useStore } from './state/store';
import { TitleBar } from './components/TitleBar';
import { TrackStrip } from './components/TrackStrip';
import { Waveform } from './components/Waveform';
import { ConsolePanel } from './components/ConsolePanel';
import { PresetRack } from './components/PresetRack';
import { MetersPanel } from './components/MetersPanel';
import { OutputBox } from './components/OutputBox';
import { ExportDialog } from './components/ExportDialog';
import { BatchDialog } from './components/BatchDialog';
import { DiagDialog } from './components/DiagDialog';
import { RepairDialog } from './components/RepairDialog';
import { MatchDialog } from './components/MatchDialog';
import { TakesSheet } from './components/TakesSheet';
import { MasterItReport } from './components/MasterItReport';
import { AlbumDialog } from './components/AlbumDialog';
import { Toasts } from './components/Toasts';
import { EmptyState } from './components/EmptyState';
import { KeysDialog } from './components/KeysDialog';
import { AboutDialog } from './components/AboutDialog';
import { useUpdates } from './state/updates';
import { CommandPalette } from './components/CommandPalette';
import { FileDrop } from './components/FileDrop';
import { Tooltip } from './components/Tooltip';
import { pickAndLoadFile } from './lib/filepick';
import { anySheetOpen, closeAllSheets, closeTopSheet } from './lib/sheets';

type State = ReturnType<typeof useStore.getState>;

/** What a closing window would abandon, in the words the close guard uses. */
const busyLabel = (s: State): string | null =>
  s.exporting ? 'The export'
    : s.batchRunning ? 'The batch'
    : s.albumAssembling ? 'The CD image'
    : s.repairing ? 'The drift repair'
    : s.deskRolling?.kind === 'take' ? 'The recording'
    : null;

export function App() {
  const loaded = useStore((s) => s.loaded);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);

  // The keys of the console (the KEYS sheet lists them all). A held key
  // repeats: toggles answer the first press only, or holding Space would
  // stutter the transport and holding A would flicker between consoles.
  useEffect(() => {
    // R: tap toggles the reference; holding it makes the compare momentary.
    let rDownAt = 0;
    let rRevertTo: boolean | null = null;
    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.key === 'r' || e.key === 'R') && rRevertTo !== null) {
        if (Date.now() - rDownAt > 350) useStore.getState().setBypass(rRevertTo);
        rRevertTo = null;
      }
    };
    // The window lost the keyboard with R still down: its key-up goes to
    // the other window, so the hold ends here.
    const onBlur = () => {
      if (rRevertTo === null) return;
      useStore.getState().setBypass(rRevertTo);
      rRevertTo = null;
    };
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const el = e.target as HTMLElement;
      const tag = el?.tagName;
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || !!el?.isContentEditable;
      if (e.key === 'Escape' && !e.isComposing) {
        if (closeTopSheet(s)) e.preventDefault();
        return;
      }
      const sheet = anySheetOpen(s);
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'k') {
          e.preventDefault();
          // Not over a render: the palette's commands would act under it.
          if (!e.repeat && (s.paletteOpen || !(s.exporting || s.batchRunning || s.albumAssembling))) s.openPalette(!s.paletteOpen);
          return;
        }
        if (k === 's') { e.preventDefault(); if (!e.repeat) void s.saveProject(); return; }
        if (k === 'o') {
          e.preventDefault();
          // Behind a sheet there is no console to open a track into.
          if (!sheet && !e.repeat) void pickAndLoadFile();
          return;
        }
        // In a text field these are the field's own undo and redo.
        if (typing) return;
        const undoKey = k === 'z' && !e.shiftKey;
        const redoKey = (k === 'z' && e.shiftKey) || k === 'y';
        if (undoKey || redoKey) {
          e.preventDefault();
          // The AUTO report is the one sheet that is about an undo.
          if (s.masterItReport && undoKey) { s.undoMasterIt(); return; }
          if (sheet) return;
          if (undoKey) s.undo(); else s.redo();
        }
        // Every other shortcut is a bare key: Ctrl+A is not A.
        return;
      }
      if (e.altKey || typing) return;
      if (e.code === 'Space') {
        // A button reached with Tab inside a sheet takes Space itself.
        if (sheet && tag === 'BUTTON' && el.closest('.dialog')) return;
        e.preventDefault();
        if (!e.repeat) s.togglePlay();
        return;
      }
      if (e.key === '?') { if (!e.repeat) s.openKeys(!s.keysOpen); return; }
      // Behind an open sheet the console keys rest.
      if (sheet) return;
      // Focused sliders (knobs, trim handles) own the arrow keys, Home and End.
      const sliderFocused = el?.getAttribute?.('role') === 'slider';
      if (e.code === 'Home') {
        if (!sliderFocused && s.loaded) { e.preventDefault(); s.seekSec(s.trimStartSec); }
        return;
      }
      if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !sliderFocused) {
        if (!s.loaded) return;
        e.preventDefault();
        const step = (e.shiftKey ? 30 : 5) * (e.code === 'ArrowLeft' ? -1 : 1);
        const d = s.source?.durationSec ?? 0;
        s.seekSec(Math.max(0, Math.min(d, s.playheadSec + step)));
        return;
      }
      // One press, one action, for everything below.
      if (e.repeat) return;
      const key = e.key.toLowerCase();
      if (key === 'b') { s.openBatch(true); return; }
      if (key === 't') { s.openTakes(true); return; }
      if (!s.loaded) return;
      switch (key) {
        case 'l': s.toggleLoop(); break;
        case 'r':
          rDownAt = Date.now();
          rRevertTo = s.bypass;
          s.setBypass(!s.bypass);
          break;
        case 'a': s.switchSlot(s.activeSlot === 'A' ? 'B' : 'A'); break;
        case 'e': s.openExport(true); break;
        case 'd': s.openDiag(true); break;
        case 'm': s.setMonitor(s.monitor === 'mono' ? 'stereo' : 'mono'); break;
        case 'g': s.setGridEnabled(!s.gridEnabled); break;
        case 'f': s.setFollowPlayhead(!s.followPlayhead); break;
        // The first press opens RIDE; from there it is the REC key.
        case 'w': if (s.rideOpen) s.setRideArmed(!s.rideArmed); else s.openRide(true); break;
        // SIT IN's own: the first press opens it, the next one records, the one after that stops.
        case 's': if (s.deskOpen) void s.recordTake(); else s.openDesk(true); break;
        case '[': s.setTrim('start', s.playheadSec); break;
        case ']': s.setTrim('end', s.playheadSec); break;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Files the app was opened with (a double-clicked project, a track dropped
  // on the shortcut) wait in the main process until the window takes them:
  // once now, and again whenever it says another has arrived.
  useEffect(() => {
    const bridge = (window as any).jmaster;
    if (!bridge?.takeOpenPath || !bridge?.readFileByPath) return;
    const take = async () => {
      const path: string | null = await bridge.takeOpenPath().catch(() => null);
      if (!path) return;
      const name = path.split(/[\\/]/).pop() ?? 'project.jmaster';
      closeAllSheets();
      void useStore.getState().loadFile(bridge.readFileByPath(path), name, path);
    };
    void take();
    return bridge.onOpenPath?.(() => void take());
  }, []);

  // The main process asks before closing a window that is mid-render: it
  // needs to know when that is.
  useEffect(() => {
    const bridge = (window as any).jmaster;
    if (!bridge?.setBusy) return;
    let last: string | null = null;
    const tell = (s: State) => {
      const now = busyLabel(s);
      if (now !== last) { last = now; bridge.setBusy(now); }
    };
    tell(useStore.getState());
    return useStore.subscribe(tell);
  }, []);

  // The update check, only if the person turned it on: a few seconds after
  // start (never in the way of opening a track), then hourly in case the app
  // stays open past the day.
  useEffect(() => {
    const first = setTimeout(() => useUpdates.getState().checkIfDue(), 8000);
    const hourly = setInterval(() => useUpdates.getState().checkIfDue(), 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(hourly); };
  }, []);

  // While a sheet is up, the console behind it is out of reach: no Tab
  // stops, no clicks, nothing for a screen reader to wander into. The
  // title bar stays live (the window still has to minimise and close).
  const sheetOpen = useStore(anySheetOpen);

  return (
    <div className="app">
      <TitleBar sheetOpen={sheetOpen} />
      <div className="shell" inert={sheetOpen}>
      {loaded ? (
        <main className="workspace">
          <TrackStrip />
          <Waveform />
          <PresetRack />
          <ConsolePanel />
          {/* The end of the line: what the master measures, where it should
              land, and the way out. */}
          <aside className="rail" aria-label="Master">
            <MetersPanel />
            <OutputBox />
          </aside>
        </main>
      ) : (
        <EmptyState />
      )}
      <footer className="statusbar">
        <span className="spec">JMW SOFTWARE · JAMWARE RECORDS</span>
        <span className="spec hide-narrow" style={{ opacity: 0.6 }}>MUSIC, MANUFACTURED.</span>
        <span className="grow" />
        <span className="spec hide-narrow">ENGINE 48K / 32-BIT FLOAT</span>
        <div className="theme-switch">
          <button onClick={() => useStore.getState().openPalette(true)} title="Every action, by name · Ctrl+K">COMMANDS</button>
          <button onClick={() => useStore.getState().openKeys(true)} title="Keyboard shortcuts · ?">KEYS</button>
        </div>
        <div className="theme-switch" role="group" aria-label="Theme">
          <button className={theme === 'plate' ? 'on' : ''} aria-pressed={theme === 'plate'} onClick={() => setTheme('plate')}>PLATE</button>
          <button className={theme === 'paper' ? 'on' : ''} aria-pressed={theme === 'paper'} onClick={() => setTheme('paper')}>PAPER</button>
        </div>
      </footer>
      </div>
      <TakesSheet />
      <ExportDialog />
      <BatchDialog />
      <DiagDialog />
      <RepairDialog />
      <MatchDialog />
      <MasterItReport />
      <AlbumDialog />
      <KeysDialog />
      <AboutDialog />
      <CommandPalette />
      <FileDrop />
      <Toasts />
      <Tooltip />
    </div>
  );
}
