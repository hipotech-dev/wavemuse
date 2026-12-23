/** In-memory mirror of the library, kept current by Dexie live queries (metadata only, never audio). */
import { liveQuery } from 'dexie';
import { create } from 'zustand';
import { db } from '../database/db';
import type { Album, Artist, Favourite, Playlist, Recent, Track } from '../types';
import { groupAlbums, groupArtists, groupGenres } from '../utils/group';

interface LibraryStore {
  ready: boolean;
  error: string | null;
  tracks: Track[];
  byId: Map<string, Track>;
  albums: Album[];
  artists: Artist[];
  genres: { name: string; trackIds: string[] }[];
  playlists: Playlist[];
  favourites: Set<string>;
  favouriteList: Favourite[];
  recents: Recent[];
}

export const useLibrary = create<LibraryStore>(() => ({
  ready: false, error: null, tracks: [], byId: new Map(), albums: [], artists: [], genres: [],
  playlists: [], favourites: new Set(), favouriteList: [], recents: [],
}));

let started = false;

export function startLibrary(): void {
  if (started) return;
  started = true;
  const fail = () => useLibrary.setState({ ready: true, error: 'The library database could not be opened.' });
  liveQuery(() => db.tracks.toArray()).subscribe({
    next: (tracks) =>
      useLibrary.setState({
        ready: true, error: null, tracks,
        byId: new Map(tracks.map((t) => [t.id, t])),
        albums: groupAlbums(tracks), artists: groupArtists(tracks), genres: groupGenres(tracks),
      }),
    error: fail,
  });
  liveQuery(() => db.playlists.orderBy('updatedAt').reverse().toArray()).subscribe({
    next: (playlists) => useLibrary.setState({ playlists }), error: fail,
  });
  liveQuery(() => db.favourites.toArray()).subscribe({
    next: (list) =>
      useLibrary.setState({
        favouriteList: list.sort((a, b) => b.createdAt - a.createdAt),
        favourites: new Set(list.map((f) => f.id)),
      }),
    error: fail,
  });
  liveQuery(() => db.recents.orderBy('playedAt').reverse().limit(100).toArray()).subscribe({
    next: (recents) => useLibrary.setState({ recents }), error: fail,
  });
}

export function tracksFor(ids: string[], byId: Map<string, Track>): Track[] {
  return ids.map((id) => byId.get(id)).filter((t): t is Track => !!t);
}
