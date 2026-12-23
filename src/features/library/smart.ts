/** Smart lists computed only from data on this device. */
import type { Track } from '../../types';

export interface SmartList { id: string; name: string; description: string; pick(tracks: Track[]): Track[] }

export const LONG_TRACK_SECONDS = 7 * 60;

export const SMART_LISTS: SmartList[] = [
  { id: 'recently-added', name: 'Recently added', description: 'Your newest imports',
    pick: (t) => [...t].sort((a, b) => b.dateAdded - a.dateAdded).slice(0, 100) },
  { id: 'most-played', name: 'Most played', description: 'The songs you return to',
    pick: (t) => t.filter((x) => x.playCount > 0).sort((a, b) => b.playCount - a.playCount).slice(0, 100) },
  { id: 'recently-played', name: 'Recently played', description: 'Back where you were',
    pick: (t) => t.filter((x) => x.lastPlayed).sort((a, b) => b.lastPlayed! - a.lastPlayed!).slice(0, 100) },
  { id: 'rediscover', name: 'Rediscover', description: 'Least recently played, unheard first',
    pick: (t) => [...t].sort((a, b) => (a.lastPlayed ?? 0) - (b.lastPlayed ?? 0) || a.dateAdded - b.dateAdded).slice(0, 100) },
  { id: 'long-listening', name: 'Long listening', description: 'Tracks over seven minutes',
    pick: (t) => t.filter((x) => x.duration >= LONG_TRACK_SECONDS).sort((a, b) => b.duration - a.duration) },
];

export function similarTracks(seed: Track, tracks: Track[], limit = 25): Track[] {
  return tracks
    .filter((t) => t.id !== seed.id)
    .map((t) => {
      let s = 0;
      if (t.artist === seed.artist) s += 5;
      if (t.album === seed.album && t.album !== 'Unknown album') s += 3;
      if (seed.genre && t.genre === seed.genre) s += 4;
      if (seed.year && t.year && Math.abs(t.year - seed.year) <= 3) s += 1;
      return { t, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.t.playCount - a.t.playCount)
    .slice(0, limit)
    .map((x) => x.t);
}
