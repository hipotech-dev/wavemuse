import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, kvSet } from '../database/db';
import { createBackup, openBackup, restoreBackup } from '../services/storage/backup';
import { readAudio } from '../services/storage/blobStore';
import * as repo from '../services/storage/repository';
import { sessionStore } from '../services/audio/session';
import { createQueue } from '../services/audio/queue';
import { restorable } from '../stores/settings';
import { track } from './fixtures';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  sessionStore.reset();
});

async function addSong(id: string, bytes = `audio-${id}`) {
  await db.blobs.put({ id, blob: new Blob([bytes], { type: 'audio/mpeg' }) });
  await db.tracks.add(track(id, { contentHash: '', fileSize: bytes.length, artworkId: 'art' }));
}
async function library() {
  await db.artwork.put({ id: 'art', color: '1 2 3', full: new Blob(['FULL'], { type: 'image/jpeg' }), thumb: new Blob(['t'], { type: 'image/jpeg' }) });
  await addSong('a');
  await addSong('b');
  const list = await repo.createPlaylist('Mix', ['b', 'a']);
  await repo.toggleFavourite('song', 'a');
  await kvSet('settings', { accent: 'jade', onboarded: true, unknown: 1 });
  return list;
}
const wipe = () => Promise.all(db.tables.map((t) => t.clear()));

describe('full library backup', () => {
  it('round-trips audio, artwork, playlists, favourites and preferences', async () => {
    const list = await library();
    const { blob, songs, missing } = await createBackup();
    expect([songs, missing]).toEqual([2, []]);
    await wipe();
    const result = await restoreBackup(await openBackup(blob));
    expect(result).toMatchObject({ added: 2, kept: 0, playlists: 1 });
    const a = (await db.tracks.get('a'))!;
    expect(await (await readAudio(a.storageRef, a.mimeType))!.text()).toBe('audio-a');
    expect(await (await db.artwork.get('art'))!.full.text()).toBe('FULL');
    expect((await db.playlists.get(list))!.trackIds).toEqual(['b', 'a']);
    expect(await db.favourites.count()).toBe(1);
    expect(restorable(result.preferences!)).toEqual({ accent: 'jade' });
    expect(await db.pending.count()).toBe(0);
  });

  it('only adds to an existing library, and is safe to run twice', async () => {
    const list = await library();
    const { blob } = await createBackup();
    await db.playlists.update(list, { name: 'Changed since' });
    await db.tracks.update('a', { title: 'Edited since' });
    const result = await restoreBackup(await openBackup(blob));
    expect(result).toMatchObject({ added: 0, kept: 2, preferences: null });
    expect((await db.tracks.get('a'))!.title).toBe('Edited since');
    expect((await db.playlists.toArray()).map((p) => p.name).sort()).toEqual(['Changed since', 'Mix (restored)']);
    expect((await restoreBackup(await openBackup(blob))).playlists).toBe(0);
  });

  it('repairs a song whose audio was evicted', async () => {
    await library();
    const { blob } = await createBackup();
    await db.blobs.delete('a');
    expect((await restoreBackup(await openBackup(blob))).repaired).toBe(1);
    expect(await db.blobs.get('a')).toBeDefined();
  });

  it('does not overwrite a different song that happens to have the same id', async () => {
    await library();
    const { blob } = await createBackup();
    await wipe();
    await addSong('a', 'something else entirely');
    await restoreBackup(await openBackup(blob));
    expect(await (await db.blobs.get('a'))!.blob.text()).toBe('something else entirely');
    expect(await db.tracks.count()).toBe(3);
  });

  it('refuses damaged, truncated and foreign files before writing anything', async () => {
    await library();
    const { blob } = await createBackup();
    await wipe();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const flipped = bytes.slice();
    flipped[flipped.length - 1]! ^= 1;
    await expect(openBackup(new Blob([flipped]))).rejects.toThrow(/does not match/);
    await expect(openBackup(blob.slice(0, blob.size - 3))).rejects.toThrow(/incomplete/);
    await expect(openBackup(new Blob(['{"not":"a backup", "padding": "................................"}']))).rejects.toThrow(/not a WaveMuse/);
    const header = bytes.slice();
    header[60]! ^= 1;
    await expect(openBackup(new Blob([header]))).rejects.toThrow(/damaged/);
    expect(await db.tracks.count()).toBe(0);
  });

  it('leaves out, and names, songs with no audio', async () => {
    await library();
    await db.blobs.delete('b');
    const { songs, missing } = await createBackup();
    expect([songs, missing]).toEqual([1, ['Title b']]);
  });
});

describe('found in review', () => {
  it('backs up the rest when one file cannot be read', async () => {
    await library();
    const real = db.blobs.get.bind(db.blobs);
    const spy = vi.spyOn(db.blobs, 'get').mockImplementation(((key: string) =>
      key === 'a' ? Promise.reject(new Error('NotReadableError')) : real(key)) as typeof db.blobs.get);
    const { songs, missing } = await createBackup();
    spy.mockRestore();
    expect([songs, missing]).toEqual([1, ['Title a']]);
  });

  it('matches kept duplicates to their own records', async () => {
    await library();
    await db.tracks.update('a', { contentHash: 'f'.repeat(64) });
    await db.tracks.update('b', { contentHash: 'f'.repeat(64) });
    const { blob } = await createBackup();
    expect(await restoreBackup(await openBackup(blob))).toMatchObject({ added: 0, kept: 2, playlists: 0 });
    expect(await db.favourites.count()).toBe(1);
    await db.blobs.delete('a');
    expect(await restoreBackup(await openBackup(blob))).toMatchObject({ repaired: 1, kept: 1 });
  });

  it('keeps artwork when something else is deleted during the restore', async () => {
    await library();
    const { blob } = await createBackup();
    await wipe();
    await restoreBackup(await openBackup(blob), (done) => { if (done === 1) void repo.deletePlaylist('none'); });
    expect(await db.artwork.get('art')).toBeDefined();
  });

  it('adds no second copy of a playlist that already has the songs', async () => {
    const list = await library();
    await db.playlists.update(list, { name: 'Mix (restored)' });
    const { blob } = await createBackup();
    expect((await restoreBackup(await openBackup(blob))).playlists).toBe(0);
    await db.blobs.delete('b');
    const partial = await createBackup();
    await db.blobs.put({ id: 'b', blob: new Blob(['audio-b']) });
    expect((await restoreBackup(await openBackup(partial.blob))).playlists).toBe(0);
  });
});

describe('stored session', () => {
  const session = () => ({ queue: createQueue(['a', 'b'], 0, false), position: 5, repeat: 'off' as const, rate: 1, volume: 1, context: null });
  const flush = () => new Promise((r) => setTimeout(r, 20));

  it('saves the position on its own without rewriting the queue', async () => {
    const s = session();
    sessionStore.save(s);
    await flush();
    sessionStore.save({ ...s, position: 90 });
    await flush();
    expect((await db.kv.get('session'))!.value).toMatchObject({ position: 5 });
    expect((await sessionStore.load())!.position).toBe(90);
  });

  it('still reads a session written by the previous release', async () => {
    await kvSet('session', session());
    expect((await sessionStore.load())!.position).toBe(5);
  });
});
