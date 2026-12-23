import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Grid2X2, Heart, List } from 'lucide-react';
import type { Track } from '../../types';
import { useLibrary, tracksFor } from '../../stores/library';
import { useSettings } from '../../stores/settings';
import { formatBytes, plural } from '../../utils/format';
import { Artwork } from '../../components/Artwork';
import { TrackList } from '../../components/TrackList';
import { Chips, EmptyState, FavButton, IconButton, PageHeader, Section, Skeleton } from '../../components/ui';
import { ImportButton, folderImportSupported } from '../import/ImportUI';
import { AlbumCard, ArtistCard, PlaylistCard, albumPath, artistPath } from './cards';

const VIEWS = [
  ['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists'], ['genres', 'Genres'],
  ['added', 'Recently added'], ['played', 'Recently played'], ['favourites', 'Favourites'], ['imported', 'Imported'],
] as const;
type View = (typeof VIEWS)[number][0];

const SORTS = {
  title: (a: Track, b: Track) => a.title.localeCompare(b.title),
  artist: (a: Track, b: Track) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title),
  album: (a: Track, b: Track) => a.album.localeCompare(b.album) || (a.trackNo ?? 0) - (b.trackNo ?? 0) || a.title.localeCompare(b.title),
  added: (a: Track, b: Track) => b.dateAdded - a.dateAdded,
  duration: (a: Track, b: Track) => a.duration - b.duration,
};
type Sort = keyof typeof SORTS;

const initial = (s: string) => {
  const c = s.normalize('NFD').charAt(0).toUpperCase();
  return /\p{L}/u.test(c) ? c : '#';
};

export function LibraryPage() {
  const { ready, tracks, byId, albums, artists, genres, playlists, recents, favouriteList } = useLibrary();
  const layout = useSettings((s) => s.layout);
  const update = useSettings((s) => s.update);
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find(([id]) => id === params.get('view'))?.[0] ?? 'songs') as View;
  const sort = useSettings((s) => s.songSort);

  const sorted = useMemo(() => [...tracks].sort(SORTS[sort]), [tracks, sort]);
  const added = useMemo(() => [...tracks].sort(SORTS.added), [tracks]);
  const played = tracksFor(recents.filter((r) => r.entityType === 'song').map((r) => r.entityId), byId);
  const favIds = (type: string) => favouriteList.filter((f) => f.entityType === type).map((f) => f.entityId);

  const heading = sort === 'title' ? (t: Track) => initial(t.title)
    : sort === 'artist' ? (t: Track) => initial(t.artist)
    : sort === 'album' ? (t: Track) => initial(t.album) : undefined;

  const collection = <T extends { id: string }>(
    items: T[], card: (x: T) => React.ReactNode,
    row: (x: T) => { to: string; art: string | null; title: string; sub: string; type: 'album' | 'artist' },
  ) => (
    <>
      <div className="flex justify-end py-2">
        <IconButton label={layout === 'grid' ? 'Show as list' : 'Show as grid'} onClick={() => update({ layout: layout === 'grid' ? 'list' : 'grid' })}>
          {layout === 'grid' ? <List /> : <Grid2X2 />}
        </IconButton>
      </div>
      {layout === 'grid' ? <div className="grid-cards">{items.map(card)}</div> : items.map((x) => {
        const r = row(x);
        return (
          <div key={x.id} className="row">
            <Link to={r.to} className="flex min-h-16 min-w-0 flex-1 items-center gap-3">
              <Artwork id={r.art} round={r.type === 'artist'} className="h-13 w-13 shrink-0" />
              <span className="min-w-0"><span className="block truncate font-medium">{r.title}</span><span className="block truncate text-xs text-muted">{r.sub}</span></span>
            </Link>
            <FavButton type={r.type} id={x.id} name={r.title} />
          </div>
        );
      })}
    </>
  );

  const nothing = (title: string, text: string) => <EmptyState icon={<Heart className="h-9 w-9" />} title={title} text={text} />;

  return (
    <>
      <PageHeader title="Library" actions={<ImportButton label="Import" />}>
        <Chips label="Library view" value={view} options={VIEWS} onChange={(v) => setParams({ view: v }, { replace: true })} />
      </PageHeader>

      {!ready ? <Skeleton /> : !tracks.length ? (
        <EmptyState title="No music yet" text="Import MP3, M4A, AAC, WAV, FLAC and other formats your browser can play.">
          <ImportButton />
          {folderImportSupported && <ImportButton folder variant="soft" />}
        </EmptyState>
      ) : view === 'songs' ? (
        <>
          <label className="mt-2 flex items-center justify-between text-sm text-muted">
            {plural(tracks.length, 'song')}
            <select className="select" value={sort} onChange={(e) => update({ songSort: e.target.value as Sort })} aria-label="Sort songs by">
              <option value="title">Title</option><option value="artist">Artist</option><option value="album">Album</option>
              <option value="added">Date added</option><option value="duration">Duration</option>
            </select>
          </label>
          <TrackList key={sort} tracks={sorted} headingFor={heading} />
        </>
      ) : view === 'albums' ? (
        collection(albums, (a) => <AlbumCard key={a.id} album={a} />,
          (a) => ({ to: albumPath(a.id), art: a.artworkId, title: a.title, sub: a.artist, type: 'album' }))
      ) : view === 'artists' ? (
        collection(artists, (a) => <ArtistCard key={a.id} artist={a} />,
          (a) => ({ to: artistPath(a.id), art: a.artworkId, title: a.name, sub: plural(a.trackIds.length, 'song'), type: 'artist' }))
      ) : view === 'genres' ? (
        genres.length ? genres.map((g) => (
          <Link key={g.name} to={`/genre/${encodeURIComponent(g.name)}`} className="row min-h-14 justify-between">
            <span className="font-medium">{g.name}</span><span className="text-sm text-muted">{plural(g.trackIds.length, 'song')}</span>
          </Link>
        )) : nothing('No genres', 'Your songs have no genre tags. You can add them with “Edit details”.')
      ) : view === 'added' ? (
        <TrackList key="added" tracks={added} />
      ) : view === 'played' ? (
        played.length ? <TrackList key="played" tracks={played} />
          : nothing('Nothing played yet', 'Songs appear here after you have listened to half of one, or 30 seconds.')
      ) : view === 'imported' ? (
        <>
          <p className="my-3 text-sm text-muted">
            {plural(tracks.length, 'file')} stored on this device · {formatBytes(tracks.reduce((n, t) => n + t.fileSize, 0))}
          </p>
          <div className="mb-2 flex gap-3">{folderImportSupported && <ImportButton folder variant="soft" />}</div>
          {added.map((t) => (
            <div key={t.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-line text-sm">
              <span className="truncate">{t.fileName}</span><span className="shrink-0 text-muted">{formatBytes(t.fileSize)}</span>
            </div>
          ))}
        </>
      ) : !favouriteList.length ? (
        nothing('No favourites yet', 'Tap the heart on a song, album, artist or playlist.')
      ) : (
        <>
          {favIds('playlist').length > 0 && <Section title="Playlists"><div className="grid-cards">{playlists.filter((p) => favIds('playlist').includes(p.id)).map((p) => <PlaylistCard key={p.id} playlist={p} />)}</div></Section>}
          {favIds('album').length > 0 && <Section title="Albums"><div className="grid-cards">{albums.filter((a) => favIds('album').includes(a.id)).map((a) => <AlbumCard key={a.id} album={a} />)}</div></Section>}
          {favIds('artist').length > 0 && <Section title="Artists"><div className="grid-cards">{artists.filter((a) => favIds('artist').includes(a.id)).map((a) => <ArtistCard key={a.id} artist={a} />)}</div></Section>}
          {favIds('song').length > 0 && <Section title="Songs"><TrackList key="fav" tracks={tracksFor(favIds('song'), byId)} /></Section>}
        </>
      )}
    </>
  );
}
