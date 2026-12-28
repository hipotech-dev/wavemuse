import { describe, expect, it, vi } from 'vitest';
import { AudioEngine, type AudioLike, type EngineDeps, type SavedSession } from '../services/audio/engine';
import { createQueue, sanitizeSession } from '../services/audio/queue';
import { track } from './fixtures';

type Behaviour = 'ok' | 'hang' | 'AbortError' | 'NotAllowedError' | 'InvalidStateError' | 'deadUrl';

/** A media element that, like iOS before a tap, reports nothing until told to. */
class Element extends EventTarget implements AudioLike {
  private url = '';
  currentTime = 0; duration = 100; paused = true; error: { code: number } | null = null;
  volume = 1; playbackRate = 1; defaultPlaybackRate = 1; preload = '';
  plays: Behaviour[] = [];
  playCalls = 0;
  dead = new Set<string>();
  get src() { return this.url; }
  set src(u: string) { this.url = u; this.currentTime = 0; this.paused = true; this.error = null; }
  emit(name: string) { this.dispatchEvent(new Event(name)); }
  play(): Promise<void> {
    this.playCalls++;
    const how = this.dead.has(this.url) ? 'deadUrl' : this.plays.shift() ?? 'ok';
    if (how === 'hang') return new Promise(() => {});
    if (how === 'deadUrl') {
      this.error = { code: 4 };
      this.emit('error');
      return Promise.reject(Object.assign(new Error(), { name: 'NotSupportedError' }));
    }
    if (how !== 'ok') return Promise.reject(Object.assign(new Error(), { name: how }));
    this.paused = false;
    this.emit('playing');
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
  load() {}
  removeAttribute() { this.url = ''; }
}

function setup(over: Partial<EngineDeps> = {}) {
  const audio = new Element();
  let urls = 0;
  const revoked: string[] = [];
  const engine = new AudioEngine({
    audio,
    getTrack: async (id) => track(id),
    getAudio: async (t) => new Blob([t.id]),
    createUrl: () => `blob:${++urls}`,
    revokeUrl: (u) => revoked.push(u),
    onPlayed: () => {}, onContext: () => {}, save: () => {},
    timeoutMs: 20, readyMs: 5,
    ...over,
  });
  return { audio, engine, revoked };
}

const session = (ids: string[], index = 0, position = 42): SavedSession => ({
  queue: createQueue(ids, index, false), position, repeat: 'off', rate: 1, volume: 1, context: null,
});
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('restoring a session', () => {
  it('ends ready, at the saved position, without playing', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a', 'b'], 1));
    const s = engine.getSnapshot();
    expect([s.status, s.track?.id, s.position, audio.playCalls]).toEqual(['ready', 'b', 42, 0]);
  });

  it('resumes from the saved position, applying it when metadata arrives late', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    expect(await engine.resume()).toEqual({ ok: true });
    audio.emit('loadedmetadata');
    expect(audio.currentTime).toBe(42);
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('keeps the saved position when the element reports zero before the seek has applied', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.emit('timeupdate');
    expect(engine.getSnapshot().position).toBe(42);
  });

  it('restarts from zero', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    expect(await engine.restart()).toEqual({ ok: true });
    audio.emit('loadedmetadata');
    expect([audio.currentTime, engine.getSnapshot().position]).toEqual([0, 0]);
  });

  it('starts over when the saved position is at the very end', async () => {
    const { engine, audio } = setup();
    audio.dead.add('blob:1');
    await engine.restore(session(['a'], 0, 100));
    await engine.resume();
    await settle();
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('drops songs that left the library, without moving the position onto another one', async () => {
    const { engine } = setup({ existingIds: async () => new Set(['a', 'c']) });
    await engine.restore(session(['a', 'b', 'c'], 1));
    const s = engine.getSnapshot();
    expect(s.queue.items.map((i) => i.trackId)).toEqual(['a', 'c']);
    expect([s.track?.id, s.position]).toEqual(['c', 0]);
  });

  it('repairs a damaged queue', () => {
    const broken = sanitizeSession({ items: [{ key: 'k', trackId: 'a' }, null, { key: 'k', trackId: 'b' }], index: 9 }, -3);
    expect(broken.queue.items).toEqual([{ key: 'k', trackId: 'a' }]);
    expect([broken.queue.index, broken.position, broken.queue.original]).toEqual([0, 0, ['k']]);
    expect(sanitizeSession(undefined, 4).queue.index).toBe(-1);
  });

  it('does not override something the listener started meanwhile', async () => {
    let release = () => {};
    const { engine } = setup({ existingIds: () => new Promise((r) => { release = () => r(new Set(['a'])); }) });
    const restoring = engine.restore(session(['a']));
    await engine.playTracks(['z'], 0);
    release();
    await restoring;
    expect(engine.getSnapshot().track?.id).toBe('z');
  });
});

describe('a resume that goes wrong', () => {
  it('times out instead of hanging, and the next tap reads the file again', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.plays = ['hang'];
    expect(await engine.resume()).toMatchObject({ ok: false, reason: 'timeout' });
    expect(engine.getSnapshot().status).toBe('paused');
    expect(await engine.resume()).toEqual({ ok: true });
    expect(audio.src).toBe('blob:2');
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('retries one AbortError, and never stays loading after two', async () => {
    const { engine, audio } = setup();
    audio.plays = ['AbortError'];
    expect(await engine.playTracks(['a'], 0)).toEqual({ ok: true });
    engine.pause();
    audio.plays = ['AbortError', 'AbortError'];
    expect(await engine.resume()).toMatchObject({ ok: false, reason: 'aborted' });
    expect(engine.getSnapshot().status).toBe('paused');
  });

  it('respects a pause pressed while play() was still waiting', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.plays = ['hang'];
    const result = engine.resume();
    engine.pause();
    expect(await result).toMatchObject({ ok: false, reason: 'aborted' });
    expect(engine.getSnapshot().status).toBe('paused');
  });

  it('reports a blocked play, and the next tap works', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.plays = ['NotAllowedError'];
    expect(await engine.resume()).toMatchObject({ ok: false, reason: 'blocked' });
    expect(await engine.resume()).toEqual({ ok: true });
  });

  it('replaces a dead object URL once, without skipping songs', async () => {
    const { engine, audio, revoked } = setup();
    await engine.restore(session(['a', 'b', 'c']));
    audio.dead.add('blob:1');
    await engine.resume();
    await settle();
    expect(revoked).toContain('blob:1');
    expect([engine.getSnapshot().track?.id, engine.getSnapshot().status]).toEqual(['a', 'playing']);
  });

  it('recovers from InvalidStateError with a fresh source', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.plays = ['InvalidStateError'];
    expect(await engine.resume()).toEqual({ ok: true });
    expect(audio.src).not.toBe('blob:1');
  });

  it('discards a URL that failed while waiting, and keeps quiet until asked', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.error = { code: 2 };
    audio.emit('error');
    expect([engine.getSnapshot().status, engine.getSnapshot().error]).toEqual(['paused', null]);
    expect(await engine.resume()).toEqual({ ok: true });
  });

  it('shows the missing song rather than playing another one', async () => {
    const { engine } = setup({ getAudio: async (t) => (t.id === 'a' ? null : new Blob()) });
    await engine.restore(session(['a', 'b']));
    expect(await engine.resume()).toMatchObject({ ok: false, reason: 'missing' });
    expect(engine.getSnapshot().queue.index).toBe(0);
    expect(engine.getSnapshot().status).toBe('error');
  });

  it('gives up on storage that never answers', async () => {
    const { engine } = setup({ getAudio: () => new Promise(() => {}) });
    expect(await engine.playTracks(['a'], 0)).toMatchObject({ ok: false, reason: 'storage' });
    expect(engine.getSnapshot().status).toBe('error');
  });

  it('shares one attempt between repeated taps', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    const play = vi.spyOn(audio, 'play');
    await Promise.all([engine.resume(), engine.resume(), engine.resume()]);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('never reports playing before the element does', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.plays = ['hang'];
    const result = engine.resume();
    expect(engine.getSnapshot().status).not.toBe('playing');
    await result;
  });
});

describe('found in review', () => {
  it('calls play() inside the tap after an error or a stale source', async () => {
    const { engine, audio } = setup();
    await engine.restore(session(['a']));
    audio.error = { code: 2 };
    audio.emit('error');
    const before = audio.playCalls;
    const result = engine.resume();
    expect(audio.playCalls).toBe(before + 1);
    expect(await result).toEqual({ ok: true });
    expect(audio.src).toBe('blob:2');
  });

  it('keeps the position and the song on screen when a restore fails once', async () => {
    let broken = true;
    const { engine, audio } = setup({ getAudio: async () => { if (broken) throw new Error('io'); return new Blob(['x']); } });
    await engine.restore(session(['a']));
    await settle();
    expect([engine.getSnapshot().track?.id, engine.getSnapshot().position]).toEqual(['a', 42]);
    broken = false;
    expect(await engine.resume()).toEqual({ ok: true });
    audio.emit('loadedmetadata');
    expect(audio.currentTime).toBe(42);
  });

  it('does not jump to another song when a tapped restore fails', async () => {
    let fail = () => {};
    const { engine } = setup({ getAudio: (t) => (t.id === 'a' ? new Promise((r) => { fail = () => r(null); }) : Promise.resolve(new Blob())) });
    const restoring = engine.restore(session(['a', 'b']));
    await settle();
    const tapped = engine.resume();
    fail();
    await Promise.all([restoring, tapped]);
    await settle();
    expect(engine.getSnapshot().queue.index).toBe(0);
  });

  it('honours Start over pressed while the file is still loading', async () => {
    let release = () => {};
    const { engine, audio } = setup({ getAudio: () => new Promise((r) => { release = () => r(new Blob()); }) });
    const restoring = engine.restore(session(['a']));
    await settle();
    const restarted = engine.restart();
    release();
    await Promise.all([restoring, restarted]);
    audio.emit('loadedmetadata');
    expect([audio.currentTime, engine.getSnapshot().position]).toEqual([0, 0]);
  });
});
