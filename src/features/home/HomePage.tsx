import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Disc3, ListMusic, Music2, Play, RotateCcw, Settings, Users } from 'lucide-react';
import type { EntityType } from '../../types';
import { engine, usePlayer } from '../../services/audio';
import { useLibrary, tracksFor } from '../../stores/library';
import { useUi } from '../../stores/ui';
import { greeting } from '../../utils/format';
import { Artwork } from '../../components/Artwork';
import { Logo } from '../../components/Logo';
import { Button, EmptyState, Section, Skeleton } from '../../components/ui';
import { ImportButton } from '../import/ImportUI';
import { AlbumCard, ArtistCard, PlaylistCard, TrackCard } from '../library/cards';

const Shelf = ({ children }: { children: ReactNode }) => <div className="shelf shelf-scroll">{children}</div>;

export function HomePage() {
  const { ready, tracks, byId, albums, artists, playlists, recents, favouriteList } = useLibrary();
  const currentTrack = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.status === 'playing');
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const refresh = () => setHour(new Date().getHours());
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  // Sorting a large library on every player change would be wasted work.
  const added = useMemo(() => [...tracks].sort((a, b) => b.dateAdded - a.dateAdded).slice(0, 12), [tracks]);
  const addedAlbums = useMemo(() => [...albums].sort((a, b) => b.dateAdded - a.dateAdded).slice(0, 8), [albums]);

  const resolve = (type: EntityType, id: string) => {
    if (type === 'album') { const a = albums.find((x) => x.id === id); return a && <AlbumCard key={`al-${id}`} album={a} />; }
    if (type === 'artist') { const a = artists.find((x) => x.id === id); return a && <ArtistCard key={`ar-${id}`} artist={a} />; }
    if (type === 'playlist') { const p = playlists.find((x) => x.id === id); return p && <PlaylistCard key={`pl-${id}`} playlist={p} />; }
    return null;
  };
  const recentTracks = tracksFor(recents.filter((r) => r.entityType === 'song').map((r) => r.entityId), byId).slice(0, 12);
  const recentOf = (type: EntityType) => recents.filter((r) => r.entityType === type).slice(0, 8).map((r) => resolve(type, r.entityId)).filter(Boolean);
  const recentAlbums = recentOf('album');
  const recentPlaylists = recentOf('playlist');
  const favSongs = tracksFor(favouriteList.filter((f) => f.entityType === 'song').map((f) => f.entityId), byId);
  const favOther = favouriteList.filter((f) => f.entityType !== 'song').map((f) => resolve(f.entityType, f.entityId)).filter(Boolean);

  return (
    <>
      <header className="page-header">
        <div className="flex items-center gap-3">
          <Logo className="h-9 w-9" />
          <div className="flex-1">
            <p className="text-xs font-bold tracking-[0.25em] text-muted">WAVEMUSE</p>
            <h1 className="text-2xl font-bold tracking-tight">{greeting(hour)}</h1>
          </div>
          <Link to="/settings" className="icon-btn" aria-label="Settings"><Settings /></Link>
        </div>
      </header>

      {!ready ? <Skeleton /> : !tracks.length ? (
        <EmptyState title="Your library is waiting" text="Add music from this device or your Files app. It stays here, and plays without a connection.">
          <ImportButton />
        </EmptyState>
      ) : (
        <>
          {currentTrack && (
            <Section title="Continue listening">
              <button type="button" className="hero" onClick={() => (playing ? useUi.getState().setPlayerOpen(true) : void engine.resume())}>
                <Artwork id={currentTrack.artworkId} className="h-20 w-20 shrink-0" />
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-lg font-semibold">{currentTrack.title}</span>
                  <span className="block truncate text-sm text-muted">{currentTrack.artist}</span>
                  <span className="text-xs font-medium text-accent">{playing ? 'Playing now' : 'Resume'}</span>
                </span>
                <span className="play-dot"><Play className="h-5 w-5 fill-current" /></span>
              </button>
              <Button className="mt-2" onClick={() => void engine.restart()}>
                <RotateCcw className="h-4 w-4" /> Start over
              </Button>
              {recentPlaylists.length > 0 && <Shelf>{recentPlaylists}</Shelf>}
            </Section>
          )}

          {(recentTracks.length > 0 || recentAlbums.length > 0) && (
            <Section title="Recently played" to="/library?view=played">
              <Shelf>
                {recentTracks.map((t) => <TrackCard key={t.id} track={t} queue={recentTracks} />)}
                {recentAlbums}
                {!currentTrack && recentPlaylists}
              </Shelf>
            </Section>
          )}

          {(favSongs.length > 0 || favOther.length > 0) && (
            <Section title="Your favourites" to="/library?view=favourites">
              <Shelf>
                {favSongs.slice(0, 12).map((t) => <TrackCard key={t.id} track={t} queue={favSongs} />)}
                {favOther}
              </Shelf>
            </Section>
          )}

          <Section title="Recently added" to="/library?view=added">
            <Shelf>{added.map((t) => <TrackCard key={t.id} track={t} queue={added} />)}</Shelf>
            <Shelf>{addedAlbums.map((a) => <AlbumCard key={a.id} album={a} />)}</Shelf>
          </Section>

          <Section title="Your collection">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([
                ['/library?view=songs', Music2, 'Songs', tracks.length],
                ['/library?view=albums', Disc3, 'Albums', albums.length],
                ['/library?view=artists', Users, 'Artists', artists.length],
                ['/playlists', ListMusic, 'Playlists', playlists.length],
              ] as const).map(([to, Icon, label, count]) => (
                <Link key={label} to={to} className="tile">
                  <Icon className="h-5 w-5 text-accent" />
                  <span className="mt-3 text-2xl font-bold tabular-nums" data-testid={`stat-${label}`}>{count.toLocaleString()}</span>
                  <span className="text-sm text-muted">{label}</span>
                </Link>
              ))}
            </div>
          </Section>
        </>
      )}
    </>
  );
}
