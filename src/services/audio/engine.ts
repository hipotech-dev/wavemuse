/**
 * The only owner of media playback. One <audio> element lives for the life of the app;
 * UI code calls commands here and subscribes to immutable snapshots.
 *
 * iOS note: the neighbouring tracks' object URLs are prepared in advance, so that "next",
 * "previous" and track-end can swap `src` and call play() synchronously. Waiting on storage
 * at that moment can lose the user gesture or stall playback while the screen is locked.
 */
import type { PlayContext, PlaybackStatus, RepeatMode, Track } from '../../types';
import * as Q from './queue';

export interface AudioLike extends EventTarget {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly error: { code: number } | null;
  volume: number;
  playbackRate: number;
  defaultPlaybackRate: number;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  /** Only players that can hand off between tracks implement this. */
  preloadNext?(url: string | null): void;
}

export interface SavedSession {
  queue: Q.Queue;
  position: number;
  repeat: RepeatMode;
  rate: number;
  volume: number;
  context: PlayContext | null;
}

export interface EngineDeps {
  audio: AudioLike;
  getTrack(id: string): Promise<Track | undefined>;
  getAudio(track: Track): Promise<Blob | null>;
  createUrl(blob: Blob): string;
  revokeUrl(url: string): void;
  onPlayed(trackId: string): void;
  onContext(context: PlayContext): void;
  save(session: SavedSession): void;
  isHidden?(): boolean;
}

export interface Snapshot {
  status: PlaybackStatus;
  queue: Q.Queue;
  track: Track | null;
  position: number;
  duration: number;
  repeat: RepeatMode;
  rate: number;
  volume: number;
  context: PlayContext | null;
  error: string | null;
  /** Sleep timer: a clock time in ms, the end of this track, or off. Not saved across restarts. */
  sleep?: number | 'track' | null;
}

interface Prepared { track: Track; url: string }

const SAVE_EVERY_MS = 5000;

export class AudioEngine {
  private snap: Snapshot = {
    status: 'idle', queue: Q.emptyQueue, track: null, position: 0, duration: 0,
    repeat: 'off', rate: 1, volume: 1, context: null, error: null,
  };
  private listeners = new Set<() => void>();
  private cache = new Map<string, Prepared>();
  /** Bumped on every load; async work from an older load is ignored. */
  private token = 0;
  private wantsPlay = false;
  private failures = 0;
  private listened = 0;
  private lastTime = 0;
  private counted = false;
  private pendingSeek: number | null = null;
  private lastSave = 0;
  /** When something else paused us while the app was in the background. */
  private interruptedAt: number | null = null;

  constructor(private deps: EngineDeps) {
    const a = deps.audio;
    a.preload = 'auto';
    const on = (name: string, fn: () => void) => a.addEventListener(name, fn);
    on('playing', () => {
      if (!a.paused) this.interruptedAt = null;
      // A late event for an element that has since been paused must not show "playing".
      if (a.paused) return;
      // The system can resume by itself after an interruption.
      this.wantsPlay = true;
      this.failures = 0;
      this.set({ status: 'playing', error: null });
    });
    on('pause', () => {
      // Covers OS interruptions and headphone removal, not just our own pause().
      if (this.snap.status === 'playing' || this.snap.status === 'buffering') {
        // Only a background interruption is resumed later. A pause while the app is on screen
        // may be headphones coming out, and must stay paused.
        this.interruptedAt = this.deps.isHidden?.() ? Date.now() : null;
        this.wantsPlay = false;
        this.set({ status: 'paused' });
        this.persist();
      }
    });
    on('timeupdate', () => {
      if (!a.paused && this.snap.status === 'paused') { this.wantsPlay = true; this.set({ status: 'playing' }); }
    });
    on('waiting', () => { if (this.wantsPlay && this.snap.status === 'playing') this.set({ status: 'buffering' }); });
    on('loadedmetadata', () => {
      if (this.pendingSeek !== null) { a.currentTime = this.pendingSeek; this.pendingSeek = null; }
      this.syncDuration();
    });
    on('durationchange', () => this.syncDuration());
    on('canplay', () => { if (this.snap.status === 'loading' && !this.wantsPlay) this.set({ status: 'ready' }); });
    on('timeupdate', () => this.onTime());
    on('seeked', () => { this.lastTime = a.currentTime; this.set({ position: a.currentTime }); });
    on('ended', () => this.onEnded());
    on('transition', () => this.onTransition());
    on('error', () => this.onMediaError());
  }

  getSnapshot = (): Snapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ---- commands ---------------------------------------------------------

  setSleep(minutes: number | 'track' | null): void {
    this.set({ sleep: typeof minutes === 'number' ? Date.now() + minutes * 60_000 : minutes });
    void this.prepareNeighbours();
  }

  /** Checked from media events, so it needs no background JavaScript timer. */
  private sleepDue(): boolean {
    return typeof this.snap.sleep === 'number' && Date.now() >= this.snap.sleep;
  }

  playTracks(ids: string[], start: number | null = 0, opts: { shuffle?: boolean; context?: PlayContext } = {}): Promise<void> {
    if (!ids.length) return Promise.resolve();
    const queue = Q.createQueue(ids, start, opts.shuffle ?? this.snap.queue.shuffled);
    this.failures = 0;
    this.set({ queue, context: opts.context ?? null });
    if (opts.context) this.deps.onContext(opts.context);
    return this.load(true);
  }

  async play(): Promise<void> {
    if (!Q.current(this.snap.queue)) return;
    // A timer that ran out while paused must not stop the next listen.
    if (this.sleepDue()) this.set({ sleep: null });
    this.wantsPlay = true;
    const { status, track } = this.snap;
    if (!track || status === 'error' || status === 'idle') return this.load(true);
    // Wait only while the file is still being fetched. Once it is on the element, call play():
    // iOS may not load a restored file, or report it ready, until then.
    if (status === 'loading' && track.id !== Q.current(this.snap.queue)?.trackId) return;
    if (status === 'ended') this.deps.audio.currentTime = 0;
    await this.attemptPlay(this.token);
  }

  /** Call when the app is back on screen. Tries once, and only shortly after an interruption. */
  resumeAfterInterruption(): Promise<void> {
    const at = this.interruptedAt;
    this.interruptedAt = null;
    if (at === null || Date.now() - at > 10 * 60_000 || this.snap.status !== 'paused') return Promise.resolve();
    return this.play();
  }

  pause(): void {
    this.interruptedAt = null;
    this.wantsPlay = false;
    this.deps.audio.pause();
    if (this.snap.track && this.snap.status !== 'error') this.set({ status: 'paused' });
    this.persist();
  }

  toggle(): void {
    const s = this.snap.status;
    if (s === 'playing' || s === 'buffering' || (s === 'loading' && this.wantsPlay)) this.pause();
    else void this.play();
  }

  stop(): void {
    this.pause();
    this.seek(0);
  }

  seek(seconds: number): void {
    if (!this.snap.track || !Number.isFinite(seconds)) return;
    const max = this.snap.duration || seconds;
    const target = Math.min(Math.max(seconds, 0), max);
    if (this.pendingSeek !== null) this.pendingSeek = target;
    this.deps.audio.currentTime = target;
    this.lastTime = target;
    this.set({ position: target, status: this.snap.status === 'ended' ? 'paused' : this.snap.status });
    this.persist();
  }

  next(autoplay = this.wantsPlay): Promise<void> {
    // A manual "next" always wraps when repeating, including repeat-one.
    const queue = Q.advance(this.snap.queue, this.snap.repeat !== 'off');
    if (!queue) return Promise.resolve();
    this.set({ queue });
    return this.load(autoplay);
  }

  previous(autoplay = this.wantsPlay): Promise<void> {
    const restart = () => { this.seek(0); return autoplay ? this.play() : Promise.resolve(); };
    // While another file is still loading, currentTime belongs to the old track.
    const loaded = this.snap.track?.id === Q.current(this.snap.queue)?.trackId;
    if (loaded && Math.max(this.deps.audio.currentTime, this.snap.position) > 3) return restart();
    const queue = Q.retreat(this.snap.queue, this.snap.repeat === 'all');
    if (!queue) return restart();
    this.set({ queue });
    return this.load(autoplay);
  }

  jumpTo(key: string): Promise<void> {
    this.set({ queue: Q.jumpTo(this.snap.queue, key) });
    return this.load(true);
  }

  setShuffle(on: boolean): void {
    this.setQueue(Q.setShuffle(this.snap.queue, on));
  }

  cycleRepeat(): void {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    this.setRepeat(order[(order.indexOf(this.snap.repeat) + 1) % 3]!);
  }

  setRepeat(repeat: RepeatMode): void {
    this.set({ repeat });
    this.persist();
    void this.prepareNeighbours();
  }

  setRate(rate: number): void {
    this.deps.audio.defaultPlaybackRate = rate;
    this.deps.audio.playbackRate = rate;
    this.set({ rate });
    this.persist();
  }

  setVolume(volume: number): void {
    const v = Math.min(Math.max(volume, 0), 1);
    this.deps.audio.volume = v;
    this.set({ volume: v });
    this.persist();
  }

  playNext(ids: string[]): void { this.edit(Q.playNext(this.snap.queue, ids)); }
  addToQueue(ids: string[]): void { this.edit(Q.addToEnd(this.snap.queue, ids)); }
  moveUpcoming(from: number, to: number): void { this.setQueue(Q.moveUpcoming(this.snap.queue, from, to)); }
  clearUpcoming(): void { this.setQueue(Q.clearUpcoming(this.snap.queue)); }
  removeFromQueue(key: string): void { this.remove((i) => i.key === key); }

  /** Call after library deletions so the queue never points at missing tracks. */
  removeTracks(ids: string[]): void {
    const gone = new Set(ids);
    for (const id of ids) this.evict(id);
    this.remove((i) => gone.has(i.trackId));
  }

  /** Call after metadata edits. */
  async refreshTrack(id: string): Promise<void> {
    const track = await this.deps.getTrack(id);
    if (!track) return;
    const hit = this.cache.get(id);
    if (hit) hit.track = track;
    if (this.snap.track?.id === id) this.set({ track });
  }

  async restore(session: SavedSession): Promise<void> {
    this.deps.audio.defaultPlaybackRate = session.rate;
    this.deps.audio.volume = session.volume;
    this.set({
      queue: session.queue, repeat: session.repeat, rate: session.rate,
      volume: session.volume, context: session.context,
    });
    if (Q.current(session.queue)) await this.load(false, session.position);
  }

  persist(): void {
    const { queue, repeat, rate, volume, context, position } = this.snap;
    this.lastSave = Date.now();
    this.deps.save({ queue, repeat, rate, volume, context, position });
  }

  // ---- internals --------------------------------------------------------

  private setQueue(queue: Q.Queue): void {
    this.set({ queue });
    this.persist();
    void this.prepareNeighbours();
  }

  private edit(queue: Q.Queue): void {
    const wasEmpty = !Q.current(this.snap.queue);
    this.setQueue(queue);
    if (wasEmpty) void this.load(false);
  }

  private remove(drop: (item: Q.QueueItem) => boolean): void {
    const before = Q.current(this.snap.queue);
    if (!this.snap.queue.items.some(drop)) return;
    const queue = Q.removeWhere(this.snap.queue, drop);
    const resume = this.wantsPlay;
    this.setQueue(queue);
    if (before && Q.current(queue)?.key !== before.key) {
      if (Q.current(queue)) void this.load(resume);
      else this.unload();
    }
  }

  private unload(): void {
    this.token++;
    this.wantsPlay = false;
    this.deps.audio.pause();
    this.deps.audio.removeAttribute('src');
    this.deps.audio.load();
    for (const id of [...this.cache.keys()]) this.evict(id);
    this.set({ status: 'idle', track: null, position: 0, duration: 0, error: null });
    this.persist();
  }

  private load(autoplay: boolean, position = 0): Promise<void> {
    this.interruptedAt = null;
    const item = Q.current(this.snap.queue);
    if (!item) return Promise.resolve();
    const token = ++this.token;
    this.wantsPlay = autoplay;
    const ready = this.cache.get(item.trackId);
    if (ready) return this.start(ready, token, position);
    // Silence the old track while the new one is fetched.
    this.set({ status: 'loading' });
    this.deps.audio.pause();
    return this.prepare(item.trackId).then(
      (prepared) => {
        if (token !== this.token) return;
        if (prepared) return this.start(prepared, token, position);
        return this.fail('This file is no longer in storage. Import it again to restore it.');
      },
      () => { if (token === this.token) this.fail('Could not read this file from storage.'); },
    );
  }

  private start({ track, url }: Prepared, token: number, position: number): Promise<void> {
    const a = this.deps.audio;
    this.listened = 0;
    this.counted = false;
    this.lastTime = position;
    this.pendingSeek = position > 0 ? position : null;
    this.set({ track, status: 'loading', position, duration: track.duration, error: null });
    a.src = url;
    a.playbackRate = this.snap.rate;
    this.persist();
    void this.prepareNeighbours();
    return this.wantsPlay ? this.attemptPlay(token) : Promise.resolve();
  }

  private async attemptPlay(token: number): Promise<void> {
    try {
      await this.deps.audio.play();
    } catch (error) {
      if (token !== this.token) return;
      const name = (error as DOMException).name;
      if (name === 'AbortError') return;
      if (name === 'NotAllowedError') {
        this.wantsPlay = false;
        this.set({ status: 'paused', error: 'Your browser blocked autoplay. Tap play to continue.' });
        return;
      }
      this.fail('This browser cannot play this file.');
    }
  }

  private async prepare(id: string): Promise<Prepared | null> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const track = await this.deps.getTrack(id);
    if (!track) return null;
    const blob = await this.deps.getAudio(track);
    if (!blob) return null;
    const raced = this.cache.get(id);
    if (raced) return raced;
    const prepared = { track, url: this.deps.createUrl(blob) };
    this.cache.set(id, prepared);
    return prepared;
  }

  private neighbourIds(): Set<string> {
    const { items, index } = this.snap.queue;
    const n = items.length;
    const ids = new Set<string>();
    if (index < 0 || !n) return ids;
    for (const offset of [0, 1, -1]) ids.add(items[(index + offset + n) % n]!.trackId);
    return ids;
  }

  private async prepareNeighbours(): Promise<void> {
    const wanted = this.neighbourIds();
    for (const id of [...this.cache.keys()]) if (!wanted.has(id)) this.evict(id);
    for (const id of wanted) {
      try { await this.prepare(id); } catch { /* reported when that track is actually played */ }
    }
    const next = this.upcomingId();
    this.deps.audio.preloadNext?.((next && this.cache.get(next)?.url) || null);
  }

  /** The track that will follow by itself, or null if it is unknown or playback will stop. */
  private upcomingId(): string | null {
    const { queue, repeat, sleep } = this.snap;
    if (sleep === 'track') return null;
    if (repeat === 'one') return Q.current(queue)?.trackId ?? null;
    // A shuffled queue is reshuffled on wrap, so its next track is not known yet.
    if (queue.index + 1 >= queue.items.length && (repeat !== 'all' || queue.shuffled)) return null;
    return queue.items[(queue.index + 1) % queue.items.length]?.trackId ?? null;
  }

  private onTransition(): void {
    const id = this.upcomingId();
    if (this.snap.status !== 'playing' || !id || !this.cache.has(id) || this.sleepDue()) return;
    const queue = this.snap.repeat === 'one' ? this.snap.queue : Q.advance(this.snap.queue, this.snap.repeat === 'all');
    if (!queue) return;
    this.set({ queue });
    void this.load(true);
  }

  private evict(id: string): void {
    const hit = this.cache.get(id);
    if (!hit) return;
    // Never revoke the URL the element is playing from.
    if (this.deps.audio.src === hit.url && this.snap.track?.id === id) return;
    this.deps.revokeUrl(hit.url);
    this.cache.delete(id);
  }

  private syncDuration(): void {
    const d = this.deps.audio.duration;
    if (Number.isFinite(d) && d > 0) this.set({ duration: d });
  }

  private onTime(): void {
    const a = this.deps.audio;
    const step = a.currentTime - this.lastTime;
    this.lastTime = a.currentTime;
    // Only real listening counts towards a "play", not seeking.
    if (step > 0 && step < 2) this.listened += step;
    this.set({ position: a.currentTime });
    if (this.sleepDue() && !a.paused) { this.set({ sleep: null }); this.pause(); return; }
    const threshold = Math.min(30, (this.snap.duration || 60) / 2);
    if (!this.counted && this.snap.track && this.listened >= threshold) {
      this.counted = true;
      this.deps.onPlayed(this.snap.track.id);
    }
    if (Date.now() - this.lastSave > SAVE_EVERY_MS) this.persist();
  }

  private onEnded(): void {
    if (this.snap.sleep === 'track' || this.sleepDue()) {
      this.wantsPlay = false;
      this.set({ sleep: null, status: 'ended' });
      this.persist();
      return;
    }
    if (this.snap.repeat === 'one') {
      this.deps.audio.currentTime = 0;
      this.listened = 0;
      this.counted = false;
      this.lastTime = 0;
      void this.attemptPlay(this.token);
      return;
    }
    const queue = Q.advance(this.snap.queue, this.snap.repeat === 'all');
    if (queue) {
      this.set({ queue });
      void this.load(true);
    } else {
      this.wantsPlay = false;
      this.set({ status: 'ended' });
      this.persist();
    }
  }

  private onMediaError(): void {
    if (!this.deps.audio.error || !this.snap.track) return;
    const unsupported = this.deps.audio.error.code === 4;
    this.fail(unsupported ? 'This format is not supported by your browser.' : 'This file appears to be damaged.');
  }

  private fail(message: string): void {
    const resume = this.wantsPlay;
    this.failures++;
    const canSkip = resume && this.failures < Math.min(this.snap.queue.items.length, 3);
    const track = this.snap.track;
    this.set({ status: 'error', error: message, track: track && Q.current(this.snap.queue)?.trackId === track.id ? track : null });
    // Skip past a bad file, but give up rather than loop through a broken queue.
    if (canSkip) void this.next(true);
    else this.wantsPlay = false;
  }
}
