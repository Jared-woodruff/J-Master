import { useEffect, useState } from 'react';
import { Logo } from './Logo';
import { Icon } from './Icon';
import { Popover, PopChoice, closePopover } from './Popover';
import { useStore } from '../state/store';
import { useUpdates } from '../state/updates';
import { pickAndLoadFile } from '../lib/filepick';

const bridge = (window as any).jmaster;

/**
 * What concerns the whole session: open and save, undo, the other ways to
 * work (several versions of one song, several songs), search and help. It
 * stays live while a sheet is open, because the window still has to
 * minimise and close; only its menus go out of reach with the rest.
 */
export function TitleBar({ blocked = false }: { blocked?: boolean }) {
  const loaded = useStore((s) => s.loaded);
  const undoDepth = useStore((s) => s.undoDepth);
  const redoDepth = useStore((s) => s.redoDepth);
  const phase = useUpdates((s) => s.phase);
  const latest = useUpdates((s) => s.latest);
  const update = phase === 'available' || phase === 'downloading' || phase === 'ready';
  const [maximized, setMaximized] = useState(false);
  useEffect(() => bridge?.onMaximized?.(setMaximized), []);
  const st = () => useStore.getState();

  return (
    <header className="titlebar">
      <span className="wordmark"><Logo size={20} /><span className="display">J-Master</span></span>
      {loaded && (
        <nav className="titlemenu" aria-label="Song" inert={blocked}>
          <button type="button" className="tool" onClick={() => void pickAndLoadFile()}
            title="Open a song or a saved project. You can also drop a file anywhere · Ctrl+O">Open</button>
          <button type="button" className="tool" onClick={() => void st().saveProject()}
            title="Keep your settings, to go on another day. The finished song is saved with Export · Ctrl+S"><span>Save<span className="wide"> project</span></span></button>
          <span className="toolgap" />
          <button type="button" className="tool square" aria-label="Undo" title="Undo · Ctrl+Z" disabled={undoDepth === 0}
            onClick={() => st().undo()}><Icon name="undo" size={18} /></button>
          <button type="button" className="tool square" aria-label="Redo" title="Redo · Ctrl+Y" disabled={redoDepth === 0}
            onClick={() => st().redo()}><Icon name="redo" size={18} /></button>
          <span className="toolgap" />
          <button type="button" className="tool" onClick={() => st().openTakes(true)}
            title="Have several versions of one song? Hear them side by side, names hidden · T"><span>Compare<span className="wide"> versions</span></span></button>
          <button type="button" className="tool" onClick={() => st().openBatch(true)}
            title="Master an album or a folder of songs in one go · B">Several songs</button>
        </nav>
      )}
      <div className="titlebar-spacer" />
      <nav className="titlemenu" aria-label="Help and search" inert={blocked}>
        {update && (
          <button type="button" className="btn btn-sm btn-secondary titlechip" onClick={() => st().openAbout(true)}
            title={`J-Master ${latest} is out, signed by Jamware Records`}>
            {phase === 'ready' ? 'Install' : 'Update'}<span className="wide">{phase === 'ready' ? ` ${latest}` : ` to ${latest}`}</span>
          </button>
        )}
        <button type="button" className="tool" onClick={() => st().openPalette(true)} title="Find anything J-Master can do · Ctrl+K">
          <Icon name="search" size={18} /><span className="wide">Search</span><kbd className="wide">Ctrl K</kbd>
        </button>
        <HelpMenu />
      </nav>
      {/* Out of the tab order: Chromium gives initial focus to the first
          tabbable element when the window shows, and that was Minimise
          (a focus ring at startup, and Enter would minimise). The OS
          keeps its own shortcuts for these. */}
      {bridge?.windowControl && (
        <nav className="winbtns" aria-label="Window">
          <button type="button" className="winbtn" tabIndex={-1} onClick={() => bridge.windowControl('minimize')} aria-label="Minimise">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" stroke="currentColor" /></svg></button>
          <button type="button" className="winbtn" tabIndex={-1} onClick={() => bridge.windowControl('maximize')} aria-label={maximized ? 'Restore' : 'Maximise'}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
              {maximized ? <path d="M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" /> : <path d="M.5.5h9v9h-9z" />}</svg></button>
          <button type="button" className="winbtn close" tabIndex={-1} onClick={() => bridge.windowControl('close')} aria-label="Close">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5l9 9M9.5.5l-9 9" stroke="currentColor" /></svg></button>
        </nav>
      )}
    </header>
  );
}

function HelpMenu() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const run = (act: () => void) => () => { closePopover(); act(); };
  const s = () => useStore.getState();
  return (
    <Popover label="Help">
      <div className="popgroup">
        <button type="button" className="popitem plain" onClick={run(() => s().openKeys(true))}><span className="popword">Keyboard shortcuts</span><kbd>?</kbd></button>
        <button type="button" className="popitem plain" onClick={run(() => s().openAbout(true))}><span className="popword">About, updates, report a problem</span></button>
      </div>
      <PopChoice name="Appearance" value={theme} onPick={setTheme}
        options={[{ id: 'plate', label: 'Dark' }, { id: 'paper', label: 'Light' }]} />
    </Popover>
  );
}
