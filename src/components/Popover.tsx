// A button with a small panel under it. The browser keeps it: one at a
// time, a click elsewhere or Esc closes it, and the keyboard goes back to
// the button it came from.
import { useId, useState, type ReactNode, type CSSProperties } from 'react';
import { Icon, type IconName } from './Icon';

export function Popover({ label, icon, children, title, className = '', lit = false, align = 'right', bare = false }: {
  /** What the button says. */
  label: ReactNode;
  icon?: IconName;
  children: ReactNode;
  title?: string;
  className?: string;
  /** Something in here is not as it usually is. */
  lit?: boolean;
  /** Which edges line up: the panel opens towards the other side. */
  align?: 'left' | 'right';
  /** Only its mark, for a row that already says what it is about; the label (a plain string) is for a screen reader. */
  bare?: boolean;
}) {
  const id = useId();
  const anchor = `--pop${id.replace(/[^a-z0-9]/gi, '')}`;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button" className={`tool ${bare ? 'square' : ''} ${lit ? 'lit' : ''} ${open ? 'open' : ''} ${className}`}
        popoverTarget={id} aria-expanded={open} aria-label={bare ? String(label) : undefined} title={title}
        style={{ anchorName: anchor } as CSSProperties}
      >
        {icon && <Icon name={icon} size={18} />}
        {!bare && <><span className="toolword">{label}</span><Icon name="down" size={14} /></>}
      </button>
      <div
        id={id} popover="auto" className={`pop ${align}`}
        style={{ positionAnchor: anchor } as CSSProperties}
        onToggle={(e) => setOpen((e.nativeEvent as unknown as { newState: string }).newState === 'open')}
      >
        {/* Built only while it is open: nothing in here is worth keeping up to date unseen. */}
        {open && children}
      </div>
    </>
  );
}

/** Closes whichever pop-over is open: an action taken in it that leaves the place. */
export function closePopover(): void {
  document.querySelector<HTMLElement>('.pop:popover-open')?.hidePopover();
}

/** A group of choices in a pop-over, one of them in force. */
export function PopChoice<T extends string | null>({ name, value, options, onPick }: {
  name: string;
  value: T;
  options: readonly { id: T; label: string; hint?: string }[];
  onPick: (id: T) => void;
}) {
  return (
    <div className="popgroup" role="radiogroup" aria-label={name}>
      <div className="pophead">{name}</div>
      {options.map((o) => (
        <button key={String(o.id)} type="button" role="radio" aria-checked={value === o.id}
          className="popitem" onClick={() => onPick(o.id)}>
          <span className="tickbox">{value === o.id && <Icon name="check" size={16} />}</span>
          <span className="popword">{o.label}</span>
          {o.hint && <span className="pophint">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

/** A switch in a pop-over. */
export function PopSwitch({ label, on, onChange, hint, disabled = false }: {
  label: string; on: boolean; onChange: (on: boolean) => void; hint?: string; disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} className="popitem"
      onClick={() => onChange(!on)}>
      <span className="tickbox square">{on && <Icon name="check" size={16} />}</span>
      <span className="popword">{label}</span>
      {hint && <span className="pophint">{hint}</span>}
    </button>
  );
}
