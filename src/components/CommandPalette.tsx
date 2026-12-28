// Everything the app can do, by name (lib/commands). Ctrl+K opens it; type
// a few letters of what you want, Enter runs it. Each row shows the key that
// does the same thing.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { commands, search, type Command } from '../lib/commands';
import { useSheetFocus } from '../lib/use-sheet-focus';
import { Icon } from './Icon';

export function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  const openPalette = useStore((s) => s.openPalette);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const sheetRef = useSheetFocus<HTMLDivElement>(open);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setAt(0);
    // After the sheet takes the focus, the field takes it from the sheet.
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  // The list is made when the palette opens and as you type, not on every
  // meter frame: what is "on" is read fresh when a row is drawn.
  const state = useStore.getState();
  const all = useMemo(() => (open ? commands(useStore.getState()) : []), [open, query]);
  const rows = useMemo(() => search(all, query), [all, query]);
  const typed = query.trim() !== '';

  useEffect(() => {
    listRef.current?.querySelector('.cmdrow.at')?.scrollIntoView({ block: 'nearest' });
  }, [at, rows]);

  if (!open) return null;

  const run = (c: Command | undefined) => {
    if (!c) return;
    openPalette(false);
    c.run(useStore.getState());
  };
  const cur = Math.min(at, Math.max(0, rows.length - 1));

  return (
    <div className="scrim palette-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) openPalette(false); }}>
      <div className="dialog palette" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef} aria-label="Search">
        <div className="cmdinput">
          <Icon name="search" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="What do you want to do?"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdlist"
            aria-activedescendant={rows[cur] ? `cmd-${cur}` : undefined}
            aria-label="Search everything J-Master can do"
            onChange={(e) => { setQuery(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(rows.length - 1, cur + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, cur - 1)); }
              else if (e.key === 'PageDown') { e.preventDefault(); setAt(Math.min(rows.length - 1, cur + 8)); }
              else if (e.key === 'PageUp') { e.preventDefault(); setAt(Math.max(0, cur - 8)); }
              else if (e.key === 'Enter') { e.preventDefault(); run(rows[cur]); }
            }}
          />
        </div>
        <div className="cmdlist" id="cmdlist" role="listbox" ref={listRef} aria-label="What J-Master can do">
          {rows.length === 0 && <p className="note cmdnone">Nothing by that name. {useStore.getState().loaded ? 'Try another word for it.' : 'Most of J-Master needs a song, so open one first.'}</p>}
          {rows.map((c, i) => (
            <div
              key={`${c.group}:${c.id ?? c.label}`}
              id={`cmd-${i}`}
              role="option"
              aria-selected={i === cur}
              className={`cmdrow ${i === cur ? 'at' : ''} ${!typed && i > 0 && rows[i - 1].group !== c.group ? 'first' : ''}`}
              onPointerMove={() => { if (i !== cur) setAt(i); }}
              onClick={() => run(c)}
            >
              <span className="cmdgroup">{typed || i === 0 || rows[i - 1].group !== c.group ? c.group : ''}</span>
              <span className="cmdlabel cut">{c.label}{c.hint && <span className="cmdhint">{c.hint}</span>}</span>
              {c.on?.(state) && <span className="cmdon" aria-label="On"><Icon name="check" size={16} /></span>}
              {c.keys && <kbd>{c.keys.replace('+', ' ')}</kbd>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
