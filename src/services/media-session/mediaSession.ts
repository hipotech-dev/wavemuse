/**
 * The only place that touches navigator.mediaSession: lock screen, Control Center and headset
 * controls. Every call is optional because support varies.
 */
import type { AudioEngine, Snapshot } from '../audio/engine';
import { db } from '../../database/db';

const ACTIONS: MediaSessionAction[] = ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward'];

let detachCurrent: (() => void) | null = null;

/** Returns a function that removes every handler and listener. Attaching again replaces. */
export function attachMediaSession(engine: AudioEngine, decks?: EventTarget): () => void {
  detachCurrent?.();
  detachCurrent = null;
  if (!('mediaSession' in navigator)) return () => undefined;
  const ms = navigator.mediaSession;
  // Without this Safari may treat the element as incidental sound. Safari 16.4+ only.
  const audioSession = (navigator as { audioSession?: { type: string } }).audioSession;
  if (audioSession) audioSession.type = 'playback';

  const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
    ['play', () => void engine.resume()],
    ['pause', () => engine.pause()],
    // A track skip from the lock screen starts playback, even when paused.
    ['previoustrack', () => void engine.previous(true)],
    ['nexttrack', () => void engine.next(true)],
    ['seekto', (d) => { if (d.seekTime !== undefined) engine.seek(d.seekTime); }],
    // Cleared explicitly: on iOS the skip buttons take the place of previous/next.
    ['seekbackward', null],
    ['seekforward', null],
  ];
  const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try { ms.setActionHandler(action, handler); } catch { /* unsupported action */ }
  };
  // iOS can ignore handlers set before the element is actually playing, so they are set again
  // each time playback starts. Setting replaces the old handler; nothing accumulates.
  const register = () => { for (const [action, handler] of handlers) setHandler(action, handler); };
  register();

  let shownKey = '';
  let artUrl: string | null = null;
  let lastPosition = -10;
  let attached = true;

  const releaseArt = () => {
    if (artUrl) URL.revokeObjectURL(artUrl);
    artUrl = null;
  };

  const update = async (snap: Snapshot) => {
    const t = snap.track;
    // While the next file loads, keep the current state so the play button does not flicker.
    if (!t) ms.playbackState = 'none';
    else if (snap.status === 'playing' || snap.status === 'buffering') ms.playbackState = 'playing';
    else if (snap.status !== 'loading' || ms.playbackState === 'none') ms.playbackState = 'paused';
    if (!t) { ms.metadata = null; shownKey = ''; releaseArt(); return; }
    const key = [t.id, t.title, t.artist, t.album, t.artworkId].join('|');
    if (key === shownKey || !('MediaMetadata' in window)) return;
    shownKey = key;
    const base = { title: t.title, artist: t.artist, album: t.album };
    const fallback = [{ src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }];
    ms.metadata = new MediaMetadata({ ...base, artwork: fallback });
    let art;
    // Unreadable artwork leaves the app icon on the card.
    try { art = t.artworkId ? await db.artwork.get(t.artworkId) : undefined; } catch { return; }
    if (!attached || shownKey !== key) return;
    releaseArt();
    if (!art) return;
    artUrl = URL.createObjectURL(art.full);
    ms.metadata = new MediaMetadata({ ...base, artwork: [{ src: artUrl, type: art.full.type }] });
  };

  const position = (snap: Snapshot, force: boolean) => {
    if (!ms.setPositionState) return;
    if (!snap.track || !snap.duration) {
      // Do not leave the previous track's progress bar behind.
      try { ms.setPositionState(); } catch { /* unsupported */ }
      lastPosition = -10;
      return;
    }
    if (!force && Math.abs(snap.position - lastPosition) < 1) return;
    lastPosition = snap.position;
    try {
      ms.setPositionState({
        duration: snap.duration,
        position: Math.min(Math.max(snap.position, 0), snap.duration),
        playbackRate: snap.rate,
      });
    } catch { /* invalid state during track swaps */ }
  };

  // Tell the lock screen again that music is playing. Setting the same value may be ignored,
  // so it is changed and changed back. The second pass covers a late update from iOS.
  const reassert = () => {
    const snap = engine.getSnapshot();
    if (!attached || snap.status !== 'playing') return;
    ms.playbackState = 'paused';
    ms.playbackState = 'playing';
    position(snap, true);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const released = () => { reassert(); clearTimeout(timer); timer = setTimeout(reassert, 600); };
  decks?.addEventListener('released', released);

  let previous = engine.getSnapshot();
  const sync = () => {
    const snap = engine.getSnapshot();
    const changed = snap.track !== previous.track || snap.status !== previous.status;
    if (snap.status === 'playing' && previous.status !== 'playing') register();
    if (changed) void update(snap);
    position(snap, changed || snap.rate !== previous.rate || snap.duration !== previous.duration);
    previous = snap;
  };
  const unsubscribe = engine.subscribe(sync);
  // A session restored before this point still belongs on the card.
  if (previous.track) { void update(previous); position(previous, true); }

  const detach = () => {
    if (!attached) return;
    attached = false;
    unsubscribe();
    clearTimeout(timer);
    decks?.removeEventListener('released', released);
    for (const action of ACTIONS) setHandler(action, null);
    ms.metadata = null;
    ms.playbackState = 'none';
    releaseArt();
  };
  detachCurrent = detach;
  return detach;
}
