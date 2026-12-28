/**
 * Full-library backup: one file holding the audio, artwork and records.
 *
 *   "WMUSEBK1" | header length (uint32 LE) | SHA-256 of header (32 bytes) | header JSON | file bytes
 *
 * The file is assembled from Blob references and read back in slices, so no more than one song is
 * held in memory at a time. Restoring only adds: nothing already in the library is replaced.
 */
import { z } from 'zod';
import { db, kvGet } from '../../database/db';
import type { Artwork, Playlist, Track } from '../../types';
import { uid } from '../../utils/ids';
import { preferredStore, readAudio, deleteAudio } from './blobStore';
import { favKey } from './repository';

const MAGIC = 'WMUSEBK1';
const PREFIX = MAGIC.length + 4 + 32;
const VERSION = 1;
const MAX_HEADER = 64 * 1024 * 1024;

export class BackupError extends Error {}

export type Progress = (done: number, total: number) => void;

const part = z.object({
  offset: z.number().int().nonnegative(),
  size: z.number().int().positive(),
  type: z.string().max(100),
  sha256: z.string().regex(/^([0-9a-f]{64})?$/),
});
type Part = z.infer<typeof part>;

const id = z.string().min(1).max(200);
const text = z.string().max(20_000);
const num = z.number().nullable();
const trackRecord = z.object({
  id, title: text, artist: text, album: text, albumArtist: text, trackNo: num, discNo: num, genre: text,
  year: num, duration: z.number().nonnegative(), fileName: text, mimeType: z.string().max(100),
  fileSize: z.number().nonnegative(), contentHash: z.string().max(64), artworkId: id.nullable(), lyrics: text,
  codec: text, bitrate: num, sampleRate: num, lossless: z.boolean(), dateAdded: z.number(),
  lastPlayed: num, playCount: z.number().int().nonnegative(),
});

const headerSchema = z.object({
  format: z.literal('wavemuse-backup'),
  version: z.number().int().positive(),
  createdAt: z.number(),
  tracks: z.array(trackRecord.extend({ audio: part })),
  artwork: z.array(z.object({ id, color: z.string().max(40), full: part, thumb: part })),
  playlists: z.array(z.object({
    id, name: text, description: text, artworkId: id.nullable(), trackIds: z.array(id),
    createdAt: z.number(), updatedAt: z.number(),
  })),
  favourites: z.array(z.object({
    id: z.string().max(1000), entityType: z.enum(['song', 'album', 'artist', 'playlist']),
    entityId: z.string().max(1000), createdAt: z.number(),
  })),
  recents: z.array(z.object({
    id: z.string().max(1000), entityType: z.enum(['song', 'album', 'artist', 'playlist']),
    entityId: z.string().max(1000), playedAt: z.number(),
  })),
  preferences: z.record(z.string(), z.unknown()),
});
export type BackupHeader = z.infer<typeof headerSchema>;

async function digest(data: ArrayBuffer): Promise<Uint8Array | null> {
  if (!globalThis.crypto?.subtle) return null;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}
const hex = (bytes: Uint8Array | null) => (bytes ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') : '');

export async function createBackup(onProgress?: Progress): Promise<{ blob: Blob; songs: number; missing: string[] }> {
  const [tracks, artwork, playlists, favourites, recents, preferences] = await Promise.all([
    db.tracks.toArray(), db.artwork.toArray(), db.playlists.toArray(), db.favourites.toArray(),
    db.recents.toArray(), kvGet<Record<string, unknown>>('settings'),
  ]);
  const body: Blob[] = [];
  let offset = 0;
  const add = async (blob: Blob, type: string): Promise<Part> => {
    const entry = { offset, size: blob.size, type, sha256: hex(await digest(await blob.arrayBuffer())) };
    body.push(blob);
    offset += blob.size;
    return entry;
  };

  const header: BackupHeader = {
    format: 'wavemuse-backup', version: VERSION, createdAt: Date.now(),
    tracks: [], artwork: [], playlists, favourites, recents, preferences: preferences ?? {},
  };
  const missing: string[] = [];
  for (const [i, { storageRef, ...track }] of tracks.entries()) {
    onProgress?.(i, tracks.length);
    // One unreadable file must not stop everything else from being backed up.
    try {
      const audio = await readAudio(storageRef, track.mimeType);
      if (!audio?.size) { missing.push(track.title); continue; }
      header.tracks.push({ ...track, audio: await add(audio, track.mimeType) });
    } catch {
      missing.push(track.title);
    }
  }
  for (const a of artwork) {
    try {
      header.artwork.push({ id: a.id, color: a.color, full: await add(a.full, a.full.type), thumb: await add(a.thumb, a.thumb.type) });
    } catch { /* a cover that cannot be read is left out */ }
  }
  onProgress?.(tracks.length, tracks.length);

  const json = new TextEncoder().encode(JSON.stringify(header));
  const prefix = new Uint8Array(PREFIX);
  prefix.set(new TextEncoder().encode(MAGIC));
  new DataView(prefix.buffer).setUint32(MAGIC.length, json.length, true);
  const sum = await digest(json.buffer as ArrayBuffer);
  if (sum) prefix.set(sum, MAGIC.length + 4);
  return { blob: new Blob([prefix, json, ...body], { type: 'application/octet-stream' }), songs: header.tracks.length, missing };
}

interface Opened { header: BackupHeader; dataStart: number; file: Blob }

const slice = (b: Opened, p: Part) => b.file.slice(b.dataStart + p.offset, b.dataStart + p.offset + p.size, p.type);
const partsOf = (h: BackupHeader) => [...h.tracks.map((t) => t.audio), ...h.artwork.flatMap((a) => [a.full, a.thumb])];

/** Check the whole archive before anything is written. */
export async function openBackup(file: Blob, onProgress?: Progress): Promise<Opened> {
  const bad = (why: string) => new BackupError(why);
  if (file.size < PREFIX) throw bad('This is not a WaveMuse backup.');
  const prefix = new Uint8Array(await file.slice(0, PREFIX).arrayBuffer());
  if (new TextDecoder().decode(prefix.slice(0, MAGIC.length)) !== MAGIC) throw bad('This is not a WaveMuse backup.');
  const length = new DataView(prefix.buffer).getUint32(MAGIC.length, true);
  if (length > MAX_HEADER || PREFIX + length > file.size) throw bad('The backup is incomplete or damaged.');
  const json = await file.slice(PREFIX, PREFIX + length).arrayBuffer();
  const expected = hex(prefix.slice(MAGIC.length + 4));
  const actual = hex(await digest(json));
  // Either side can be blank where the browser offers no hashing (plain http).
  if (actual && /[^0]/.test(expected) && actual !== expected) throw bad('The backup is damaged: its index does not match.');

  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder().decode(json)); } catch { throw bad('The backup is damaged: its index cannot be read.'); }
  if ((raw as { version?: number })?.version! > VERSION) throw bad('This backup was made by a newer WaveMuse. Update the app first.');
  const parsed = headerSchema.safeParse(raw);
  if (!parsed.success) throw bad('The backup is damaged: its index is not valid.');
  const opened = { header: parsed.data, dataStart: PREFIX + length, file };

  const parts = partsOf(opened.header);
  const end = parts.reduce((max, p) => Math.max(max, p.offset + p.size), 0);
  if (opened.dataStart + end !== file.size) throw bad('The backup is incomplete or damaged.');
  for (const [i, p] of parts.entries()) {
    onProgress?.(i, parts.length);
    if (!p.sha256) continue;
    const found = hex(await digest(await slice(opened, p).arrayBuffer()));
    if (found && found !== p.sha256) throw bad('The backup is damaged: a file inside it does not match.');
  }
  onProgress?.(parts.length, parts.length);
  return opened;
}

export interface RestoreSummary { added: number; repaired: number; kept: number; playlists: number; preferences: Record<string, unknown> | null }

/** Merge a checked backup into the library. Existing songs and playlists are left as they are. */
export async function restoreBackup(backup: Opened, onProgress?: Progress): Promise<RestoreSummary> {
  if (navigator.locks) return navigator.locks.request('wavemuse-import', () => merge(backup, onProgress));
  return merge(backup, onProgress);
}

const baseName = (name: string) => name.replace(/( \(restored\))+$/, '');
/** Whether every item of `part` appears in `list`, in the same order. */
const holds = (list: string[], part: string[]) => {
  let at = 0;
  for (const item of list) if (item === part[at]) at++;
  return at === part.length;
};

/** Copy the bytes out of the picked file, which may not stay readable. */
const copy = async (b: Opened, p: Part) => new Blob([await slice(b, p).arrayBuffer()], { type: p.type });

async function merge(backup: Opened, onProgress?: Progress): Promise<RestoreSummary> {
  const { header } = backup;
  const existing = await db.tracks.toArray();
  const wasEmpty = !existing.length && !(await db.playlists.count());
  const byId = new Map(existing.map((t) => [t.id, t]));
  const byHash = new Map(existing.filter((t) => t.contentHash).map((t) => [t.contentHash, t]));
  const trackIds = new Map<string, string>();
  const summary: RestoreSummary = { added: 0, repaired: 0, kept: 0, playlists: 0, preferences: null };
  const store = await preferredStore();

  // A cover is written in the same transaction as whatever uses it, so that edits made during
  // the restore cannot prune it in between. Its bytes are read before the transaction opens.
  const covers = new Map(header.artwork.map((a) => [a.id, a]));
  const readCover = async (key: string | null): Promise<Artwork | null> => {
    const a = key ? covers.get(key) : undefined;
    if (!a || (await db.artwork.get(a.id))) return null;
    return { id: a.id, color: a.color, full: await copy(backup, a.full), thumb: await copy(backup, a.thumb) };
  };

  for (const [i, { audio, ...record }] of header.tracks.entries()) {
    onProgress?.(i, header.tracks.length);
    const sameId = byId.get(record.id);
    // The same record comes first: with duplicates kept, several songs share one hash.
    const isSame = !!sameId && sameId.fileSize === record.fileSize
      && (record.contentHash && sameId.contentHash ? sameId.contentHash === record.contentHash : sameId.fileName === record.fileName);
    const match: Track | undefined = isSame ? sameId : record.contentHash ? byHash.get(record.contentHash) : undefined;
    if (match) {
      trackIds.set(record.id, match.id);
      if (await readAudio(match.storageRef, match.mimeType)) summary.kept++;
      else {
        await db.tracks.update(match.id, { storageRef: await store.put(match.id, await copy(backup, audio)) });
        summary.repaired++;
      }
      continue;
    }
    const newId = sameId ? uid() : record.id;
    trackIds.set(record.id, newId);
    const ref = `${store.kind}:${newId}`;
    // Journalled like an import, so an interrupted restore leaves no orphaned audio.
    await db.pending.put({ id: newId, storageRef: ref });
    try {
      const storageRef = await store.put(newId, await copy(backup, audio));
      const cover = await readCover(record.artworkId);
      await db.transaction('rw', db.tracks, db.pending, db.artwork, async () => {
        if (cover) await db.artwork.put(cover);
        await db.tracks.add({ ...record, id: newId, storageRef });
        await db.pending.delete(newId);
      });
    } catch (error) {
      await deleteAudio(ref).catch(() => undefined);
      await db.pending.delete(newId).catch(() => undefined);
      throw error;
    }
    summary.added++;
  }
  onProgress?.(header.tracks.length, header.tracks.length);

  const listCovers: Artwork[] = [];
  for (const p of header.playlists) {
    const cover = await readCover(p.artworkId);
    if (cover) listCovers.push(cover);
  }

  await db.transaction('rw', db.playlists, db.favourites, db.recents, db.artwork, async () => {
    await db.artwork.bulkPut(listCovers);
    const playlistIds = new Map<string, string>();
    const current = await db.playlists.toArray();
    for (const p of header.playlists) {
      const list = p.trackIds.map((t) => trackIds.get(t)).filter((t): t is string => !!t);
      // A playlist of the same name that already holds these songs, in this order, needs no copy.
      const twin = current.find((c) => baseName(c.name) === baseName(p.name) && holds(c.trackIds, list));
      if (twin) { playlistIds.set(p.id, twin.id); continue; }
      const clash = current.some((c) => c.id === p.id);
      const playlist: Playlist = { ...p, id: clash ? uid() : p.id, name: clash ? `${p.name} (restored)` : p.name, trackIds: list };
      await db.playlists.add(playlist);
      playlistIds.set(p.id, playlist.id);
      summary.playlists++;
    }
    const remap = (type: string, entity: string) =>
      type === 'song' ? trackIds.get(entity) : type === 'playlist' ? playlistIds.get(entity) : entity;
    for (const f of header.favourites) {
      const entityId = remap(f.entityType, f.entityId);
      if (!entityId) continue;
      const key = favKey(f.entityType, entityId);
      if (!(await db.favourites.get(key))) await db.favourites.put({ ...f, id: key, entityId });
    }
    for (const r of header.recents) {
      const entityId = remap(r.entityType, r.entityId);
      if (!entityId) continue;
      const key = `${r.entityType}:${entityId}`;
      if (!(await db.recents.get(key))) await db.recents.put({ ...r, id: key, entityId });
    }
  });
  // Preferences only fill an empty library; they never replace ones in use.
  if (wasEmpty) summary.preferences = header.preferences;
  return summary;
}
