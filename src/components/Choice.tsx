// Two small controls used all over: one of a few (a row of joined buttons),
// and on or off (a box with a tick, its words beside it).
import type { ReactNode } from 'react';
import { Icon } from './Icon';

export interface Option<T> { id: T; label: ReactNode; title?: string; aria?: string }

export function Seg<T extends string | number>({ label, value, options, onPick, disabled = false, className = '' }: {
  /** What is being chosen, for a screen reader. */
  label: string;
  value: T;
  options: readonly Option<T>[];
  onPick: (id: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={`seg ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.id)} type="button" className={value === o.id ? 'on' : ''} aria-pressed={value === o.id}
          aria-label={o.aria} disabled={disabled} title={o.title} onClick={() => onPick(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Tick({ label, on, onChange, title, disabled = false }: {
  label: ReactNode; on: boolean; onChange: (on: boolean) => void; title?: string; disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} className="tick" disabled={disabled} title={title} onClick={() => onChange(!on)}>
      <span className="tickbox square">{on && <Icon name="check" size={16} />}</span>{label}
    </button>
  );
}
