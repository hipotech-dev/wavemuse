import { beforeEach, describe, expect, it } from 'vitest';
import { AudioEngine, type AudioLike, type SavedSession } from '../services/audio/engine';
import { track } from './fixtures';

class FakeAudio extends EventTarget implements AudioLike {
  src = ''; currentTime = 0; duration = 100; paused = true; error: { code: number } | null = null;
  volume = 1; playbackRate = 1; defaultPlaybackRate = 1; preload = '';
  playCalls = 0; reject: string | null = null;
  emit(name: string) { this.dispatchEvent(new Event(name)); }
  async play() {
    this.playCalls++;
    if (this.reject) throw Object.assign(new Error(), { name: this.reject });
    this.paused = false;
    this.emit('playing');
  }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
  load() {}
  removeAttribute() { this.src = ''; }
}

let audio: FakeAudio;
let engine: AudioEngine;
let saved: SavedSession | null;
let played: string[];
let missing: Set<string>;
let revoked: string[];
const settle = () => new Promise((r) => setTimeout(r, 0));
const nowPlaying = () => engine.getSnapshot().track?.id;

beforeEach(() => {
  audio = new FakeAudio();
  saved = null; played = []; missing = new Set(); revoked = [];
  engine = new AudioEngine({
    audio,
    getTrack: async (id) => track(id),
    getAudio: async (t) => (missing.has(t.id) ? null : new Blob([t.id])),
    createUrl: () => `blob:${Math.random()}`,
    revokeUrl: (u) => revoked.push(u),
    readyMs: 5,
    onPlayed: (id) => played.push(id),
    onContext: () => {},
    save: (s) => { saved = s; },
  });
});

describe('audio engine', () => {
  it('moves through playing, paused and ended states', async () => {
    await engine.playTracks(['a'], 0);
    expect(engine.getSnapshot().status).toBe('playing');
    engine.toggle();
    expect(engine.getSnapshot().status).toBe('paused');
    await engine.play();
    audio.emit('ended');
    expect(engine.getSnapshot().status).toBe('ended');
  });

  it('pauses when the system pauses the element', async () => {
    await engine.playTracks(['a'], 0);
    audio.pause();
    expect(engine.getSnapshot().status).toBe('paused');
  });

  it('auto-advances, and swaps to a prepared track synchronously', async () => {
    await engine.playTracks(['a', 'b', 'c'], 0);
    await settle();
    const before = audio.playCalls;
    audio.emit('ended');
    expect(audio.playCalls).toBe(before + 1);
    expect(nowPlaying()).toBe('b');
  });

  it('honours repeat one and repeat all', async () => {
    await engine.playTracks(['a', 'b'], 1);
    engine.setRepeat('one');
    audio.currentTime = 99;
    audio.emit('ended');
    expect(nowPlaying()).toBe('b');
    expect(audio.currentTime).toBe(0);
    engine.setRepeat('all');
    audio.emit('ended');
    await settle();
    expect(nowPlaying()).toBe('a');
  });

  it('ends on the latest request after rapid presses', async () => {
    await engine.playTracks(['a', 'b', 'c', 'd', 'e'], 0);
    await Promise.all([engine.next(), engine.next(), engine.next()]);
    await settle();
    expect(nowPlaying()).toBe('d');
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('restarts the track on previous after three seconds, else goes back', async () => {
    await engine.playTracks(['a', 'b'], 1);
    audio.currentTime = 10;
    await engine.previous();
    expect(audio.currentTime).toBe(0);
    expect(nowPlaying()).toBe('b');
    await engine.previous();
    expect(nowPlaying()).toBe('a');
  });

  it('clamps seeking', async () => {
    await engine.playTracks(['a'], 0);
    engine.seek(500);
    expect(audio.currentTime).toBe(100);
    engine.seek(-5);
    expect(audio.currentTime).toBe(0);
  });

  it('skips a missing file and stops instead of looping when all are missing', async () => {
    missing.add('a');
    await engine.playTracks(['a', 'b'], 0);
    await settle();
    expect(nowPlaying()).toBe('b');
    missing = new Set(['c', 'd']);
    engine.setRepeat('all');
    await engine.playTracks(['c', 'd'], 0);
    await settle();
    expect(engine.getSnapshot().status).toBe('error');
  });

  it('reports blocked autoplay without crashing', async () => {
    audio.reject = 'NotAllowedError';
    await engine.playTracks(['a'], 0);
    expect(engine.getSnapshot().status).toBe('paused');
    expect(engine.getSnapshot().error).toMatch(/Tap play/);
  });

  it('counts a play only for real listening, not seeking', async () => {
    await engine.playTracks(['a'], 0);
    engine.seek(90);
    audio.emit('timeupdate');
    expect(played).toEqual([]);
    for (let t = 90; t <= 100; t += 0.5) { audio.currentTime = t; audio.emit('timeupdate'); }
    expect(played).toEqual([]);
    audio.currentTime = 0; audio.emit('seeked');
    for (let t = 0; t <= 31; t += 0.5) { audio.currentTime = t; audio.emit('timeupdate'); }
    expect(played).toEqual(['a']);
  });

  it('saves and restores a session without auto-playing', async () => {
    await engine.playTracks(['a', 'b'], 1);
    audio.currentTime = 42; audio.emit('timeupdate');
    engine.pause();
    const session = saved!;
    audio.playCalls = 0;
    await engine.restore(session);
    audio.emit('loadedmetadata');
    expect(audio.playCalls).toBe(0);
    expect(audio.currentTime).toBe(42);
    expect(nowPlaying()).toBe('b');
  });

  it('releases object URLs it no longer needs, and unloads deleted tracks', async () => {
    await engine.playTracks(['a', 'b', 'c', 'd', 'e'], 0);
    await settle();
    await engine.next(); await engine.next();
    await settle();
    expect(revoked.length).toBeGreaterThan(0);
    engine.removeTracks(['a', 'b', 'c', 'd', 'e']);
    expect(engine.getSnapshot().status).toBe('idle');
    expect(audio.src).toBe('');
  });

  it('starts playback when asked to skip while paused', async () => {
    await engine.playTracks(['a', 'b'], 0);
    await settle();
    engine.pause();
    await engine.next(true);
    expect(engine.getSnapshot().status).toBe('playing');
    engine.pause();
    audio.currentTime = 10;
    await engine.previous(true);
    expect(audio.currentTime).toBe(0);
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('keeps playing through a skip after the system resumes by itself', async () => {
    await engine.playTracks(['a', 'b'], 0);
    await settle();
    audio.pause();
    await audio.play();
    await engine.next();
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('stops at the end of the track, or once the sleep time has passed', async () => {
    await engine.playTracks(['a', 'b'], 0);
    engine.setSleep('track');
    audio.emit('ended');
    expect(engine.getSnapshot().status).toBe('ended');
    expect(nowPlaying()).toBe('a');
    await engine.play();
    engine.setSleep(0);
    audio.emit('timeupdate');
    expect(engine.getSnapshot().status).toBe('paused');
    expect(engine.getSnapshot().sleep).toBeNull();
  });

  it('resumes once after a background interruption, but never after a user pause', async () => {
    let hidden = true;
    const player = new AudioEngine({
      audio, getTrack: async (id) => track(id), getAudio: async () => new Blob(),
      createUrl: () => 'blob:x', revokeUrl: () => {}, onPlayed: () => {}, onContext: () => {},
      save: () => {}, isHidden: () => hidden,
    });
    await player.playTracks(['a'], 0);
    await settle();

    audio.pause(); // another app takes over
    await player.resumeAfterInterruption();
    expect(player.getSnapshot().status).toBe('playing');

    audio.pause();
    player.pause(); // the user confirms the pause from the lock screen
    await player.resumeAfterInterruption();
    expect(player.getSnapshot().status).toBe('paused');

    await player.play();
    hidden = false;
    audio.pause(); // for example, headphones removed with the app open
    await player.resumeAfterInterruption();
    expect(player.getSnapshot().status).toBe('paused');
  });

  it('resumes and restarts a restored track that never reports ready', async () => {
    await engine.playTracks(['a', 'b'], 1);
    await settle();
    const { queue, repeat, rate, volume, context } = engine.getSnapshot();
    await engine.restore({ queue, repeat, rate, volume, context, position: 42 });
    expect(engine.getSnapshot().status).toBe('ready'); // no canplay, as on iOS before a tap: waits, not busy
    await engine.previous(true);
    expect(engine.getSnapshot().status).toBe('playing');
    expect(nowPlaying()).toBe('b');
    expect(engine.getSnapshot().position).toBe(0);
  });
});
