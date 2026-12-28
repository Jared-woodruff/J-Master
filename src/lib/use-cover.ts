// The cover picture as something an <img> can show. Each cover gets an
// address of its own, given back as soon as nothing shows it any more.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';

export function useCover(): string | null {
  const art = useStore((s) => s.coverArt);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!art) { setUrl(null); return; }
    const u = URL.createObjectURL(new Blob([art.data.slice()], { type: art.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [art]);
  return url;
}
