// What a player shows of the song: artist, album, year, genre, catalogue
// number and the cover, written into every file that is saved.
import { useRef } from 'react';
import { useStore } from '../state/store';
import { typedCover, typedMeta } from '../state/from-file';
import { useCover } from '../lib/use-cover';
import { Icon } from './Icon';

/** `all`: for a whole list of songs, where each keeps what its own file says until something is typed for all of them. */
export function MetaFields({ disabled, all = false }: { disabled: boolean; all?: boolean }) {
  const said = useStore((s) => s.meta), fromFile = useStore((s) => s.fromFile);
  const meta = all ? typedMeta(said, fromFile) : said, each = all ? 'As in each file' : '';
  const setMeta = useStore((s) => s.setMeta);
  const field = (key: keyof typeof meta, label: string, className = '', placeholder = '') => (
    <label className={`field ${className}`}>
      <span>{label}</span>
      <input type="text" value={meta[key]} disabled={disabled} spellCheck={false} placeholder={placeholder} onChange={(e) => setMeta(key, e.target.value)} />
    </label>
  );
  return (
    <>
      {field('artist', 'Artist', '', each)}
      {field('album', 'Album or single', '', each)}
      {field('year', 'Year', 'short')}
      {field('genre', 'Genre')}
      {field('catalog', 'Catalogue number', 'mid', 'If you have one')}
    </>
  );
}

/** `small`: beside other things that say what it is for. */
export function CoverPicker({ disabled, small = false, all = false }: { disabled: boolean; small?: boolean; all?: boolean }) {
  const art = useStore((s) => (all ? typedCover(s.coverArt) : s.coverArt));
  const cover = useCover(art);
  const dragging = useStore((s) => (s.fileDrag?.images ?? 0) > 0);
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className={small ? 'cover small' : 'cover'}>
      <button type="button" className={`cover-tile ${art ? 'has' : ''} ${dragging && !disabled ? 'dragover' : ''}`} disabled={disabled}
        title={art ? `${art.name}, ${art.width} × ${art.height} pixels · click to choose another` : 'Players show it beside the song. Click to choose a picture, or drop one anywhere'}
        onClick={() => file.current?.click()}>
        {cover ? <img src={cover} alt="The cover" /> : <><Icon name="image" size={small ? 24 : 28} /><span>{small ? 'Cover' : 'Add a cover'}</span></>}
      </button>
      {art && !small && <button type="button" className="btn btn-sm btn-ghost" disabled={disabled} onClick={() => useStore.getState().clearCover()}>Remove the cover</button>}
      <input ref={file} type="file" accept="image/*" hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void useStore.getState().setCoverFromFile(f);
          e.target.value = '';
        }} />
    </div>
  );
}
