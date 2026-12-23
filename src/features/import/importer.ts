/** Imports files one at a time: a track appears only after its audio is safely stored. */
import { db } from '../../database/db';
import { analyseFile } from '../../services/metadata/analyser';
import { fromFileName } from '../../services/metadata/schema';
import { saveArtwork } from '../../services/metadata/artwork';
import { preferredStore, readAudio, deleteAudio } from '../../services/storage/blobStore';
import type { Track } from '../../types';
import { uid } from '../../utils/ids';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg; codecs=opus',
  webm: 'audio/webm', aif: 'audio/aiff', aiff: 'audio/aiff',
};

export const ACCEPT = ['audio/*', ...Object.keys(MIME).map((e) => `.${e}`)].join(',');

export const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
export const mimeFor = (file: { name: string; type: string }) =>
  MIME[extensionOf(file.name)] ?? (file.type.startsWith('audio/') ? file.type : '');

export type Outcome = 'imported' | 'restored' | 'duplicate' | 'failed';
export interface ImportResult { fileName: string; outcome: Outcome; reason?: string }
export interface ImportProgress { done: number; total: number; current: string; results: ImportResult[] }

export interface ImportOptions {
  keepDuplicates: boolean;
  signal?: AbortSignal;
  onProgress?: (p: ImportProgress) => void;
}

/** Ask the media stack whether the file really decodes. "unknown" when it will not say. */
function probe(blob: Blob): Promise<{ ok: boolean | null; duration: number }> {
  if (typeof Audio === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.resolve({ ok: null, duration: 0 });
  }
  return new Promise((resolve) => {
    const el = new Audio();
    const url = URL.createObjectURL(blob);
    const finish = (ok: boolean | null) => {
      clearTimeout(timer);
      const duration = Number.isFinite(el.duration) ? el.duration : 0;
      el.onloadedmetadata = el.onerror = null;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve({ ok, duration });
    };
    const timer = setTimeout(() => finish(null), 4000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(true);
    el.onerror = () => finish(false);
    el.src = url;
  });
}

class Rejected extends Error {}

async function importOne(file: File, options: ImportOptions): Promise<ImportResult> {
  const result = (outcome: Outcome, reason?: string): ImportResult => ({ fileName: file.name, outcome, reason });
  const mime = mimeFor(file);
  if (!mime) return result('failed', 'Not an audio file');
  if (!file.size) return result('failed', 'File is empty');

  // Copy the bytes now: picker files from cloud providers can become unreadable later.
  const blob = new Blob([await file.arrayBuffer()], { type: mime });
  const { tags, hash, picture, parseFailed } = await analyseFile(blob);

  const existing = hash
    ? await db.tracks.where('contentHash').equals(hash).first()
    : await db.tracks.filter((t) => t.fileName === file.name && t.fileSize === file.size).first();
  if (existing && !(await readAudio(existing.storageRef, existing.mimeType))) {
    // The browser evicted the audio; put it back and keep playlists and history intact.
    const storageRef = await (await preferredStore()).put(existing.id, blob);
    await db.tracks.update(existing.id, { storageRef });
    return result('restored');
  }
  if (existing && !options.keepDuplicates) return result('duplicate', `Already in library as “${existing.title}”`);

  const playable = await probe(blob);
  const duration = tags.duration ?? playable.duration;
  if (playable.ok === false) {
    throw new Rejected(parseFailed ? 'File is corrupt or not audio' : 'This browser cannot play this format');
  }
  if (playable.ok === null && !duration) throw new Rejected('Could not verify this file as audio');

  const artworkId = picture ? await saveArtwork(new Blob([picture.data as BlobPart], { type: picture.type })) : null;
  const guess = fromFileName(file.name);
  const id = uid();
  const store = await preferredStore();
  await db.pending.put({ id, storageRef: `${store.kind}:${id}` });
  let storageRef = '';
  try {
    storageRef = await store.put(id, blob);
    const track: Track = {
      id,
      title: tags.title || guess.title,
      artist: tags.artist || guess.artist || 'Unknown artist',
      album: tags.album || 'Unknown album',
      albumArtist: tags.albumArtist,
      trackNo: tags.trackNo ?? guess.trackNo,
      discNo: tags.discNo,
      genre: tags.genre,
      year: tags.year,
      duration,
      fileName: file.name,
      mimeType: mime,
      fileSize: file.size,
      contentHash: hash,
      storageRef,
      artworkId,
      lyrics: tags.lyrics,
      codec: tags.codec,
      bitrate: tags.bitrate,
      sampleRate: tags.sampleRate,
      lossless: tags.lossless,
      dateAdded: Date.now(),
      lastPlayed: null,
      playCount: 0,
    };
    await db.transaction('rw', db.tracks, db.pending, async () => {
      await db.tracks.add(track);
      await db.pending.delete(id);
    });
    return result('imported');
  } catch (error) {
    await deleteAudio(storageRef || `${store.kind}:${id}`).catch(() => undefined);
    await db.pending.delete(id).catch(() => undefined);
    throw error;
  }
}

export const isQuotaError = (error: unknown): boolean => {
  const e = error as { name?: string; inner?: { name?: string } } | null;
  return e?.name === 'QuotaExceededError' || e?.inner?.name === 'QuotaExceededError';
};

export async function importFiles(files: File[], options: ImportOptions): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  const report = (current: string) =>
    options.onProgress?.({ done: results.length, total: files.length, current, results: [...results] });

  const run = async () => {
    for (const file of files) {
      report(file.name);
      if (options.signal?.aborted) break;
      try {
        results.push(await importOne(file, options));
      } catch (error) {
        const full = isQuotaError(error);
        const reason = full
          ? 'Not enough storage space'
          : error instanceof Rejected ? error.message : 'Could not read or save this file';
        results.push({ fileName: file.name, outcome: 'failed', reason });
        if (full) {
          for (const rest of files.slice(results.length)) {
            results.push({ fileName: rest.name, outcome: 'failed', reason: 'Skipped: storage is full' });
          }
          break;
        }
      }
    }
    report('');
  };

  if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request('wavemuse-import', run);
  else await run();
  return results;
}
