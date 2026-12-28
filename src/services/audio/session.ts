/**
 * Where the playback session is kept. The queue can hold thousands of items, so it is written
 * only when it changes; the position, saved every few seconds, goes in a small record of its own.
 */
import { kvGet, kvSet } from '../../database/db';
import type { SavedSession } from './engine';
import { current, type Queue } from './queue';

interface SavedPosition { key: string; position: number }

let writtenQueue: Queue | null = null;
let writtenRest = '';

export const sessionStore = {
  save(session: SavedSession): void {
    const { queue, position, ...rest } = session;
    const item = current(queue);
    const signature = JSON.stringify(rest);
    if (queue !== writtenQueue || signature !== writtenRest) {
      writtenQueue = queue;
      writtenRest = signature;
      void kvSet('session', session).catch(() => { writtenQueue = null; });
    }
    void kvSet('sessionPosition', { key: item?.key ?? '', position } satisfies SavedPosition).catch(() => undefined);
  },
  async load(): Promise<SavedSession | null> {
    const saved = await kvGet<SavedSession>('session');
    if (!saved?.queue?.items) return null;
    const latest = await kvGet<SavedPosition>('sessionPosition');
    // Older builds wrote only "session", so the separate position is optional.
    return latest && latest.key === current(saved.queue)?.key ? { ...saved, position: latest.position } : saved;
  },
  /** Forget what has been written, after the database was changed by someone else. */
  reset(): void {
    writtenQueue = null;
    writtenRest = '';
  },
};
