import type { Album, Artist, Playlist, Track } from '../../types';

export const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Higher is better; 0 means no match. */
function score(query: string, words: string[], value: string): number {
  const v = fold(value);
  if (!v) return 0;
  if (v === query) return 100;
  if (v.startsWith(query)) return 80;
  if (v.includes(` ${query}`)) return 65;
  if (v.includes(query)) return 50;
  return words.length > 1 && words.every((w) => v.includes(w)) ? 30 : 0;
}

function rank<T>(items: T[], query: string, fields: (item: T) => [string, number][]): T[] {
  const q = fold(query).trim();
  if (!q) return [];
  const words = q.split(/\s+/);
  return items
    .map((item) => {
      const list = fields(item);
      let best = Math.max(0, ...list.map(([value, weight]) => score(q, words, value) * weight));
      // Words spread across fields, e.g. "artist title".
      if (!best && words.length > 1) {
        const all = fold(list.map(([v]) => v).join(' '));
        if (words.every((w) => all.includes(w))) best = 10;
      }
      return { item, best };
    })
    .filter((r) => r.best > 0)
    .sort((a, b) => b.best - a.best)
    .map((r) => r.item);
}

export function searchLibrary(
  query: string,
  data: { tracks: Track[]; albums: Album[]; artists: Artist[]; playlists: Playlist[] },
) {
  return {
    songs: rank(data.tracks, query, (t) => [
      [t.title, 1], [t.artist, 0.8], [t.album, 0.6], [t.albumArtist, 0.5], [t.genre, 0.4],
      [t.year ? String(t.year) : '', 0.3], [t.fileName, 0.3],
    ]),
    albums: rank(data.albums, query, (a) => [[a.title, 1], [a.artist, 0.6]]),
    artists: rank(data.artists, query, (a) => [[a.name, 1]]),
    playlists: rank(data.playlists, query, (p) => [[p.name, 1], [p.description, 0.5]]),
  };
}
