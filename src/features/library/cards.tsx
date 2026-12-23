import type { ReactNode } from 'react';
import type { Album, Artist, Playlist, Track } from '../../types';
import { engine } from '../../services/audio';
import { useLibrary, tracksFor } from '../../stores/library';
import { plural } from '../../utils/format';
import { Artwork, Collage } from '../../components/Artwork';
import { Card, FavButton } from '../../components/ui';

export const albumPath = (id: string) => `/album/${encodeURIComponent(id)}`;
export const artistPath = (id: string) => `/artist/${encodeURIComponent(id)}`;

/** A card with its favourite toggle layered on the artwork. */
function WithFav({ fav, children }: { fav: ReactNode; children: ReactNode }) {
  return <div className="relative">{children}<div className="card-fav">{fav}</div></div>;
}

export function AlbumCard({ album }: { album: Album }) {
  return (
    <WithFav fav={<FavButton type="album" id={album.id} name={album.title} />}>
      <Card to={albumPath(album.id)} art={<Artwork id={album.artworkId} className="aspect-square w-full" />}
        title={album.title} subtitle={album.artist} />
    </WithFav>
  );
}

export function ArtistCard({ artist }: { artist: Artist }) {
  return (
    <WithFav fav={<FavButton type="artist" id={artist.id} name={artist.name} />}>
      <Card to={artistPath(artist.id)} art={<Artwork id={artist.artworkId} round className="aspect-square w-full" />}
        title={artist.name} subtitle={plural(artist.trackIds.length, 'song')} />
    </WithFav>
  );
}

export function PlaylistArt({ playlist, className = 'aspect-square w-full' }: { playlist: Playlist; className?: string }) {
  const byId = useLibrary((s) => s.byId);
  return <Collage custom={playlist.artworkId} artworkIds={tracksFor(playlist.trackIds, byId).map((t) => t.artworkId)} className={className} />;
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  return (
    <WithFav fav={<FavButton type="playlist" id={playlist.id} name={playlist.name} />}>
      <Card to={`/playlist/${playlist.id}`} art={<PlaylistArt playlist={playlist} />}
        title={playlist.name} subtitle={plural(playlist.trackIds.length, 'song')} />
    </WithFav>
  );
}

export function TrackCard({ track, queue }: { track: Track; queue: Track[] }) {
  return (
    <WithFav fav={<FavButton type="song" id={track.id} name={track.title} />}>
      <Card art={<Artwork id={track.artworkId} className="aspect-square w-full" />} title={track.title} subtitle={track.artist}
        onClick={() => void engine.playTracks(queue.map((t) => t.id), queue.findIndex((t) => t.id === track.id))} />
    </WithFav>
  );
}
