// Sound, Style: pick a style at the left and hear it at once; at the right,
// say how much of it, and shape it with nine sliders in plain words.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore, findPreset, summarizeMacros } from '../state/store';
import { PRESETS, type MacroValues } from '../audio/dsp/params';
import { SETTING_GROUPS, pct } from '../lib/settings';
import { styleOf } from '../lib/step-status';
import { Icon } from './Icon';
import { Print } from './Print';
import { Seg } from './Choice';
import { SettingSlider } from './SettingSlider';
import { Slider } from './Slider';

export function StyleTab() {
  return (
    <div className="styletab">
      <Styles />
      <Settings />
    </div>
  );
}

interface Card { id: string; name: string; text: string; macros: MacroValues; genre?: string; mine: boolean; pinned: boolean }

function Styles() {
  const lastPresetId = useStore((s) => s.presetId ?? s.lastPresetId);
  const mine = useStore((s) => s.userPresets);
  const pins = useStore((s) => s.favourites);
  const [find, setFind] = useState('');
  const list = useRef<HTMLDivElement>(null);

  const all: Card[] = [
    ...mine.map((u) => ({ id: u.id, name: u.name, text: summarizeMacros(u.macros), macros: u.macros, genre: u.genre, mine: true, pinned: !!u.favourite })),
    ...PRESETS.map((p) => ({ id: p.id, name: p.name, text: p.spec, macros: p.macros, genre: p.genre, mine: false, pinned: pins.includes(p.id) })),
  ];
  const q = find.trim().toLowerCase();
  const hits = q ? all.filter((p) => `${p.name} ${p.text} ${p.genre ?? ''}`.toLowerCase().includes(q)) : all;
  const groups: [string, Card[]][] = q ? [['', hits]] : [
    ['Pinned', all.filter((p) => p.pinned)],
    ['Yours', all.filter((p) => p.mine && !p.pinned)],
    ['', all.filter((p) => !p.mine && !p.pinned)],
  ];

  // Whatever picked it (the button that masters it, an undo, a project),
  // the style in use is in view.
  useEffect(() => {
    list.current?.querySelector('.stylecard.on')?.scrollIntoView({ block: 'nearest' });
  }, [lastPresetId]);

  // The arrows go through the styles: each is heard as it is reached.
  const walk = (e: KeyboardEvent) => {
    const cards = [...(list.current?.querySelectorAll<HTMLButtonElement>('.stylepick') ?? [])];
    const from = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (from < 0) return;
    const across = Math.max(1, cards.filter((c) => c.offsetTop === cards[from].offsetTop && c.closest('.stylegrid') === cards[from].closest('.stylegrid')).length);
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? across : e.key === 'ArrowUp' ? -across : 0;
    const next = by ? cards[Math.max(0, Math.min(cards.length - 1, from + by))] : undefined;
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
    next.click();
  };

  return (
    <div className="styles">
      <header className="colhead">
        <h3>Pick a style</h3>
        <label className="search">
          <Icon name="search" size={18} />
          <input type="text" value={find} placeholder={`Search ${all.length} styles`} aria-label="Search the styles" spellCheck={false}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && find) { e.stopPropagation(); setFind(''); } }} />
          {find && <button type="button" className="tool square" aria-label="Clear the search" onClick={() => setFind('')}><Icon name="close" size={16} /></button>}
        </label>
      </header>
      <div className="stylelist" ref={list} onKeyDown={walk}>
        {hits.length === 0 && <p className="note">No style is called that. Try a genre, like rock or house.</p>}
        {groups.map(([name, cards]) => cards.length > 0 && (
          <div key={name || 'all'}>
            {(name || (!q && groups[0][1].length + groups[1][1].length > 0)) && <h4>{name || 'All styles'}</h4>}
            <div className="stylegrid">{cards.map((c) => <StyleCard key={c.id} card={c} on={c.id === lastPresetId} />)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function NameIt({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(() => {
    const s = useStore.getState(), id = s.presetId ?? s.lastPresetId;
    const base = findPreset(s, id);
    // Changed one of your own: its name, so that saving brings it up to date.
    if (base && s.userPresets.some((u) => u.id === id)) return base.name;
    return base && base.id !== 'flat' ? `My ${base.name}` : 'My style';
  });
  const save = () => { if (name.trim()) useStore.getState().saveUserPreset(name); onDone(); };
  return (
    <div className="nameit">
      <input type="text" autoFocus value={name} maxLength={28} aria-label="Name of your style" spellCheck={false}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          else if (e.key === 'Escape') { e.stopPropagation(); onDone(); }
        }} />
      <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={save}>Save style</button>
      <button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button>
    </div>
  );
}

function StyleCard({ card: c, on }: { card: Card; on: boolean }) {
  const [sure, setSure] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const st = () => useStore.getState();
  const remove = () => {
    window.clearTimeout(timer.current);
    if (sure) { st().deleteUserPreset(c.id); return; }
    setSure(true);
    timer.current = window.setTimeout(() => setSure(false), 3000);
  };
  return (
    <div className={`stylecard ${on ? 'on' : ''} ${c.pinned ? 'pinned' : ''}`}>
      <button type="button" className="stylepick" aria-pressed={on} onClick={() => st().applyPreset(c.id)}>
        <span className="stylename">{c.name}</span>
        <span className="styletext">{c.text}</span>
        <Print macros={c.macros} />
      </button>
      <span className="styleacts">
        {c.mine && (
          <button type="button" className={`tool square ${sure ? 'sure' : ''}`} onClick={remove} aria-label={sure ? `Yes, delete ${c.name}` : `Delete ${c.name}`}
            title={sure ? 'Click again to delete it' : 'Delete this style'}>{sure ? 'Delete?' : <Icon name="trash" size={16} />}</button>
        )}
        <button type="button" className="tool square pinit" aria-pressed={c.pinned} onClick={() => st().toggleFavourite(c.id)}
          aria-label={`Pin ${c.name}`} title={c.pinned ? 'Pinned to the top · click to let it go' : 'Pin it to the top'}><Icon name="pin" size={16} /></button>
      </span>
    </div>
  );
}

/** The style in force: how much of it, what was done to it by hand, and the sliders that do it. */
function Settings() {
  const name = useStore((s) => styleOf(s).name);
  const changed = useStore((s) => styleOf(s).changed);
  const slot = useStore((s) => s.activeSlot);
  const both = useStore((s) => s.snapshots.B !== null || s.snapshots.A !== null);
  const [naming, setNaming] = useState(false);
  const other = slot === 'A' ? 'B' : 'A';
  const st = () => useStore.getState();
  return (
    <div className="settings">
      <header className="colhead">
        <h3 title={name ?? undefined}>{name ?? 'Your own settings'}</h3>
        {name && changed && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => st().revertPreset()} title={`Take your changes back out of ${name}`}>Undo your changes</button>
        )}
        {changed && !naming && (
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setNaming(true)} title="Keep these settings as a style of your own, for any song">Save as your own</button>
        )}
        <div className="abswitch">
          {both ? (
            <>
              <span className="note" title="Two sets of settings, to compare by ear. Each has its own style, sliders and equaliser">Settings</span>
              <Seg label="Set of settings" value={slot} onPick={(id) => st().switchSlot(id)}
                options={(['A', 'B'] as const).map((id) => ({ id, label: id, title: `Hear and change settings ${id} · A switches` }))} />
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => st().copyToOtherSlot()}
                title={`Settings ${other} become a copy of these`}>Copy to {other}</button>
            </>
          ) : (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => st().switchSlot(other)}
              title="These settings stay as they are. You go on with a copy of them, and switch between the two by ear · A">Try a second set</button>
          )}
        </div>
      </header>
      <div className="stylehow">{naming ? <NameIt onDone={() => setNaming(false)} /> : <HowMuch name={name} />}</div>
      <div className="settinggroups">
        {SETTING_GROUPS.map((g) => (
          <section key={g.name} aria-label={g.name}>
            <h4>{g.name}</h4>
            {g.settings.map((m) => <SettingSlider key={m.key} of={m} />)}
            {g.name === 'Space' && <Balance />}
          </section>
        ))}
      </div>
    </div>
  );
}

/** How far the sliders go from doing nothing to where the style puts them; with no style to go by, what to do instead. */
function HowMuch({ name }: { name: string | null }) {
  const amount = useStore((s) => s.presetAmount);
  const flat = useStore((s) => (s.presetId ?? s.lastPresetId) === 'flat');
  const changed = useStore((s) => styleOf(s).changed);
  const st = () => useStore.getState();
  if (!name || flat) {
    return <p className="note">{flat && !changed ? 'Only the loudness changes. Pick a style, or move the sliders yourself.' : 'Save them as your own to use them on other songs.'}</p>;
  }
  return (
    <Slider className="line" label="How much of it" value={amount} min={0} max={1.5} rest={0} step={0.05} entryScale={100} format={pct}
      title="Every slider goes between doing nothing and where the style puts it, and a little past · double-click for all of it"
      onChange={(v) => st().setPresetAmount(v)} onReset={() => st().setPresetAmount(1)} />
  );
}

const sideText = (v: number): string => (Math.abs(v) < 0.05 ? 'Centre' : `${v < 0 ? 'Left' : 'Right'} ${Math.abs(v).toFixed(1)} dB`);

function Balance() {
  const db = useStore((s) => s.balanceDb);
  return (
    <Slider label="Balance" value={db} min={-3} max={3} rest={0} step={0.1} ends={['Left', 'Right']} format={sideText}
      title="Moves the song to the left or to the right. It belongs to this song: another one starts in the middle"
      onChange={(v) => useStore.getState().setBalance(v)} />
  );
}
