/**
 * Two <audio> decks behind the AudioLike interface, so the engine stays the only playback owner.
 * The standby deck buffers the next track. Near the end the active deck emits "transition"; the
 * engine advances and sets `src`, which swaps decks. Fade gain is read from the incoming deck's
 * media clock; the interval only samples it.
 *
 * Used wherever element volume is settable. With both settings off, nothing is preloaded and
 * playback stays on one element.
 */
import type { AudioLike } from './engine';

export interface TransitionSettings { gapless: boolean; crossfade: boolean; crossfadeSeconds: number }

const TICK_MS = 25;
/** Gapless only: start this early to cover the element's start-up delay. */
const LEAD_S = 0.06;
/** A few silent samples, used to unlock the second element inside a tap. */
const SILENCE = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQQAAAAAAAAA';
const EVENTS = ['playing', 'pause', 'waiting', 'loadedmetadata', 'durationchange', 'canplay', 'timeupdate', 'seeked', 'ended', 'error'];

export class DeckAudio extends EventTarget implements AudioLike {
  private active: HTMLAudioElement;
  private standby: HTMLAudioElement;
  private master = 1;
  private rate = 1;
  /** Seconds of overlap requested by the transition now in progress. */
  private overlap = 0;
  private fadeLength = 0;
  private fading = false;
  private swapped = false;
  private nextUrl: string | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(a: HTMLAudioElement, b: HTMLAudioElement, private settings: () => TransitionSettings) {
    super();
    this.active = a;
    this.standby = b;
    b.preload = 'auto';
    for (const el of [a, b]) {
      for (const name of EVENTS) el.addEventListener(name, () => {
        if (el !== this.active) {
          // iOS can take the other deck stopping as the whole app pausing.
          if (name === 'pause' || name === 'ended') this.dispatchEvent(new Event('released'));
          // The other deck may only sound during a fade or a gapless tail. iOS can resume it
          // by itself after an interruption, so silence it here.
          if (!this.fading && !el.paused && el.src !== SILENCE && !(el.duration - el.currentTime <= 0.2)) el.pause();
          return;
        }
        // A system pause or the end of the incoming track must not leave the old one sounding.
        if (name === 'pause' || name === 'ended') this.settle();
        if (name === 'pause') { this.stopTimer(); this.standby.pause(); }
        if (name === 'playing') this.timer ??= setInterval(() => this.tick(), TICK_MS);
        this.dispatchEvent(new Event(name));
      });
    }
  }

  preloadNext(url: string | null): void {
    this.nextUrl = url;
    this.buffer();
  }

  /** iOS only lets an element start by itself later if it was first played during a tap. */
  prime(): void {
    const el = this.standby;
    if (el.getAttribute('src')) return;
    el.src = SILENCE;
    el.muted = true;
    el.play().catch(() => undefined);
    el.pause();
    el.muted = false;
  }

  private buffer(): void {
    // The standby deck is still sounding during a fade.
    if (this.fading) return;
    const { gapless, crossfade } = this.settings();
    const url = gapless || crossfade ? this.nextUrl : null;
    if (!url) {
      // Keep the silent file, and let a gapless tail finish.
      if (this.standby.src !== SILENCE && this.standby.paused) this.clear(this.standby);
      return;
    }
    // Let the tail of the previous track finish before reusing its element.
    if (this.standby.src === url || (!this.standby.paused && !this.standby.ended)) return;
    this.standby.src = url;
    this.standby.load();
  }

  get src() { return this.active.src; }
  set src(url: string) {
    const overlap = this.overlap;
    this.overlap = 0;
    this.settle();
    const { gapless, crossfade } = this.settings();
    const ready = (gapless || crossfade) && this.standby.src === url && !this.standby.error;
    this.swapped = ready;
    if (!ready) { this.active.src = url; return; }
    const old = this.active;
    this.active = this.standby;
    this.standby = old;
    this.active.currentTime = 0;
    this.active.playbackRate = this.rate;
    this.fading = overlap > 0;
    this.fadeLength = overlap;
    this.active.volume = this.fading ? 0 : this.master;
    // A manual skip or a gapless hand-off does not fade. Gapless lets the old tail finish.
    if (!this.fading && !(old.duration - old.currentTime <= LEAD_S * 2)) old.pause();
    queueMicrotask(() => this.dispatchEvent(new Event('durationchange')));
  }

  async play(): Promise<void> {
    try {
      await this.active.play();
    } catch (error) {
      if (!this.swapped || (error as DOMException).name !== 'NotAllowedError') throw error;
      // The second deck was blocked: fall back to the one the user already unlocked.
      const url = this.active.src;
      this.fading = false;
      [this.active, this.standby] = [this.standby, this.active];
      this.clear(this.standby);
      this.active.src = url;
      this.active.volume = this.master;
      this.swapped = false;
      await this.active.play();
    }
  }

  pause(): void { this.settle(); this.stopTimer(); this.active.pause(); }
  load(): void { if (!this.swapped) this.active.load(); }
  removeAttribute(name: string): void { this.settle(); this.active.removeAttribute(name); this.clear(this.standby); }

  get currentTime() { return this.active.currentTime; }
  set currentTime(t: number) { this.settle(); this.active.currentTime = t; }
  get duration() { return this.active.duration; }
  get paused() { return this.active.paused; }
  get error() { return this.active.error; }
  get volume() { return this.master; }
  set volume(v: number) { this.master = v; this.active.volume = v; if (this.fading) this.tick(); }
  get playbackRate() { return this.rate; }
  set playbackRate(r: number) { this.rate = r; this.active.playbackRate = r; this.standby.playbackRate = r; }
  get defaultPlaybackRate() { return this.active.defaultPlaybackRate; }
  set defaultPlaybackRate(r: number) { this.rate = r; this.active.defaultPlaybackRate = r; this.standby.defaultPlaybackRate = r; }
  get preload() { return this.active.preload; }
  set preload(v: string) { this.active.preload = v as HTMLMediaElement['preload']; }

  private clear(el: HTMLAudioElement): void {
    if (!el.getAttribute('src')) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
  }

  /** End any fade at once: old deck silent, current deck at full volume. */
  private settle(): void {
    if (!this.fading) return;
    this.fading = false;
    this.standby.pause();
    this.active.volume = this.master;
  }

  private stopTimer(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private tick(): void {
    const { active: a, standby: b } = this;
    if (this.fading) {
      const p = Math.min(a.currentTime / this.fadeLength, 1);
      if (p >= 1 || b.ended) return this.settle();
      // Equal-power curves, so loudness holds through the middle.
      a.volume = this.master * Math.sin((p * Math.PI) / 2);
      b.volume = this.master * Math.cos((p * Math.PI) / 2);
      return;
    }
    // Picks up a setting changed in the middle of a track.
    this.buffer();
    const s = this.settings();
    if ((!s.gapless && !s.crossfade) || a.paused || !this.nextUrl || b.src !== this.nextUrl || b.error) return;
    if (!Number.isFinite(a.duration)) return;
    // Short tracks get a shorter fade: at most a third of this one and half of the next.
    const fade = s.crossfade
      ? Math.min(s.crossfadeSeconds, a.duration / this.rate / 3, (b.duration || Infinity) / this.rate / 2) : 0;
    const left = (a.duration - a.currentTime) / this.rate;
    if (left > (fade || LEAD_S)) return;
    this.overlap = fade * this.rate;
    this.dispatchEvent(new Event('transition'));
    this.overlap = 0;
  }
}
