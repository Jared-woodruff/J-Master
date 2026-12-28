// The app's marks: one 20-unit plate, one weight of line, square ends. A
// mark never stands for something its button does not also say in words or
// in its tooltip.
export type IconName =
  | 'play' | 'pause' | 'restart' | 'loop' | 'undo' | 'redo'
  | 'plus' | 'minus' | 'fit' | 'close' | 'check' | 'down' | 'next' | 'back'
  | 'steps' | 'listen' | 'view' | 'meters' | 'search' | 'help' | 'alert' | 'info'
  | 'moves' | 'sound' | 'mute' | 'pin' | 'trash' | 'mic' | 'record' | 'stop' | 'folder' | 'image' | 'song' | 'lock' | 'save' | 'more';

const PATHS: Record<IconName, string> = {
  play: 'M5 3v14l12-7z',
  pause: 'M4.5 3.5h4v13h-4zM11.5 3.5h4v13h-4z',
  restart: 'M4 3.5h2.4v13H4zM16.5 3.5v13L7.8 10z',
  stop: 'M4.5 4.5h11v11h-11z',
  record: 'M10 4.2a5.8 5.8 0 1 0 0 11.6 5.8 5.8 0 0 0 0-11.6z',
  moves: 'M2 14.5h3.5L9 6l3 6.5h2M14 10h4.5v4.5H14z',
  loop: 'M13 2.5 16 5.5 13 8.5M16 5.5H6.5A3.5 3.5 0 0 0 3 9v1M7 17.5 4 14.5 7 11.5M4 14.5h9.5A3.5 3.5 0 0 0 17 11v-1',
  undo: 'M7 4 3.5 7.5 7 11M3.5 7.5H12a4.25 4.25 0 0 1 0 8.5H7',
  redo: 'M13 4l3.5 3.5L13 11M16.5 7.5H8a4.25 4.25 0 0 0 0 8.5h5',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  fit: 'M3 4v12M17 4v12M6 10h8M8 7.5 5.5 10 8 12.5M12 7.5 14.5 10 12 12.5',
  close: 'M5 5l10 10M15 5 5 15',
  check: 'M4 10.5 8 14.5 16 5.5',
  down: 'M5.5 8 10 12.5 14.5 8',
  next: 'M4 10h11M11 5.5 15.5 10 11 14.5',
  back: 'M16 10H5M9 5.5 4.5 10 9 14.5',
  steps: 'M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z',
  listen: 'M3.5 12.5V10a6.5 6.5 0 0 1 13 0v2.5M3.5 11.5h3v5h-3zM13.5 11.5h3v5h-3z',
  sound: 'M3 7.5h3L10.5 4v12L6 12.5H3zM13.3 7.5a3.5 3.5 0 0 1 0 5M15.6 5a7 7 0 0 1 0 10',
  mute: 'M3 7.5h3L10.5 4v12L6 12.5H3zM13.5 7.75l4 4.5M17.5 7.75l-4 4.5',
  view: 'M2 10c2-3.7 4.7-5.5 8-5.5s6 1.8 8 5.5c-2 3.7-4.7 5.5-8 5.5S4 13.7 2 10zM10 7.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z',
  meters: 'M4 16.5v-6M8 16.5v-12M12 16.5v-8M16 16.5v-4',
  search: 'M8.75 3.5a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5zM12.6 12.6 17 17',
  help: 'M7 7.2C7 5.3 8.3 4 10.1 4s3 1.2 3 2.8c0 2.2-3.1 2.5-3.1 5M10 14.7v1.6',
  alert: 'M10 3 18 16.5H2zM10 8v4M10 13.6v1.2',
  info: 'M10 2.8a7.2 7.2 0 1 0 0 14.4 7.2 7.2 0 0 0 0-14.4zM10 9.4v4.2M10 6.4v.6',
  pin: 'M6 3.5h8M7.5 3.5V9L5 12h10l-2.5-3V3.5M10 12v5',
  trash: 'M3.5 5.5h13M8 5.5v-2h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5M11.5 8.5v5',
  mic: 'M7.5 3h5v8h-5zM4.5 9.5a5.5 4.5 0 0 0 11 0M10 14v3M7 17h6',
  folder: 'M2.5 4.5h5l2 2.5h8v9h-15z',
  image: 'M3 4h14v12H3zM3 13l4-4 3.5 3.5L13 10l4 4M12.5 7v1.4',
  song: 'M7.5 15V4.5L16 3v10.5M7.5 15a2.25 1.9 0 1 1-4.5 0 2.25 1.9 0 0 1 4.5 0zM16 13.5a2.25 1.9 0 1 1-4.5 0 2.25 1.9 0 0 1 4.5 0z',
  lock: 'M4.5 9h11v7.5h-11zM7 9V6.5a3 3 0 0 1 6 0V9',
  save: 'M10 3v9.5M6 8.8l4 4 4-4M3.5 13v3.5h13V13',
  more: 'M4 9h2v2H4zM9 9h2v2H9zM14 9h2v2h-2z',
};

/** Marks that are a shape rather than a line. */
const SOLID: ReadonlySet<IconName> = new Set(['play', 'pause', 'restart', 'stop', 'record', 'more']);

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const solid = SOLID.has(name);
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true"
      fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'} strokeWidth="1.75"
      strokeLinecap="square" strokeLinejoin="miter">
      <path d={PATHS[name]} />
    </svg>
  );
}
