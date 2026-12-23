import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLibrary, tracksFor } from '../../stores/library';
import { formatDuration, plural } from '../../utils/format';
import { Artwork } from '../../components/Artwork';
import { TrackList } from '../../components/TrackList';
import { EmptyState, FavButton, PageHeader, Section, Skeleton } from '../../components/ui';
import { AlbumCard, artistPath } from './cards';
import { SMART_LISTS } from './smart';
import { artistId } from '../../utils/group';

const Missing = () => (
  <>
    <PageHeader title="Not found" back />
    <EmptyState title="This is no longer in your library" text="It may have been renamed or deleted.">
      <Link className="btn btn-primary" to="/library">Open library</Link>
    </EmptyState>
  </>
);

function Hero({ art, title, meta, fav }: { art: ReactNode; title: string; meta: ReactNode; fav?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 pb-3 text-center sm:flex-row sm:text-left">
      {art}
      <div className="min-w-0">
        <h2 className="text-2xl font-bold break-words">{title}</h2>
        <p className="mt-1 text-sm text-muted">{meta}</p>
        {fav}
      </div>
    </div>
  );
}

export function AlbumPage() {
  const id = useParams().id!;
  const { ready, albums, byId } = useLibrary();
  if (!ready) return <Skeleton />;
  const album = albums.find((a) => a.id === id);
  if (!album) return <Missing />;
  const tracks = tracksFor(album.trackIds, byId);
  return (
    <>
      <PageHeader title="Album" back />
      <Hero
        art={<Artwork id={album.artworkId} size="full" className="h-52 w-52 shrink-0" />}
        title={album.title}
        meta={<><Link className="text-accent" to={artistPath(artistId({ artist: tracks[0]!.artist }))}>{album.artist}</Link>
          {album.year ? ` · ${album.year}` : ''} · {plural(tracks.length, 'song')} · {formatDuration(album.duration)}</>}
        fav={<FavButton type="album" id={album.id} name={album.title} />}
      />
      <TrackList key={album.id} tracks={tracks} context={{ type: 'album', id: album.id }} />
    </>
  );
}

export function ArtistPage() {
  const id = useParams().id!;
  const { ready, artists, albums, byId } = useLibrary();
  if (!ready) return <Skeleton />;
  const artist = artists.find((a) => a.id === id);
  if (!artist) return <Missing />;
  const tracks = tracksFor(artist.trackIds, byId).sort((a, b) => a.album.localeCompare(b.album) || (a.trackNo ?? 0) - (b.trackNo ?? 0));
  const theirs = albums.filter((a) => artist.albumIds.includes(a.id));
  return (
    <>
      <PageHeader title="Artist" back />
      <Hero art={<Artwork id={artist.artworkId} size="full" round className="h-44 w-44 shrink-0" />} title={artist.name}
        meta={`${plural(theirs.length, 'album')} · ${plural(tracks.length, 'song')}`}
        fav={<FavButton type="artist" id={artist.id} name={artist.name} />} />
      <Section title="Albums"><div className="grid-cards">{theirs.map((a) => <AlbumCard key={a.id} album={a} />)}</div></Section>
      <Section title="Songs"><TrackList key={artist.id} tracks={tracks} context={{ type: 'artist', id: artist.id }} /></Section>
    </>
  );
}

export function GenrePage() {
  const name = useParams().name!;
  const { ready, genres, byId } = useLibrary();
  if (!ready) return <Skeleton />;
  const genre = genres.find((g) => g.name === name);
  if (!genre) return <Missing />;
  return (
    <>
      <PageHeader title={genre.name} back />
      <p className="text-sm text-muted">{plural(genre.trackIds.length, 'song')}</p>
      <TrackList key={name} tracks={tracksFor(genre.trackIds, byId)} />
    </>
  );
}

export function SmartPage() {
  const id = useParams().id!;
  const { ready, tracks } = useLibrary();
  if (!ready) return <Skeleton />;
  const list = SMART_LISTS.find((l) => l.id === id);
  if (!list) return <Missing />;
  const picked = list.pick(tracks);
  return (
    <>
      <PageHeader title={list.name} back />
      <p className="text-sm text-muted">{list.description} · {plural(picked.length, 'song')}</p>
      {picked.length ? <TrackList key={id} tracks={picked} />
        : <EmptyState title="Nothing here yet" text="This list fills in from your own listening and imports." />}
    </>
  );
}
