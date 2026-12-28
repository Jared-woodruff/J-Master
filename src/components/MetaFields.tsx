// What a player shows of the song: artist, album, year, genre, catalogue
// number and the cover, written into every file that is saved.
import { useRef } from 'react';
import { useStore } from '../state/store';
import { useCover } from '../lib/use-cover';
import { Icon } from './Icon';

export function MetaFields({ disabled }: { disabled: boolean }) {
  const meta = useStore((s) => s.meta);
  const setMeta = useStore((s) => s.setMeta);
  const field = (key: keyof typeof meta, label: string, className = '', placeholder = '') => (
    <label className={`field ${className}`}>
      <span>{label}</span>
      <input type="text" value={meta[key]} disabled={disabled} spellCheck={false} placeholder={placeholder} onChange={(e) => setMeta(key, e.target.value)} />
    </label>
  );
  return (
    <>
      {field('artist', 'Artist')}
      {field('album', 'Album or single')}
      {field('year', 'Year', 'short')}
      {field('genre', 'Genre')}
      {field('catalog', 'Catalogue number', 'mid', 'If you have one')}
    </>
  );
}

export function CoverPicker({ disabled }: { disabled: boolean }) {
  const art = useStore((s) => s.coverArt);
  const cover = useCover();
  const dragging = useStore((s) => (s.fileDrag?.images ?? 0) > 0);
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="cover">
      <button type="button" className={`cover-tile ${art ? 'has' : ''} ${dragging && !disabled ? 'dragover' : ''}`} disabled={disabled}
        title={art ? `${art.name}, ${art.width} × ${art.height} pixels · click to choose another` : 'Players show it beside the song. Click to choose a picture, or drop one anywhere'}
        onClick={() => file.current?.click()}>
        {cover ? <img src={cover} alt="The cover" /> : <><Icon name="image" size={28} /><span>Add a cover</span></>}
      </button>
      {art && <button type="button" className="btn btn-sm btn-ghost" disabled={disabled} onClick={() => useStore.getState().clearCover()}>Remove the cover</button>}
      <input ref={file} type="file" accept="image/*" hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void useStore.getState().setCoverFromFile(f);
          e.target.value = '';
        }} />
    </div>
  );
}
