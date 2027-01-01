import { useEffect } from 'react';
import { useStore } from './state/store';
import { TitleBar } from './components/TitleBar';
import { Waveform } from './components/Waveform';
import { Overview } from './components/Overview';
import { StepBar } from './components/StepBar';
import { Stage } from './components/Stage';
import { MetersPanel } from './components/MetersPanel';
import { BatchDialog } from './components/BatchDialog';
import { RepairDialog } from './components/RepairDialog';
import { TakesSheet } from './components/TakesSheet';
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
import { STEPS } from './lib/places';
import { anySheetOpen, closeAllSheets, closeTopSheet } from './lib/sheets';

type State = ReturnType<typeof useStore.getState>;

/** What a closing window would abandon, in the words the close guard uses. */
const busyLabel = (s: State): string | null =>
  s.exporting ? (s.exporting.video ? 'The video' : 'The export')
    : s.batchRunning ? 'The list of songs'
    : s.albumAssembling ? 'The CD image'
    : s.repairing ? 'The tempo repair'
    : s.deskRolling?.kind === 'take' ? 'The recording'
    : null;

export function App() {
  const loaded = useStore((s) => s.loaded);
  const start = useStore((s) => s.place === 'start');
  const metersOpen = useStore((s) => s.metersOpen);
  // A render reads the settings as they stand: until it lands, only the
  // Export step itself is in reach.
  const exporting = useStore((s) => s.exporting !== null);

  // The keyboard (Help lists every key). A held key repeats: switches answer
  // the first press only, or holding Space would stutter the song and
  // holding A would flicker between the two sets of settings.
  useEffect(() => {
    // R: a tap switches between before and after; held, it switches back when it is let go.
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
    // What has the focus was reached with Tab, and not clicked.
    let tabbed = false;
    const onPress = () => { tabbed = false; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed = true;
      const s = useStore.getState();
      const el = e.target as HTMLElement;
      const tag = el?.tagName;
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || !!el?.isContentEditable;
      if (e.key === 'Escape' && !e.isComposing) {
        // A pop-over goes first, and the browser closes that one itself.
        if (document.querySelector('.pop:popover-open')) return;
        if (closeTopSheet(s)) e.preventDefault();
        // In a narrow window the meters lie over the page, as in meters.css.
        else if (s.metersOpen && matchMedia('(max-width: 1019px)').matches) s.setMetersOpen(false);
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
          // Behind a sheet there is nowhere to open a song into.
          if (!sheet && !s.exporting && !e.repeat) void pickAndLoadFile();
          return;
        }
        // In a text field these are the field's own undo and redo.
        if (typing) return;
        const undoKey = k === 'z' && !e.shiftKey;
        const redoKey = (k === 'z' && e.shiftKey) || k === 'y';
        if (undoKey || redoKey) {
          e.preventDefault();
          if (sheet || s.exporting) return;
          if (undoKey) s.undo(); else s.redo();
        }
        // Every other shortcut is a bare key: Ctrl+A is not A.
        return;
      }
      if (e.altKey || typing) return;
      if (e.code === 'Space') {
        // A button inside a sheet or a pop-over takes Space itself, and so
        // does a switch that was reached with Tab.
        if (tag === 'BUTTON' && (el.closest('.dialog, .pop') || (tabbed && el.role === 'switch'))) return;
        e.preventDefault();
        if (!e.repeat) s.togglePlay();
        return;
      }
      if (e.key === '?') { if (!e.repeat) s.openKeys(!s.keysOpen); return; }
      // Behind an open sheet, and while a master is being saved, the rest of the keys rest.
      if (sheet || s.exporting) return;
      // Focused sliders (settings, the brackets at start and end) own the arrow keys, Home and End.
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
      if (key === '0') { s.go('start'); return; }
      const step = STEPS[Number(key) - 1];
      if (step) { s.goStep(step.id); return; }
      switch (key) {
        case 'l': s.toggleLoop(); break;
        case 'r':
          rDownAt = Date.now();
          rRevertTo = s.bypass;
          s.setBypass(!s.bypass);
          break;
        case 'a': s.switchSlot(s.activeSlot === 'A' ? 'B' : 'A'); break;
        case 'e': s.go('export'); break;
        case 'd': s.go('problems'); break;
        case 'm': s.setMonitor(s.monitor === 'mono' ? 'stereo' : 'mono'); break;
        case 'g': s.setGridEnabled(!s.gridEnabled); break;
        case 'f': s.setFollowPlayhead(!s.followPlayhead); break;
        // The first press opens Part by part; from there it is its record key.
        case 'w': if (s.place === 'time') s.setRideArmed(!s.rideArmed); else s.go('time'); break;
        // The first press opens Vocals, drums, bass; the next one records, the one after that stops.
        case 's': if (s.place === 'parts') void s.recordTake(); else s.go('parts'); break;
        case '[': s.setTrim('start', s.playheadSec); break;
        case ']': s.setTrim('end', s.playheadSec); break;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Files the app was opened with (a double-clicked project, a song dropped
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
  // start (never in the way of opening a song), then hourly in case the app
  // stays open past the day.
  useEffect(() => {
    const first = setTimeout(() => useUpdates.getState().checkIfDue(), 8000);
    const hourly = setInterval(() => useUpdates.getState().checkIfDue(), 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(hourly); };
  }, []);

  // While a sheet is up, what is behind it is out of reach: no Tab stops, no
  // clicks, nothing for a screen reader to wander into. The title bar stays
  // live (the window still has to minimise and close).
  const sheetOpen = useStore(anySheetOpen);

  return (
    <div className="app">
      <TitleBar blocked={sheetOpen || exporting} />
      <div className="shell" inert={sheetOpen}>
        {loaded ? (
          <main className={`desktop ${metersOpen ? 'with-meters' : ''}`}>
            <div className="mainpane">
              <Waveform />
              {start ? <Overview /> : <><StepBar /><Stage /></>}
            </div>
            {metersOpen && <MetersPanel />}
          </main>
        ) : (
          <EmptyState />
        )}
      </div>
      <TakesSheet />
      <BatchDialog />
      <RepairDialog />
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
