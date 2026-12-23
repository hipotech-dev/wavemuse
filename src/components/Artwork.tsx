import { memo, useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';
import { db } from '../database/db';

/** Ref-counted object URLs: one per artwork/size, revoked shortly after the last user unmounts. */
const cache = new Map<string, { users: number; url: Promise<string | null> }>();

function acquire(id: string, size: 'thumb' | 'full') {
  const key = `${size}:${id}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { users: 0, url: db.artwork.get(id).then((a) => (a ? URL.createObjectURL(a[size]) : null), () => null) };
    cache.set(key, entry);
  }
  entry.users++;
  const held = entry;
  return {
    url: held.url,
    release() {
      held.users--;
      setTimeout(() => {
        if (held.users > 0 || cache.get(key) !== held) return;
        cache.delete(key);
        void held.url.then((u) => u && URL.revokeObjectURL(u));
      }, 4000);
    },
  };
}

export function useArtworkUrl(id: string | null | undefined, size: 'thumb' | 'full' = 'thumb'): string | null {
  const [state, setState] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    const handle = acquire(id, size);
    void handle.url.then((url) => live && setState({ id, url }));
    return () => { live = false; handle.release(); };
  }, [id, size]);
  return id && state?.id === id ? state.url : null;
}

interface Props { id: string | null | undefined; size?: 'thumb' | 'full'; className?: string; round?: boolean }

export const Artwork = memo(function Artwork({ id, size = 'thumb', className = '', round }: Props) {
  const url = useArtworkUrl(id, size);
  return (
    <span className={`art ${round ? '!rounded-full' : ''} ${className}`} aria-hidden="true">
      {url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
        : <Music2 className="h-2/5 w-2/5 opacity-50" />}
    </span>
  );
});

/** Custom artwork, else a 2×2 collage from the first distinct track covers. */
export function Collage({ custom, artworkIds, className = '' }: {
  custom?: string | null; artworkIds: (string | null)[]; className?: string;
}) {
  const ids = [...new Set(artworkIds.filter((x): x is string => !!x))].slice(0, 4);
  if (custom || ids.length < 4) return <Artwork id={custom ?? ids[0]} className={className} />;
  return (
    <span className={`art grid grid-cols-2 grid-rows-2 ${className}`} aria-hidden="true">
      {ids.map((id) => <Artwork key={id} id={id} className="!h-full !w-full !rounded-none" />)}
    </span>
  );
}
