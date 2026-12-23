/** All writes to library records live here so referential integrity is enforced in one place. */
import { db } from '../../database/db';
import type { EntityType, Playlist, Recent, Track } from '../../types';
import { uid } from '../../utils/ids';
import { albumId, artistId } from '../../utils/group';
import { deleteAudio } from './blobStore';

export const favKey = (type: EntityType, id: string) => `${type}:${id}`;

export async function toggleFavourite(type: EntityType, id: string): Promise<boolean> {
  const key = favKey(type, id);
  return db.transaction('rw', db.favourites, async () => {
    if (await db.favourites.get(key)) {
      await db.favourites.delete(key);
      return false;
    }
    await db.favourites.put({ id: key, entityType: type, entityId: id, createdAt: Date.now() });
    return true;
  });
}

export async function createPlaylist(name: string, trackIds: string[] = [], description = ''): Promise<string> {
  const now = Date.now();
  const playlist: Playlist = {
    id: uid(),
    name: name.trim() || 'Untitled playlist',
    description,
    artworkId: null,
    trackIds: [...new Set(trackIds)],
    createdAt: now,
    updatedAt: now,
  };
  await db.playlists.add(playlist);
  return playlist.id;
}

async function editPlaylist(id: string, change: (p: Playlist) => Partial<Playlist>): Promise<void> {
  await db.transaction('rw', db.playlists, async () => {
    const current = await db.playlists.get(id);
    if (current) await db.playlists.update(id, { ...change(current), updatedAt: Date.now() });
  });
}

export const updatePlaylist = (id: string, patch: Partial<Pick<Playlist, 'name' | 'description' | 'artworkId'>>) =>
  editPlaylist(id, () => patch);

export const addToPlaylist = (id: string, trackIds: string[]) =>
  editPlaylist(id, (p) => ({ trackIds: [...new Set([...p.trackIds, ...trackIds])] }));

export const removeFromPlaylist = (id: string, trackId: string) =>
  editPlaylist(id, (p) => ({ trackIds: p.trackIds.filter((t) => t !== trackId) }));

export const setPlaylistOrder = (id: string, trackIds: string[]) => editPlaylist(id, () => ({ trackIds }));

export async function deletePlaylist(id: string): Promise<void> {
  await db.transaction('rw', db.playlists, db.favourites, db.recents, db.artwork, db.tracks, async () => {
    await db.playlists.delete(id);
    await db.favourites.delete(favKey('playlist', id));
    await db.recents.delete(`playlist:${id}`);
    await pruneArtwork();
  });
}

/** Remove artwork nothing refers to. Call inside a transaction covering artwork, tracks and playlists. */
async function pruneArtwork(): Promise<void> {
  const used = new Set<string>();
  await db.tracks.each((t) => { if (t.artworkId) used.add(t.artworkId); });
  await db.playlists.each((p) => { if (p.artworkId) used.add(p.artworkId); });
  const unused = (await db.artwork.toCollection().primaryKeys()).filter((id) => !used.has(id));
  await db.artwork.bulkDelete(unused);
}

/** Drop favourites and history pointing at albums or artists that no longer have tracks. */
async function pruneDerived(): Promise<void> {
  const tracks = await db.tracks.toArray();
  const alive = {
    song: new Set(tracks.map((t) => t.id)),
    album: new Set(tracks.map(albumId)),
    artist: new Set(tracks.map(artistId)),
  };
  const dead = (r: { entityType: EntityType; entityId: string }) =>
    r.entityType !== 'playlist' && !alive[r.entityType].has(r.entityId);
  await db.favourites.filter(dead).delete();
  await db.recents.filter(dead).delete();
}

export async function deleteTracks(ids: string[]): Promise<void> {
  const tracks = (await db.tracks.bulkGet(ids)).filter((t): t is Track => !!t);
  const gone = new Set(tracks.map((t) => t.id));
  // Records first: a failure afterwards leaves an orphan file, never a broken library entry.
  await db.transaction('rw', [db.tracks, db.playlists, db.favourites, db.recents, db.artwork, db.pending], async () => {
    await db.pending.bulkPut(tracks.map((t) => ({ id: t.id, storageRef: t.storageRef })));
    await db.tracks.bulkDelete([...gone]);
    await db.playlists.toCollection().modify((p) => {
      p.trackIds = p.trackIds.filter((id) => !gone.has(id));
    });
    await pruneDerived();
    await pruneArtwork();
  });
  for (const t of tracks) {
    await deleteAudio(t.storageRef);
    await db.pending.delete(t.id);
  }
}

export type TrackEdit = Partial<
  Pick<Track, 'title' | 'artist' | 'album' | 'albumArtist' | 'genre' | 'year' | 'trackNo' | 'discNo' | 'artworkId' | 'lyrics'>
>;

export async function editTrack(id: string, patch: TrackEdit): Promise<void> {
  await db.transaction('rw', [db.tracks, db.playlists, db.favourites, db.recents, db.artwork], async () => {
    const before = await db.tracks.get(id);
    if (!before) return;
    await db.tracks.update(id, patch);
    const after = { ...before, ...patch };
    // Carry album/artist favourites across a rename.
    for (const [type, keyOf] of [['album', albumId], ['artist', artistId]] as const) {
      const fav = await db.favourites.get(favKey(type, keyOf(before)));
      if (fav && keyOf(before) !== keyOf(after)) {
        const entityId = keyOf(after);
        await db.favourites.put({ ...fav, id: favKey(type, entityId), entityId });
      }
    }
    await pruneDerived();
    await pruneArtwork();
  });
}

export async function recordRecent(entityType: Recent['entityType'], entityId: string): Promise<void> {
  await db.recents.put({ id: `${entityType}:${entityId}`, entityType, entityId, playedAt: Date.now() });
}

export async function recordPlay(trackId: string): Promise<void> {
  await db.transaction('rw', db.tracks, db.recents, async () => {
    const track = await db.tracks.get(trackId);
    if (!track) return;
    await db.tracks.update(trackId, { playCount: track.playCount + 1, lastPlayed: Date.now() });
    await recordRecent('song', trackId);
  });
}

/** Finish off imports or deletions that were interrupted (tab closed, crash). */
export async function recoverInterrupted(): Promise<void> {
  const run = async () => {
    for (const entry of await db.pending.toArray()) {
      if (!(await db.tracks.get(entry.id))) await deleteAudio(entry.storageRef);
      await db.pending.delete(entry.id);
    }
  };
  // The lock stops one tab from cleaning up another tab's running import.
  if (navigator.locks) await navigator.locks.request('wavemuse-import', { ifAvailable: true }, (l) => (l ? run() : undefined));
  else await run();
}

export async function clearLibrary(): Promise<void> {
  await deleteTracks((await db.tracks.toCollection().primaryKeys()) as string[]);
  await db.transaction('rw', db.playlists, db.favourites, db.recents, db.artwork, async () => {
    await Promise.all([db.playlists.clear(), db.favourites.clear(), db.recents.clear(), db.artwork.clear()]);
  });
}
