/** Wires the engine to the browser and the database. */
import { useRef, useSyncExternalStore } from 'react';
import { db } from '../../database/db';
import { sessionStore } from './session';
import { readAudio } from '../storage/blobStore';
import { recordPlay, recordRecent } from '../storage/repository';
import { attachMediaSession } from '../media-session/mediaSession';
import { useSettings } from '../../stores/settings';
import { toast } from '../../stores/ui';
import { DeckAudio } from './decks';
import { AudioEngine, type AudioLike, type Snapshot } from './engine';

const element = new Audio();
element.setAttribute('playsinline', '');

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);

/** Whether this browser accepts a volume change. Accepting it does not prove it is audible. */
export const decksSupported = (() => {
  // Probe the one real element, before any second deck exists.
  const original = element.volume;
  element.volume = 0.5;
  const settable = element.volume === 0.5;
  element.volume = original;
  return settable;
})();

/** The volume slider stays hidden on iOS until an audible change is confirmed there. */
export const volumeSupported = decksSupported && !isIOS;

/** A fade has not been confirmed by ear on iOS yet. */
export const fadeUnconfirmed = isIOS;

/**
 * iOS gets one element unless the listener opts in: with two, the lock screen can lose its
 * previous/next buttons. Kept in localStorage because it is needed before settings load.
 */
const TWO_PLAYERS = 'wavemuse.twoPlayers';
const optedIn = (() => { try { return localStorage.getItem(TWO_PLAYERS) === '1'; } catch { return false; } })();
export const canOptIn = isIOS && decksSupported;
export const twoPlayers = decksSupported && (!isIOS || optedIn);

/** Takes effect by reloading, so the audio elements are created afresh. */
export function setTwoPlayers(on: boolean): void {
  try { localStorage.setItem(TWO_PLAYERS, on ? '1' : '0'); } catch { return; }
  location.reload();
}

function player(): AudioLike {
  if (!twoPlayers) return element as unknown as AudioLike;
  const second = new Audio();
  second.setAttribute('playsinline', '');
  const decks = new DeckAudio(element, second, () => useSettings.getState());
  document.addEventListener('click', () => decks.prime(), { capture: true, once: true });
  return decks;
}

const audio = player();

export const engine = new AudioEngine({
  audio,
  getTrack: (id) => db.tracks.get(id),
  getAudio: (t) => readAudio(t.storageRef, t.mimeType),
  createUrl: (blob) => URL.createObjectURL(blob),
  revokeUrl: (url) => URL.revokeObjectURL(url),
  onPlayed: (id) => void recordPlay(id).catch(() => undefined),
  onContext: (c) => void recordRecent(c.type, c.id).catch(() => undefined),
  isHidden: () => document.hidden,
  existingIds: async (ids) => new Set((await db.tracks.where('id').anyOf(ids).primaryKeys()) as string[]),
  save: (session) => sessionStore.save(session),
});

let started = false;

export async function startPlayer(): Promise<void> {
  if (started) return;
  started = true;
  attachMediaSession(engine, audio instanceof DeckAudio ? audio : undefined);
  let lastError: string | null = null;
  engine.subscribe(() => {
    const { error } = engine.getSnapshot();
    if (error && error !== lastError) toast(error, 'error');
    lastError = error;
  });
  const flush = () => { if (engine.getSnapshot().track) engine.persist(); };
  window.addEventListener('pageshow', (e) => { if (e.persisted) void engine.resumeAfterInterruption(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else void engine.resumeAfterInterruption();
  });
  window.addEventListener('pagehide', flush);

  const saved = await sessionStore.load();
  // Never replace something the listener started while the session was being read.
  if (engine.getSnapshot().queue.items.length) return;
  if (saved) await engine.restore(saved);
  else {
    const { defaultRepeat, defaultShuffle, playbackRate } = useSettings.getState();
    engine.setShuffle(defaultShuffle);
    engine.setRepeat(defaultRepeat);
    engine.setRate(playbackRate);
  }
}

/** Subscribe to a slice of player state; components only re-render when their slice changes. */
export function usePlayer<T>(select: (s: Snapshot) => T): T {
  const last = useRef<T>(undefined as T);
  return useSyncExternalStore(engine.subscribe, () => {
    const value = select(engine.getSnapshot());
    if (!Object.is(value, last.current)) last.current = value;
    return last.current;
  });
}
