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
  /** Which of these tracks are still in the library. Used to validate a saved queue. */
  existingIds?(ids: string[]): Promise<Set<string>>;
  /** How long storage or play() may stay silent before the attempt is abandoned. */
  timeoutMs?: number;
  /** How long a restore waits for metadata. iOS may not load anything before a tap. */
  readyMs?: number;
}

export type PlayFailure =
  | 'no-track' | 'blocked' | 'aborted' | 'superseded' | 'timeout' | 'missing' | 'storage' | 'unsupported' | 'damaged';

/** Every request to start playback reports what actually happened. */
export type PlayResult = { ok: true } | { ok: false; reason: PlayFailure; message: string };

const OK: PlayResult = { ok: true };
const no = (reason: PlayFailure, message = ''): PlayResult => ({ ok: false, reason, message });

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

interface Prepared { track: Track; blob: Blob; url: string }

const SAVE_EVERY_MS = 5000;

export class AudioEngine {
  private snap: Snapshot = {
    status: 'idle', queue: Q.emptyQueue, track: null, position: 0, duration: 0,
    repeat: 'off', rate: 1, volume: 1, context: null, error: null,
  };
  private listeners = new Set<() => void>();
  private cache = new Map<string, Prepared>();
  /** Operation id. Bumped on every load and pause; async work from an older one is ignored. */
  private token = 0;
  /** The play request in progress, so that repeated taps share it. */
  private pending: { token: number; result: Promise<PlayResult> } | null = null;
  /** Track currently being fetched from storage. */
  private loading: { token: number; trackId: string; result: Promise<PlayResult> } | null = null;
  /** The source on the element failed; the next attempt must read the file again. */
  private stale = false;
  private settleReady: (() => void) | null = null;
  private recovery: { token: number; result: Promise<PlayResult> } | null = null;
  private failedToken = -1;
  /** A load the listener has tapped play on, so failing it must not move to another song. */
  private askedToken = -1;
  /** Queue item the snapshot's position belongs to. */
  private positionKey = '';
  private wantsPlay = false;
  private failures = 0;
  /** Tracks already given one fresh URL after a media error. */
  private recovered = new Set<string>();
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
      // Nor may an event from the old source while another file is being fetched.
      if (this.loading) return;
      this.stale = false;
      // The system can resume by itself after an interruption.
      this.wantsPlay = true;
      this.failures = 0;
      if (this.snap.track) this.recovered.delete(this.snap.track.id);
      this.applyPendingSeek();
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
      if (!a.paused && !this.loading && this.snap.status === 'paused') { this.wantsPlay = true; this.set({ status: 'playing' }); }
    });
    on('waiting', () => { if (this.wantsPlay && this.snap.status === 'playing') this.set({ status: 'buffering' }); });
    on('loadedmetadata', () => {
      this.syncDuration();
      this.applyPendingSeek();
      this.markReady();
    });
    on('durationchange', () => this.syncDuration());
    on('canplay', () => { this.applyPendingSeek(); this.markReady(); });
    on('timeupdate', () => this.onTime());
    on('seeked', () => { if (this.loading) return; this.lastTime = a.currentTime; this.set({ position: a.currentTime }); });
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

  playTracks(ids: string[], start: number | null = 0, opts: { shuffle?: boolean; context?: PlayContext } = {}): Promise<PlayResult> {
    if (!ids.length) return Promise.resolve(no('no-track'));
    const queue = Q.createQueue(ids, start, opts.shuffle ?? this.snap.queue.shuffled);
    this.failures = 0;
    this.set({ queue, context: opts.context ?? null });
    if (opts.context) this.deps.onContext(opts.context);
    return this.load(true);
  }

  /**
   * The one way to resume. Every control (screen, lock screen, headset) ends up here.
   * Called from a tap it reaches element.play() without awaiting anything first, which iOS needs.
   */
  resume(): Promise<PlayResult> {
    const item = Q.current(this.snap.queue);
    if (!item) return Promise.resolve(no('no-track'));
    // A timer that ran out while paused must not stop the next listen.
    if (this.sleepDue()) this.set({ sleep: null });
    this.wantsPlay = true;
    // The file is still being fetched: it will start when it arrives.
    if (this.loading?.token === this.token && this.loading.trackId === item.trackId) {
      this.askedToken = this.token;
      return this.loading.result;
    }
    if (this.pending?.token === this.token) return this.pending.result;
    const { status, track, position, duration } = this.snap;
    const a = this.deps.audio;
    const hit = this.cache.get(item.trackId);
    const url = hit?.url;
    const usable = !!track && track.id === item.trackId && !!url && a.src === url && !this.stale && !a.error
      && status !== 'error' && status !== 'idle';
    if (!usable) {
      // Never retry a URL that has already failed. A fresh one from the file in hand keeps play()
      // inside this tap; if that fails too, recover() reads storage again.
      if (hit && (this.stale || status === 'error' || a.error)) {
        this.deps.revokeUrl(hit.url);
        hit.url = this.deps.createUrl(hit.blob);
      }
      const at = this.positionKey === item.key && status !== 'ended' ? position : 0;
      const atEnd = track?.id === item.trackId && duration > 0 && at >= duration - 1;
      return this.load(true, atEnd ? 0 : at, true);
    }
    if (status === 'playing' && !a.paused) return Promise.resolve(OK);
    if (status === 'ended') { this.pendingSeek = null; a.currentTime = 0; }
    return this.attemptPlay(this.token);
  }

  /** Alias kept for callers that think of it as "play". */
  play(): Promise<PlayResult> {
    return this.resume();
  }

  /** Start the selected track again from zero. */
  restart(): Promise<PlayResult> {
    if (!Q.current(this.snap.queue)) return Promise.resolve(no('no-track'));
    this.interruptedAt = null;
    this.rewind();
    return this.resume();
  }

  /** Call when the app is back on screen. Tries once, and only shortly after an interruption. */
  resumeAfterInterruption(): Promise<PlayResult> {
    const at = this.interruptedAt;
    this.interruptedAt = null;
    if (at === null || Date.now() - at > 10 * 60_000 || this.snap.status !== 'paused') {
      return Promise.resolve(no('superseded'));
    }
    return this.resume();
  }

  pause(): void {
    this.interruptedAt = null;
    this.wantsPlay = false;
    // A play() still in flight belongs to before this pause.
    this.pending = null;
    this.deps.audio.pause();
    if (this.snap.track && this.snap.status !== 'error') this.set({ status: 'paused' });
    this.persist();
  }

  toggle(): void {
    const s = this.snap.status;
    if (s === 'playing' || s === 'buffering' || (s === 'loading' && this.wantsPlay)) this.pause();
    else void this.resume();
  }

  stop(): void {
    this.pause();
    this.seek(0);
  }

  seek(seconds: number): void {
    if (!this.snap.track || !Number.isFinite(seconds)) return;
    // The bar still shows the old song while the next one is being read.
    if (this.loading && this.loading.trackId !== this.snap.track.id) return;
    const max = this.snap.duration || seconds;
    const target = Math.min(Math.max(seconds, 0), max);
    if (this.pendingSeek !== null) this.pendingSeek = target;
    // An element with nothing loaded can throw InvalidStateError.
    try { this.deps.audio.currentTime = target; } catch { this.pendingSeek = target; }
    this.lastTime = target;
    this.set({ position: target, status: this.snap.status === 'ended' ? 'paused' : this.snap.status });
    this.persist();
  }

  next(autoplay = this.wantsPlay): Promise<PlayResult> {
    // A manual "next" always wraps when repeating, including repeat-one.
    const queue = Q.advance(this.snap.queue, this.snap.repeat !== 'off');
    if (!queue) return Promise.resolve(no('no-track'));
    this.set({ queue });
    return this.load(autoplay);
  }

  previous(autoplay = this.wantsPlay): Promise<PlayResult> {
    const restart = () => {
      if (autoplay) return this.restart();
      this.rewind();
      return Promise.resolve(OK);
    };
    // While another file is still loading, currentTime belongs to the old track.
    const loaded = this.snap.track?.id === Q.current(this.snap.queue)?.trackId;
    if (loaded && Math.max(this.deps.audio.currentTime, this.snap.position) > 3) return restart();
    const queue = Q.retreat(this.snap.queue, this.snap.repeat === 'all');
    if (!queue) return restart();
    this.set({ queue });
    return this.load(autoplay);
  }

  jumpTo(key: string): Promise<PlayResult> {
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

  /** Bring back a saved session, ready to play but silent until the listener asks. */
  async restore(session: SavedSession): Promise<void> {
    const op = this.token;
    let { queue, position } = Q.sanitizeSession(session.queue, session.position);
    const known = queue.items.length && this.deps.existingIds
      ? await this.deps.existingIds([...new Set(queue.items.map((i) => i.trackId))]).catch(() => null)
      : null;
    // The listener started something while the session was being checked.
    if (op !== this.token) return;
    if (known) {
      const before = Q.current(queue)?.key;
      if (queue.items.some((i) => !known.has(i.trackId))) queue = Q.removeWhere(queue, (i) => !known.has(i.trackId));
      if (Q.current(queue)?.key !== before) position = 0;
    }
    const rate = within(session.rate, 0.5, 2, 1);
    const volume = within(session.volume, 0, 1, 1);
    this.deps.audio.defaultPlaybackRate = rate;
    this.deps.audio.volume = volume;
    this.set({
      queue, rate, volume, context: session.context ?? null,
      repeat: session.repeat === 'all' || session.repeat === 'one' ? session.repeat : 'off',
    });
    if (Q.current(queue)) await this.load(false, position);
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
    this.loading = null;
    this.markReady();
    this.wantsPlay = false;
    this.deps.audio.pause();
    this.deps.audio.removeAttribute('src');
    this.deps.audio.load();
    for (const id of [...this.cache.keys()]) this.evict(id);
    this.set({ status: 'idle', track: null, position: 0, duration: 0, error: null });
    this.persist();
  }

  private load(autoplay: boolean, position = 0, userResume = false): Promise<PlayResult> {
    this.interruptedAt = null;
    this.pending = null;
    const item = Q.current(this.snap.queue);
    if (!item) return Promise.resolve(no('no-track'));
    const token = ++this.token;
    this.loading = null;
    this.stale = false;
    this.settleReady?.();
    this.wantsPlay = autoplay;
    this.positionKey = item.key;
    const ready = this.cache.get(item.trackId);
    if (ready) return this.start(ready, token, position);
    // Silence the old track while the new one is fetched.
    this.set({ status: 'loading', error: null, position });
    this.deps.audio.pause();
    const failed = (reason: PlayFailure, message: string) => {
      if (token !== this.token) return no('superseded');
      this.loading = null;
      // Asking to resume one particular song must not quietly play a different one.
      this.fail(message, !userResume && this.askedToken !== token);
      if (token === this.token) void this.describe(item.trackId, token);
      return no(reason, message);
    };
    const result: Promise<PlayResult> = withTimeout(this.prepare(item.trackId), this.timeoutMs).then(
      (prepared) => {
        if (token !== this.token) return no('superseded');
        if (!prepared) return failed('missing', 'This file is no longer in storage. Import it again to restore it.');
        this.loading = null;
        // "Start over" or a seek may have moved the position while the file was being read.
        return this.start(prepared, token, this.snap.position);
      },
      () => failed('storage', 'Could not read this file from storage.'),
    );
    this.loading = { token, trackId: item.trackId, result };
    return result;
  }

  /** Keep a song that could not be loaded on screen, so it can be retried. */
  private async describe(id: string, token: number): Promise<void> {
    const track = await this.deps.getTrack(id).catch(() => undefined);
    if (track && token === this.token) this.set({ track, duration: track.duration });
  }

  private start({ track, url }: Prepared, token: number, position: number): Promise<PlayResult> {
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
    if (this.wantsPlay) return this.attemptPlay(token);
    return this.awaitReady(token).then(() => OK);
  }

  /** Resolves when the restored source reports metadata, or after a short wait if it never does. */
  private awaitReady(token: number): Promise<void> {
    this.deps.audio.load();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.settleReady === done) this.settleReady = null;
        // The source is assigned and waiting for a tap, so the controls must not look busy.
        if (token === this.token && this.snap.status === 'loading' && !this.wantsPlay) this.set({ status: 'ready' });
        resolve();
      };
      const timer = setTimeout(done, this.deps.readyMs ?? 2000);
      this.settleReady = done;
    });
  }

  private markReady(): void {
    if (this.snap.status === 'loading' && !this.wantsPlay && !this.loading) this.set({ status: 'ready' });
    this.settleReady?.();
  }

  private applyPendingSeek(): void {
    if (this.pendingSeek === null) return;
    const a = this.deps.audio;
    const target = a.duration > 0 ? Math.min(this.pendingSeek, a.duration) : this.pendingSeek;
    try { a.currentTime = target; } catch { return; }
    // Safari can ignore a seek made too early, so keep it until it has taken.
    if (Math.abs(a.currentTime - target) < 1) this.pendingSeek = null;
  }

  private attemptPlay(token: number, retried = false): Promise<PlayResult> {
    const result = this.runPlay(token, retried).finally(() => {
      if (this.pending?.result === result) this.pending = null;
    });
    this.pending = { token, result };
    return result;
  }

  private async runPlay(token: number, retried: boolean): Promise<PlayResult> {
    const a = this.deps.audio;
    try {
      // play() runs right here, inside the caller's gesture.
      await withTimeout(a.play(), this.timeoutMs);
    } catch (error) {
      if (token !== this.token) return no('superseded');
      // pause() was called while waiting: the listener's choice stands.
      if (!this.wantsPlay) return no('aborted');
      const name = (error as DOMException).name;
      if (name === 'TimeoutError') {
        if (!a.paused && this.snap.status === 'playing') return OK;
        this.stale = true;
        return this.halt('timeout', 'Playback did not start. Tap play to try again.');
      }
      if (name === 'NotAllowedError') return this.halt('blocked', 'Your browser blocked autoplay. Tap play to continue.');
      if (name === 'AbortError') {
        if (!retried) return this.runPlay(token, true);
        this.stale = true;
        return this.halt('aborted', 'Playback was interrupted. Tap play to try again.');
      }
      // InvalidStateError, or a URL the system has thrown away: read the file once more.
      if (!retried) return this.recover(token);
      const message = 'This browser cannot play this file.';
      this.fail(message);
      return no('unsupported', message);
    }
    if (token !== this.token) return no('superseded');
    return a.paused ? no('aborted') : OK;
  }

  /** Stop waiting and leave the controls usable. */
  private halt(reason: PlayFailure, message: string): PlayResult {
    this.wantsPlay = false;
    this.deps.audio.pause();
    this.set({ status: 'paused', error: message });
    this.persist();
    return no(reason, message);
  }

  /** Replace a dead object URL with a fresh one and try again. A media error and a rejected play() share it. */
  private recover(token: number): Promise<PlayResult> {
    if (this.recovery?.token === token) return this.recovery.result;
    const result = this.reread(token).finally(() => {
      if (this.recovery?.result === result) this.recovery = null;
    });
    this.recovery = { token, result };
    return result;
  }

  private async reread(token: number): Promise<PlayResult> {
    const item = Q.current(this.snap.queue);
    if (!item) return no('no-track');
    this.discard(item.trackId);
    let prepared: Prepared | null = null;
    try { prepared = await withTimeout(this.prepare(item.trackId), this.timeoutMs); } catch { /* reported below */ }
    if (token !== this.token) return no('superseded');
    if (!prepared) {
      const message = 'This file is no longer in storage. Import it again to restore it.';
      this.fail(message);
      return no('missing', message);
    }
    this.pendingSeek = this.snap.position > 0 ? this.snap.position : null;
    this.stale = false;
    this.deps.audio.src = prepared.url;
    this.deps.audio.playbackRate = this.snap.rate;
    return this.wantsPlay ? this.runPlay(token, true) : OK;
  }

  private discard(id: string): void {
    const hit = this.cache.get(id);
    if (!hit) return;
    this.deps.revokeUrl(hit.url);
    this.cache.delete(id);
  }

  private rewind(): void {
    this.pendingSeek = null;
    this.lastTime = 0;
    this.listened = 0;
    this.counted = false;
    // Set the position even when nothing is loaded yet, so a reload starts from zero.
    this.set({ position: 0 });
    if (this.snap.status === 'ended') this.set({ status: 'paused' });
    if (this.snap.track?.id === Q.current(this.snap.queue)?.trackId) {
      try { this.deps.audio.currentTime = 0; } catch { /* nothing loaded */ }
    }
    this.persist();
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
    const prepared = { track, blob, url: this.deps.createUrl(blob) };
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
    // While another file is loading, or before a restored position is applied, the clock is not ours.
    if (this.loading) return;
    if (this.pendingSeek !== null) {
      if (a.paused) return;
      this.applyPendingSeek();
      if (this.pendingSeek !== null) return;
    }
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
    // A late event from the previous source.
    if (this.loading || this.snap.status === 'loading' || this.snap.status === 'idle') return;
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
      this.wantsPlay = true;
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
    if (!this.deps.audio.error || !this.snap.track || this.loading) return;
    const code = this.deps.audio.error.code;
    // Once per source: the URL may simply have gone stale while the app was suspended.
    if (!this.stale && this.snap.status !== 'error') {
      this.stale = true;
      // Before the listener asks, stay quiet: resume() reads the file again.
      if (!this.wantsPlay) {
        this.set({ status: 'paused' });
        return;
      }
      const track = this.snap.track.id;
      if (!this.recovered.has(track)) {
        this.recovered.add(track);
        this.pending = null;
        void this.recover(this.token);
        return;
      }
    }
    this.fail(code === 4 ? 'This format is not supported by your browser.' : 'This file appears to be damaged.');
  }

  private fail(message: string, mayskip = true): void {
    // One load fails once, however many events report it: otherwise it would skip two tracks.
    if (this.snap.status === 'error' && this.failedToken === this.token) return;
    this.failedToken = this.token;
    const resume = this.wantsPlay;
    this.failures++;
    this.pending = null;
    const canSkip = mayskip && resume && this.failures < Math.min(this.snap.queue.items.length, 3);
    const track = this.snap.track;
    this.set({ status: 'error', error: message, track: track && Q.current(this.snap.queue)?.trackId === track.id ? track : null });
    // Skip past a bad file, but give up rather than loop through a broken queue.
    if (canSkip) void this.next(true);
    else this.wantsPlay = false;
  }

  private get timeoutMs(): number {
    return this.deps.timeoutMs ?? 12_000;
  }
}

const within = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}
