/**
 * Pure queue model. `items` is the play order; `original` remembers the unshuffled order.
 * Shuffling permutes only what is still upcoming, so history (and "previous") stays truthful.
 */
import { uid } from '../../utils/ids';

export interface QueueItem { key: string; trackId: string }
export interface Queue {
  items: QueueItem[];
  original: string[];
  index: number;
  shuffled: boolean;
}

export type Rng = () => number;

export const emptyQueue: Queue = { items: [], original: [], index: -1, shuffled: false };

const toItems = (ids: string[]): QueueItem[] => ids.map((trackId) => ({ key: uid(), trackId }));

export function shuffleArray<T>(list: T[], rng: Rng = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export const current = (q: Queue): QueueItem | null => q.items[q.index] ?? null;
export const upcoming = (q: Queue): QueueItem[] => q.items.slice(q.index + 1);

/** startIndex of null means "pick a random first track" (Shuffle play). */
export function createQueue(ids: string[], startIndex: number | null, shuffle: boolean, rng: Rng = Math.random): Queue {
  if (!ids.length) return { ...emptyQueue, shuffled: shuffle };
  const items = toItems(ids);
  const original = items.map((i) => i.key);
  const start = startIndex ?? (shuffle ? Math.floor(rng() * items.length) : 0);
  if (!shuffle) return { items, original, index: Math.min(Math.max(start, 0), items.length - 1), shuffled: false };
  const first = items[Math.min(Math.max(start, 0), items.length - 1)]!;
  return {
    items: [first, ...shuffleArray(items.filter((i) => i !== first), rng)],
    original,
    index: 0,
    shuffled: true,
  };
}

export function setShuffle(q: Queue, on: boolean, rng: Rng = Math.random): Queue {
  if (on === q.shuffled) return q;
  const now = current(q);
  if (on) {
    return {
      ...q,
      shuffled: true,
      items: [...q.items.slice(0, q.index + 1), ...shuffleArray(upcoming(q), rng)],
    };
  }
  const byKey = new Map(q.items.map((i) => [i.key, i]));
  const items = q.original.map((k) => byKey.get(k)!);
  return { ...q, shuffled: false, items, index: now ? items.indexOf(now) : q.index };
}

/**
 * Advance. Returns null when the queue is finished. When repeating a shuffled queue the new
 * round is reshuffled and never starts with the track that just ended.
 */
export function advance(q: Queue, repeatAll: boolean, rng: Rng = Math.random): Queue | null {
  if (q.index + 1 < q.items.length) return { ...q, index: q.index + 1 };
  if (!repeatAll || !q.items.length) return null;
  if (!q.shuffled || q.items.length < 2) return { ...q, index: 0 };
  const last = current(q)!;
  const items = shuffleArray(q.items, rng);
  if (items[0] === last) items.push(items.shift()!);
  return { ...q, items, index: 0 };
}

export function retreat(q: Queue, repeatAll: boolean): Queue | null {
  if (q.index > 0) return { ...q, index: q.index - 1 };
  if (repeatAll && q.items.length) return { ...q, index: q.items.length - 1 };
  return null;
}

export const jumpTo = (q: Queue, key: string): Queue => {
  const index = q.items.findIndex((i) => i.key === key);
  return index < 0 ? q : { ...q, index };
};

export function addToEnd(q: Queue, ids: string[]): Queue {
  const added = toItems(ids);
  return {
    ...q,
    items: [...q.items, ...added],
    original: [...q.original, ...added.map((i) => i.key)],
    index: q.index < 0 && added.length ? 0 : q.index,
  };
}

export function playNext(q: Queue, ids: string[]): Queue {
  if (q.index < 0) return addToEnd(q, ids);
  const added = toItems(ids);
  const at = q.original.indexOf(current(q)!.key) + 1;
  return {
    ...q,
    items: [...q.items.slice(0, q.index + 1), ...added, ...upcoming(q)],
    original: [...q.original.slice(0, at), ...added.map((i) => i.key), ...q.original.slice(at)],
  };
}

/** Removing the current item leaves `index` pointing at its successor (or the new last item). */
export function removeWhere(q: Queue, drop: (item: QueueItem) => boolean): Queue {
  const items = q.items.filter((i) => !drop(i));
  const kept = new Set(items.map((i) => i.key));
  const before = q.items.slice(0, Math.max(q.index, 0)).filter((i) => kept.has(i.key)).length;
  return {
    ...q,
    items,
    original: q.original.filter((k) => kept.has(k)),
    index: items.length ? Math.min(before, items.length - 1) : -1,
  };
}

/** Reorder within the upcoming section; positions are relative to it. */
export function moveUpcoming(q: Queue, from: number, to: number): Queue {
  const next = upcoming(q);
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return q;
  next.splice(to, 0, next.splice(from, 1)[0]!);
  const items = [...q.items.slice(0, q.index + 1), ...next];
  return { ...q, items, original: q.shuffled ? q.original : items.map((i) => i.key) };
}

export function clearUpcoming(q: Queue): Queue {
  const later = new Set(upcoming(q).map((i) => i.key));
  return removeWhere(q, (i) => later.has(i.key));
}

/** A saved queue may be from an older build or half-written: keep only what is coherent. */
export function sanitizeSession(saved: unknown, position: unknown): { queue: Queue; position: number } {
  const q = (saved ?? {}) as Partial<Queue>;
  const seen = new Set<string>();
  const items = (Array.isArray(q.items) ? q.items : []).filter((i): i is QueueItem => {
    if (!i || typeof i.key !== 'string' || typeof i.trackId !== 'string' || seen.has(i.key)) return false;
    seen.add(i.key);
    return true;
  });
  if (!items.length) return { queue: { ...emptyQueue, shuffled: !!q.shuffled }, position: 0 };
  const inRange = Number.isInteger(q.index) && q.index! >= 0 && q.index! < (q.items?.length ?? 0);
  const wanted = inRange ? q.items![q.index!] : undefined;
  const found = wanted ? items.indexOf(wanted) : -1;
  const kept = new Set<string>();
  const original = (Array.isArray(q.original) ? q.original : []).filter((k) => seen.has(k) && !kept.has(k) && !!kept.add(k));
  for (const i of items) if (!kept.has(i.key)) original.push(i.key);
  return {
    queue: { items, original, index: Math.max(found, 0), shuffled: !!q.shuffled },
    position: found >= 0 && typeof position === 'number' && Number.isFinite(position) && position > 0 ? position : 0,
  };
}
