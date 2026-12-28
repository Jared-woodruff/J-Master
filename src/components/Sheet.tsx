// A window of its own over the app, for work that is not about the one song
// on the screen, or that makes a new version of all of it. Every one of them
// has the same frame: its name and the way out at the top, what you do next
// at the bottom right, and only the middle scrolls.
import type { KeyboardEventHandler, ReactNode } from 'react';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { Icon } from './Icon';

export function Sheet({ title, lead, className = '', busy = false, onClose, onKeyDown, foot, children }: {
  title: string;
  /** One line under the name, only where the name doesn't say it all. */
  lead?: ReactNode;
  className?: string;
  /** In the middle of a render: it stays until that is done. */
  busy?: boolean;
  onClose: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const ref = useSheetFocus<HTMLDivElement>(true);
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className={`dialog ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={onKeyDown}>
        <header className="sheethead">
          <div><h1 className="display">{title}</h1>{lead && <p>{lead}</p>}</div>
          <button type="button" className="tool square" aria-label="Close" title="Close · Esc" disabled={busy} onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="sheetbody">{children}</div>
        {foot && <footer className="sheetfoot">{foot}</footer>}
      </div>
    </div>
  );
}
