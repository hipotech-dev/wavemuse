/** Albums, artists and genres are derived from tracks, so they can never go stale or dangle. */
import type { Album, Artist, Track } from '../types';

const norm = (s: string) => s.normalize('NFC').trim().toLowerCase();

export const albumId = (t: Pick<Track, 'album' | 'albumArtist' | 'artist'>) =>
  `${norm(t.albumArtist || t.artist)}\u001f${norm(t.album)}`;
export const artistId = (t: Pick<Track, 'artist'>) => norm(t.artist);

export const byDiscTrack = (a: Track, b: Track) =>
  (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 9999) - (b.trackNo ?? 9999) || a.title.localeCompare(b.title);

export function groupAlbums(tracks: Track[]): Album[] {
  const groups = new Map<string, Track[]>();
  for (const t of tracks) {
    const id = albumId(t);
    const list = groups.get(id);
    if (list) list.push(t);
    else groups.set(id, [t]);
  }
  return [...groups]
    .map(([id, list]) => {
      list.sort(byDiscTrack);
      const first = list[0]!;
      return {
        id,
        title: first.album,
        artist: first.albumArtist || first.artist,
        artworkId: list.find((t) => t.artworkId)?.artworkId ?? null,
        year: list.find((t) => t.year)?.year ?? null,
        trackIds: list.map((t) => t.id),
        duration: list.reduce((sum, t) => sum + t.duration, 0),
        dateAdded: Math.max(...list.map((t) => t.dateAdded)),
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function groupArtists(tracks: Track[]): Artist[] {
  const map = new Map<string, Artist>();
  const seen = new Set<string>();
  for (const t of tracks) {
    const id = artistId(t);
    let artist = map.get(id);
    if (!artist) {
      artist = { id, name: t.artist, artworkId: null, albumIds: [], trackIds: [] };
      map.set(id, artist);
    }
    artist.artworkId ??= t.artworkId;
    artist.trackIds.push(t.id);
    const album = albumId(t);
    const pair = `${id}\u001e${album}`;
    if (!seen.has(pair)) { seen.add(pair); artist.albumIds.push(album); }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function groupGenres(tracks: Track[]): { name: string; trackIds: string[] }[] {
  const map = new Map<string, { name: string; trackIds: string[] }>();
  for (const t of tracks) {
    if (!t.genre) continue;
    const key = norm(t.genre);
    const entry = map.get(key) ?? { name: t.genre, trackIds: [] };
    entry.trackIds.push(t.id);
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
