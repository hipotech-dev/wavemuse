import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../services/audio/engine';
import { track } from './fixtures';
import { DeckAudio } from '../services/audio/decks';

class El extends EventTarget {
  currentTime = 0; duration = 100; muted = false; paused = true; ended = false; error = null; readyState = 4;
  volume = 1; playbackRate = 1; defaultPlaybackRate = 1; preload = ''; private url = '';
  get src() { return this.url; } set src(v: string) { this.url = v; this.paused = true; }
  getAttribute() { return this.url || null; }
  removeAttribute() { this.url = ''; }
  load() {}
  async play() { this.paused = false; this.dispatchEvent(new Event('playing')); }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
}

let a: El, b: El, deck: DeckAudio;
const settings = { gapless: true, crossfade: true, crossfadeSeconds: 4 };

beforeEach(async () => {
  vi.useFakeTimers();
  a = new El(); b = new El();
  deck = new DeckAudio(a as unknown as HTMLAudioElement, b as unknown as HTMLAudioElement, () => settings);
  deck.addEventListener('transition', () => { deck.src = 'two'; void deck.play(); });
  deck.src = 'one';
  await deck.play();
  deck.preloadNext('two');
});
afterEach(() => vi.useRealTimers());

const reachFade = () => { a.currentTime = 97; vi.advanceTimersByTime(25); };

describe('decks', () => {
  it('overlaps with equal power, then releases the old deck', () => {
    reachFade();
    expect([a.paused, b.paused]).toEqual([false, false]);
    b.currentTime = 2; vi.advanceTimersByTime(25);
    expect(a.volume ** 2 + b.volume ** 2).toBeCloseTo(1);
    b.currentTime = 4; vi.advanceTimersByTime(25);
    expect([a.paused, b.volume]).toEqual([true, 1]);
  });

  it.each(['pause', 'seek', 'skip'])('never leaves two tracks playing after %s', (action) => {
    reachFade();
    if (action === 'pause') deck.pause();
    else if (action === 'seek') deck.currentTime = 10;
    else deck.src = 'three';
    expect(a.paused).toBe(true);
  });

  it('does nothing early when both settings are off', () => {
    Object.assign(settings, { gapless: false, crossfade: false });
    reachFade();
    expect(b.paused).toBe(true);
    Object.assign(settings, { gapless: true, crossfade: true });
  });
});

it('drives the engine to the next track before the current one ends', async () => {
  const x = new El(), y = new El();
  const d = new DeckAudio(x as unknown as HTMLAudioElement, y as unknown as HTMLAudioElement, () => settings);
  const engine = new AudioEngine({
    audio: d, getTrack: async (id) => track(id), getAudio: async (t) => new Blob([t.id]),
    createUrl: () => `blob:${Math.random()}`, revokeUrl: () => {}, onPlayed: () => {}, onContext: () => {}, save: () => {},
  });
  await engine.playTracks(['a', 'b', 'c'], 0);
  await vi.advanceTimersByTimeAsync(1);
  x.currentTime = 97;
  await vi.advanceTimersByTimeAsync(25);
  expect(engine.getSnapshot().track?.id).toBe('b');
  expect(engine.getSnapshot().status).toBe('playing');
  expect([x.paused, y.paused]).toEqual([false, false]);
});

it('primes the second element once, without ever advancing to the silent file', () => {
  const x = new El(), y = new El();
  const d = new DeckAudio(x as unknown as HTMLAudioElement, y as unknown as HTMLAudioElement, () => settings);
  d.prime();
  expect([y.paused, y.muted, y.src.startsWith('data:audio/wav')]).toEqual([true, false, true]);
});

it('keeps to one element when both are off, and picks up a setting changed mid-track', () => {
  Object.assign(settings, { gapless: false, crossfade: false });
  const x = new El(), y = new El();
  const d = new DeckAudio(x as unknown as HTMLAudioElement, y as unknown as HTMLAudioElement, () => settings);
  d.src = 'one'; void d.play(); d.preloadNext('two');
  expect(y.src).toBe('');
  Object.assign(settings, { gapless: true, crossfade: true });
  vi.advanceTimersByTime(25);
  expect(y.src).toBe('two');
});

it('starts the next track even when iOS has not loaded it yet', () => {
  b.readyState = 0;
  reachFade();
  expect(b.paused).toBe(false);
  // Until the incoming clock moves, the outgoing track stays at full volume.
  vi.advanceTimersByTime(500);
  expect([a.volume, b.volume]).toEqual([1, 0]);
});

it('silences the old deck if the system resumes it after a fade', async () => {
  reachFade();
  b.currentTime = 4; vi.advanceTimersByTime(25);
  await a.play();
  expect([a.paused, b.paused]).toEqual([true, false]);
});

it('reports when the other deck stops, so the lock screen can be corrected', () => {
  let released = 0;
  deck.addEventListener('released', () => { released++; });
  reachFade();
  b.currentTime = 4; vi.advanceTimersByTime(25);
  expect([released, b.paused]).toEqual([1, false]);
});
