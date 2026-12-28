import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachMediaSession } from '../services/media-session/mediaSession';
import type { AudioEngine, Snapshot } from '../services/audio/engine';
import { track } from './fixtures';

vi.mock('../database/db', () => ({ db: { artwork: { get: async () => undefined } } }));

function setup() {
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const ms = {
    playbackState: 'none', metadata: null,
    setActionHandler: vi.fn((a: string, h: MediaSessionActionHandler | null) => { handlers.set(a, h); }),
    setPositionState: vi.fn(),
  };
  vi.stubGlobal('navigator', { mediaSession: ms });
  vi.stubGlobal('window', {});
  let snap = { status: 'idle', track: null, position: 0, duration: 0, rate: 1 } as unknown as Snapshot;
  let listener = () => {};
  const engine = {
    getSnapshot: () => snap,
    subscribe: (l: () => void) => { listener = l; return () => {}; },
    play: vi.fn(), resume: vi.fn(), pause: vi.fn(), next: vi.fn(), previous: vi.fn(), seek: vi.fn(),
  };
  const detach = attachMediaSession(engine as unknown as AudioEngine);
  const emit = (patch: Partial<Snapshot>) => { snap = { ...snap, ...patch }; listener(); };
  return { ms, handlers, engine, emit, detach };
}

afterEach(() => vi.unstubAllGlobals());

describe('media session', () => {
  it('offers track skips and clears the seek buttons', () => {
    const { handlers, engine } = setup();
    expect(handlers.get('seekbackward')).toBeNull();
    expect(handlers.get('seekforward')).toBeNull();
    handlers.get('nexttrack')!({ action: 'nexttrack' });
    handlers.get('previoustrack')!({ action: 'previoustrack' });
    expect(engine.next).toHaveBeenCalledWith(true);
    expect(engine.previous).toHaveBeenCalledWith(true);
  });

  it('registers again when playback starts, not on every update', () => {
    const { ms, emit } = setup();
    ms.setActionHandler.mockClear();
    emit({ status: 'playing', track: track('a'), duration: 100 });
    const calls = ms.setActionHandler.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    emit({ position: 5 });
    expect(ms.setActionHandler.mock.calls.length).toBe(calls);
  });

  it('keeps the playing state while the next track loads', () => {
    const { ms, emit } = setup();
    emit({ status: 'playing', track: track('a') });
    emit({ status: 'loading', track: track('b') });
    expect(ms.playbackState).toBe('playing');
    emit({ status: 'paused' });
    expect(ms.playbackState).toBe('paused');
  });

  it('sends play to the resume controller and removes every handler on detach', () => {
    const { handlers, engine, detach } = setup();
    handlers.get('play')!({ action: 'play' });
    expect(engine.resume).toHaveBeenCalled();
    detach();
    expect([...handlers.values()].every((h) => h === null)).toBe(true);
  });

  it('publishes title, artist, album and fallback artwork', () => {
    const { ms, emit } = setup();
    vi.stubGlobal('window', { MediaMetadata: true });
    vi.stubGlobal('document', { baseURI: 'https://x.test/wavemuse/' });
    vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init); } });
    emit({ status: 'playing', track: track('a'), duration: 100 });
    expect(ms.metadata).toMatchObject({
      title: 'Title a', artist: 'Artist', album: 'Album',
      artwork: [{ src: 'https://x.test/wavemuse/icons/icon-512.png' }],
    });
  });
});
