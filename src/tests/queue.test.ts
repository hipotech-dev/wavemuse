import { describe, expect, it } from 'vitest';
import * as Q from '../services/audio/queue';

const ids = ['a', 'b', 'c', 'd', 'e'];
const order = (q: Q.Queue) => q.items.map((i) => i.trackId);

describe('queue', () => {
  it('advances in order and stops at the end unless repeating', () => {
    let q = Q.createQueue(ids, 3, false);
    q = Q.advance(q, false)!;
    expect(Q.current(q)!.trackId).toBe('e');
    expect(Q.advance(q, false)).toBeNull();
    expect(Q.current(Q.advance(q, true)!)!.trackId).toBe('a');
  });

  it('shuffles without losing or duplicating tracks, keeping the chosen one first', () => {
    const q = Q.createQueue(ids, 2, true);
    expect(order(q)[0]).toBe('c');
    expect([...order(q)].sort()).toEqual(ids);
  });

  it('only shuffles upcoming tracks, so previous stays truthful', () => {
    const q = Q.setShuffle(Q.createQueue(ids, 2, false), true);
    expect(order(q).slice(0, 3)).toEqual(['a', 'b', 'c']);
    expect(Q.current(Q.retreat(q, false)!)!.trackId).toBe('b');
  });

  it('restores the original order on unshuffle without changing the current track', () => {
    let q = Q.createQueue(ids, 0, true);
    q = Q.advance(q, false)!;
    const playing = Q.current(q)!.trackId;
    q = Q.setShuffle(q, false);
    expect(order(q)).toEqual(ids);
    expect(Q.current(q)!.trackId).toBe(playing);
  });

  it('never repeats the last track immediately when a shuffled queue wraps', () => {
    for (let n = 0; n < 200; n++) {
      let q = Q.createQueue(['a', 'b', 'c'], 0, true);
      q = { ...q, index: 2 };
      expect(Q.current(Q.advance(q, true)!)!.key).not.toBe(Q.current(q)!.key);
    }
  });

  it('supports play next, add, remove, reorder and clear', () => {
    let q = Q.createQueue(['a', 'b', 'c'], 0, false);
    q = Q.addToEnd(Q.playNext(q, ['x']), ['y']);
    expect(order(q)).toEqual(['a', 'x', 'b', 'c', 'y']);
    q = Q.moveUpcoming(q, 3, 0);
    expect(order(q)).toEqual(['a', 'y', 'x', 'b', 'c']);
    q = Q.removeWhere(q, (i) => i.trackId === 'a');
    expect(Q.current(q)!.trackId).toBe('y');
    q = Q.clearUpcoming(q);
    expect(order(q)).toEqual(['y']);
    expect(q.original).toHaveLength(1);
  });

  it('empties cleanly', () => {
    const q = Q.removeWhere(Q.createQueue(['a'], 0, false), () => true);
    expect(Q.current(q)).toBeNull();
    expect(q.index).toBe(-1);
  });
});
