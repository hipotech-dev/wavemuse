import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../database/db';
import * as repo from '../services/storage/repository';
import { readAudio } from '../services/storage/blobStore';
import { importFiles } from '../features/import/importer';
import { analyse } from '../services/metadata/parse';
import { fromFileName } from '../services/metadata/schema';
import { searchLibrary } from '../features/search/search';
import { similarTracks, SMART_LISTS } from '../features/library/smart';
import { albumId, groupAlbums, groupArtists } from '../utils/group';
import { track, wav } from './fixtures';

beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); });

const file = (name: string, data: Uint8Array) => new File([data as BlobPart], name, { type: 'audio/wav' });
const opts = { keepDuplicates: false };

describe('favourites and playlists', () => {
  it('never duplicates a favourite', async () => {
    await repo.toggleFavourite('song', 'a');
    await repo.toggleFavourite('song', 'a');
    await repo.toggleFavourite('song', 'a');
    expect(await db.favourites.count()).toBe(1);
  });

  it('creates, edits, reorders and deletes playlists', async () => {
    const id = await repo.createPlaylist('Mix', ['a', 'a', 'b']);
    await repo.addToPlaylist(id, ['b', 'c']);
    expect((await db.playlists.get(id))!.trackIds).toEqual(['a', 'b', 'c']);
    await repo.setPlaylistOrder(id, ['c', 'a', 'b']);
    await repo.removeFromPlaylist(id, 'a');
    await repo.updatePlaylist(id, { name: 'Renamed' });
    expect(await db.playlists.get(id)).toMatchObject({ name: 'Renamed', trackIds: ['c', 'b'] });
    await repo.toggleFavourite('playlist', id);
    await repo.deletePlaylist(id);
    expect(await db.playlists.count()).toBe(0);
    expect(await db.favourites.count()).toBe(0);
  });

  it('keeps references consistent when tracks are deleted', async () => {
    await db.tracks.bulkAdd([track('a'), track('b', { album: 'Other' })]);
    const id = await repo.createPlaylist('Mix', ['a', 'b']);
    await repo.toggleFavourite('song', 'a');
    await repo.toggleFavourite('album', albumId(track('a')));
    await repo.toggleFavourite('artist', 'artist');
    await repo.deleteTracks(['a']);
    expect((await db.playlists.get(id))!.trackIds).toEqual(['b']);
    expect((await db.favourites.toArray()).map((f) => f.entityType)).toEqual(['artist']);
  });

  it('moves an album favourite when the album is renamed', async () => {
    await db.tracks.add(track('a'));
    await repo.toggleFavourite('album', albumId(track('a')));
    await repo.editTrack('a', { album: 'New name' });
    expect((await db.favourites.toArray())[0]!.entityId).toBe(albumId(track('a', { album: 'New name' })));
  });
});

describe('metadata', () => {
  it('derives title, artist and number from file names', () => {
    expect(fromFileName('03 - Nina - Blue Sky.mp3')).toEqual({ trackNo: 3, artist: 'Nina', title: 'Blue Sky' });
    expect(fromFileName('my_song.m4a')).toEqual({ trackNo: null, artist: '', title: 'my song' });
    expect(fromFileName('99 Problems.mp3').title).toBe('99 Problems');
  });

  it('parses a real audio file and hashes its content', async () => {
    const result = await analyse(new Blob([wav(2) as BlobPart], { type: 'audio/wav' }));
    expect(result.tags.duration).toBeCloseTo(2, 1);
    expect(result.tags.sampleRate).toBe(8000);
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('import and persistence', () => {
  it('stores audio and metadata that survive reopening the database', async () => {
    const data = wav(1);
    const [result] = await importFiles([file('Ann - Dawn.wav', data)], opts);
    expect(result!.outcome).toBe('imported');
    db.close();
    await db.open();
    const saved = (await db.tracks.toArray())[0]!;
    expect(saved).toMatchObject({ title: 'Dawn', artist: 'Ann', fileSize: data.length });
    expect((await readAudio(saved.storageRef, saved.mimeType))).not.toBeNull();
    expect(await db.pending.count()).toBe(0);
  });

  it('detects duplicates by content and can keep them on request', async () => {
    const data = wav(1);
    const results = await importFiles([file('a.wav', data), file('b.wav', data)], opts);
    expect(results.map((r) => r.outcome)).toEqual(['imported', 'duplicate']);
    await importFiles([file('c.wav', data)], { keepDuplicates: true });
    expect(await db.tracks.count()).toBe(2);
  });

  it('rejects non-audio, empty and corrupt files with reasons', async () => {
    const results = await importFiles(
      [new File(['x'], 'notes.txt', { type: 'text/plain' }), file('empty.wav', new Uint8Array()), file('bad.wav', new Uint8Array(500))],
      opts,
    );
    expect(results.every((r) => r.outcome === 'failed' && r.reason)).toBe(true);
    expect(await db.tracks.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
  });

  it('restores evicted audio when the same file is imported again', async () => {
    const data = wav(1);
    await importFiles([file('a.wav', data)], opts);
    await db.blobs.clear();
    const [result] = await importFiles([file('a.wav', data)], opts);
    expect(result!.outcome).toBe('restored');
    expect(await db.blobs.count()).toBe(1);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const results = await importFiles([file('a.wav', wav(1, 300)), file('b.wav', wav(1, 500))], {
      ...opts, signal: controller.signal,
      onProgress: (p) => { if (p.done === 1) controller.abort(); },
    });
    expect(results).toHaveLength(1);
  });

  it('cleans up an interrupted import', async () => {
    await db.blobs.put({ id: 'orphan', blob: new Blob(['x']) });
    await db.pending.put({ id: 'orphan', storageRef: 'idb:orphan' });
    await repo.recoverInterrupted();
    expect(await db.blobs.count()).toBe(0);
  });
});

describe('search, grouping and smart lists', () => {
  const tracks = [
    track('1', { title: 'Café del Mar', artist: 'Energy', genre: 'Chill', album: 'Sun' }),
    track('2', { title: 'Marathon', artist: 'Runner', genre: 'Chill', album: 'Road', duration: 500, playCount: 3, lastPlayed: 5 }),
    track('3', { title: 'Sunrise', artist: 'Energy', album: 'Sun' }),
  ];
  const data = { tracks, albums: groupAlbums(tracks), artists: groupArtists(tracks), playlists: [] };

  it('matches partially, ignoring case and accents, best first', () => {
    expect(searchLibrary('CAFE', data).songs[0]!.id).toBe('1');
    expect(searchLibrary('mar', data).songs.map((t) => t.id)).toEqual(['2', '1']);
    expect(searchLibrary('energy sunrise', data).songs[0]!.id).toBe('3');
    expect(searchLibrary('zzz', data).songs).toEqual([]);
  });

  it('groups albums and artists', () => {
    expect(data.albums).toHaveLength(2);
    expect(data.artists.find((a) => a.name === 'Energy')!.trackIds).toEqual(['1', '3']);
  });

  it('builds smart lists and similar songs from real data only', () => {
    expect(SMART_LISTS.find((l) => l.id === 'most-played')!.pick(tracks).map((t) => t.id)).toEqual(['2']);
    expect(SMART_LISTS.find((l) => l.id === 'long-listening')!.pick(tracks).map((t) => t.id)).toEqual(['2']);
    expect(similarTracks(tracks[0]!, tracks).map((t) => t.id)).toEqual(['3', '2']);
  });
});
