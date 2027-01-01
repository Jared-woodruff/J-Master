// The cover picture as something an <img> can show. Each cover gets an
// address of its own, given back as soon as nothing shows it any more.
import { useEffect, useState } from 'react';
import type { CoverArt } from '../state/from-file';

export function useCover(art: CoverArt | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!art) { setUrl(null); return; }
    const u = URL.createObjectURL(new Blob([art.data.slice()], { type: art.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [art]);
  return url;
}
