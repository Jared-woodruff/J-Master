import { useEffect, useState } from 'react';
import { Logo } from './Logo';
import { useStore } from '../state/store';
import { useUpdates } from '../state/updates';
import { pickAndLoadFile } from '../lib/filepick';

const bridge = (window as any).jmaster;

/**
 * The title bar stays live while a sheet is open: the window still has to
 * minimise and close. Only its session menu goes out of reach with the
 * console behind the sheet.
 */
export function TitleBar({ sheetOpen = false }: { sheetOpen?: boolean }) {
  const loaded = useStore((s) => s.loaded);
  const phase = useUpdates((s) => s.phase);
  const latest = useUpdates((s) => s.latest);
  const update = phase === 'available' || phase === 'downloading' || phase === 'ready';
  const [maximized, setMaximized] = useState(false);
  useEffect(() => bridge?.onMaximized?.(setMaximized), []);
  const openAbout = () => useStore.getState().openAbout(true);

  return (
    <header className="titlebar">
      <Logo size={20} />
      <div className="wordmark">
        <span className="display" style={{ fontSize: 15 }}>J-Master</span>
        <span className="spec sub">Mastering Console</span>
      </div>
      {/* Session-level actions live up here, track-level ones in the strip. */}
      <nav className="titlemenu" aria-label="Session" inert={sheetOpen}>
        {loaded && (
          <>
            <button onClick={() => void pickAndLoadFile()}
              title="Open audio or a .jmaster project · Ctrl+O · or drop a file anywhere">OPEN</button>
            <button onClick={() => void useStore.getState().saveProject()}
              title="Save the session: console, A/B slots, metadata, cover, batch queue · Ctrl+S">SAVE</button>
            <button onClick={() => useStore.getState().openBatch(true)}
              title="Master a whole album with this console · B">BATCH</button>
          </>
        )}
        <button onClick={() => useStore.getState().openTakes(true)}
          title="Compare up to six versions of a song, names hidden · T">TAKES</button>
        <button className="cmd" onClick={() => useStore.getState().openPalette(true)}
          title="Every action, by name · Ctrl+K">
          COMMANDS <kbd>CTRL K</kbd>
        </button>
      </nav>
      <div className="titlebar-spacer" />
      <nav className="titleinfo" aria-label="About" inert={sheetOpen}>
        {update && (
          <button className="titlechip" onClick={openAbout}
            aria-label={`${phase === 'ready' ? 'Ready' : 'Update'} ${latest}`}
            title={`J-Master ${latest} is out, signed by Jamware Records · About`}>
            <span className="lamp signal" />
            <span className="chipword">{phase === 'ready' ? 'READY' : 'UPDATE'}</span>
            {latest}
          </button>
        )}
        <button className="spec rev" onClick={openAbout} title="About J-Master · updates · report a problem">
          JMW Software · Rev {__APP_VERSION__.split('.').slice(0, 2).join('.')}
        </button>
      </nav>
      {/* Out of the tab order: Chromium gives initial focus to the first
          tabbable element when the window shows, and that was Minimize
          (a focus ring at startup, and Enter would minimize). The OS
          keeps its own shortcuts for these. */}
      {bridge?.windowControl && (
        <nav className="winbtns" aria-label="Window controls">
          <button className="winbtn" tabIndex={-1} onClick={() => bridge.windowControl('minimize')} aria-label="Minimize">─</button>
          <button className="winbtn" tabIndex={-1} onClick={() => bridge.windowControl('maximize')} aria-label={maximized ? 'Restore' : 'Maximize'}>{maximized ? '❐' : '□'}</button>
          <button className="winbtn close" tabIndex={-1} onClick={() => bridge.windowControl('close')} aria-label="Close">×</button>
        </nav>
      )}
    </header>
  );
}
