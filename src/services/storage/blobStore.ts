import { db } from '../../database/db';

/** Storage abstraction for audio binaries. A storageRef records which backend holds each file. */
export interface BlobStore {
  readonly kind: 'idb' | 'opfs';
  put(id: string, blob: Blob): Promise<string>;
  get(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
}

const idbStore: BlobStore = {
  kind: 'idb',
  async put(id, blob) {
    await db.blobs.put({ id, blob });
    return `idb:${id}`;
  },
  async get(id) {
    return (await db.blobs.get(id))?.blob ?? null;
  },
  async delete(id) {
    await db.blobs.delete(id);
  },
};

async function opfsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('audio', { create: true });
}

const opfsStore: BlobStore = {
  kind: 'opfs',
  async put(id, blob) {
    const dir = await opfsDir();
    const handle = await dir.getFileHandle(id, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => undefined);
      await dir.removeEntry(id).catch(() => undefined);
      throw error;
    }
    return `opfs:${id}`;
  },
  async get(id) {
    try {
      const file = await (await (await opfsDir()).getFileHandle(id)).getFile();
      return file.size ? file : null;
    } catch (error) {
      if ((error as DOMException).name === 'NotFoundError') return null;
      throw error;
    }
  },
  async delete(id) {
    try {
      await (await opfsDir()).removeEntry(id);
    } catch (error) {
      if ((error as DOMException).name !== 'NotFoundError') throw error;
    }
  },
};

let preferred: Promise<BlobStore> | null = null;

/** OPFS when a real write/read round trip succeeds on the main thread, IndexedDB otherwise. */
export function preferredStore(): Promise<BlobStore> {
  preferred ??= (async () => {
    try {
      if (!navigator.storage?.getDirectory) return idbStore;
      await opfsStore.put('.probe', new Blob(['ok']));
      const ok = (await opfsStore.get('.probe'))?.size === 2;
      await opfsStore.delete('.probe');
      return ok ? opfsStore : idbStore;
    } catch {
      return idbStore;
    }
  })();
  return preferred;
}

const parse = (ref: string): [BlobStore, string] => {
  const split = ref.indexOf(':');
  return [ref.slice(0, split) === 'opfs' ? opfsStore : idbStore, ref.slice(split + 1)];
};

export async function readAudio(ref: string, mimeType: string): Promise<Blob | null> {
  const [store, id] = parse(ref);
  const blob = await store.get(id);
  if (!blob) return null;
  // OPFS files lose their MIME type; Safari needs it to pick a decoder.
  return blob.type === mimeType ? blob : blob.slice(0, blob.size, mimeType);
}

export async function deleteAudio(ref: string): Promise<void> {
  const [store, id] = parse(ref);
  await store.delete(id);
}
