// A line of readings that wraps where it pauses: after a dot, or before an
// aside in brackets. A phrase longer than the whole line wraps inside itself.
// The element around it needs white-space: normal (a .spec line has nowrap).
import { Fragment } from 'react';

export function Phrases({ text }: { text: string }) {
  const parts = text.replaceAll(' · ', ' ·\n').replaceAll(' (', '\n(').split('\n');
  return <>{parts.map((part, i) => <Fragment key={i}><span className="nw">{part}</span>{' '}</Fragment>)}</>;
}
