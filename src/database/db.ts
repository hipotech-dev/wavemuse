import Dexie, { type EntityTable } from 'dexie';
import type { Artwork, Favourite, Playlist, Recent, Track } from '../types';

export interface BlobRecord { id: string; blob: Blob }
export interface KeyValue { key: string; value: unknown }
/** Journal of imports in flight, so an interrupted one can be cleaned up. */
export interface PendingImport { id: string; storageRef: string }

export class WaveMuseDB extends Dexie {
  tracks!: EntityTable<Track, 'id'>;
  blobs!: EntityTable<BlobRecord, 'id'>;
  artwork!: EntityTable<Artwork, 'id'>;
  playlists!: EntityTable<Playlist, 'id'>;
  favourites!: EntityTable<Favourite, 'id'>;
  recents!: EntityTable<Recent, 'id'>;
  kv!: EntityTable<KeyValue, 'key'>;
  pending!: EntityTable<PendingImport, 'id'>;

  constructor(name = 'wavemuse') {
    super(name);
    // Never edit a released version. Add version(n + 1) with an upgrade() step.
    this.version(1).stores({
      tracks: 'id, contentHash, dateAdded, lastPlayed, artworkId',
      blobs: 'id',
      artwork: 'id',
      playlists: 'id, updatedAt',
      favourites: 'id, entityType',
      recents: 'id, playedAt',
      kv: 'key',
      pending: 'id',
    });
  }
}

export const db = new WaveMuseDB();

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value });
}
