// Every keyboard shortcut, opened with ? or from Help.
import { useStore } from '../state/store';
import { STEPS } from '../lib/places';
import { Sheet } from './Sheet';

/** What it does, and the keys for it: a key cap each, or words for what the mouse does. */
type Row = readonly [does: string, keys: readonly string[], or?: string];

const GROUPS: readonly { title: string; rows: readonly Row[] }[] = [
  {
    title: 'Play',
    rows: [
      ['Play or pause', ['Space']],
      ['Back to the start', ['Home']],
      ['5 seconds back or on', ['←', '→']],
      ['30 seconds back or on', ['Shift', '← →']],
      ['Loop this part', ['L'], 'or double-click the waveform'],
      ['Loop any part', [], 'drag along the times'],
    ],
  },
  {
    title: 'Listen',
    rows: [
      ['Before or after', ['R'], 'hold it for a quick listen'],
      ['Settings A or B', ['A']],
      ['Mono', ['M']],
    ],
  },
  {
    title: 'Go to',
    rows: [
      ['Overview', ['0']],
      ...STEPS.map((s, i): Row => [s.name, [String(i + 1)]]),
      ['Problems', ['D']],
      ['Export', ['E']],
      ['Vocals, drums, bass', ['S'], 'again to record'],
      ['Part by part', ['W'], 'again to record your moves'],
      ['Search', ['Ctrl', 'K']],
      ['These shortcuts', ['?']],
      ['Close a window', ['Esc']],
    ],
  },
  {
    title: 'Settings',
    rows: [
      ['Undo', ['Ctrl', 'Z']],
      ['Redo', ['Ctrl', 'Y']],
      ['Move a slider', ['←', '→'], 'or drag it'],
      ['Move it in fine steps', ['Shift'], 'while you do'],
      ['Reset a slider', ['Home'], 'or double-click it'],
      ['Type a value', [], 'click the number'],
      ['Start the master here', ['[']],
      ['End the master here', [']']],
    ],
  },
  {
    title: 'Waveform',
    rows: [
      ['Zoom', [], 'mouse wheel'],
      ['Move along', ['Shift'], 'and mouse wheel'],
      ['Bars and beats', ['G']],
      ['Follow the song', ['F']],
    ],
  },
  {
    title: 'Compare versions',
    rows: [
      ['Open it', ['T']],
      ['Hear a version', ['A'], 'to F'],
      ['Same time, loudest part, ending', ['S', 'H', 'N']],
      ['Keep it, rule it out', ['K', 'X']],
      ['Show the names', ['R']],
    ],
  },
  {
    title: 'Files',
    rows: [
      ['Open a song', ['Ctrl', 'O'], 'or drop it in'],
      ['Save the project', ['Ctrl', 'S']],
      ['Several songs', ['B'], 'or drop them in'],
    ],
  },
];

export function KeysDialog() {
  const open = useStore((s) => s.keysOpen);
  if (!open) return null;
  return (
    <Sheet title="Keyboard shortcuts" className="keys" onClose={() => useStore.getState().openKeys(false)}>
      <div className="keycols">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h2>{g.title}</h2>
            <dl>
              {g.rows.map(([does, keys, or]) => (
                <div key={does}>
                  <dt>{does}</dt>
                  <dd>{keys.map((k) => <kbd key={k}>{k}</kbd>)}{or && <span className="note">{or}</span>}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
