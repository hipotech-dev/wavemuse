/**
 * The only place that touches navigator.mediaSession: lock screen, Control Center and headset
 * controls. Every call is optional because support varies.
 */
import type { AudioEngine, Snapshot } from '../audio/engine';
import { db } from '../../database/db';

export function attachMediaSession(engine: AudioEngine, decks?: EventTarget): void {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  // Without this Safari may treat the element as incidental sound. Safari 16.4+ only.
  const audioSession = (navigator as { audioSession?: { type: string } }).audioSession;
  if (audioSession) audioSession.type = 'playback';

  const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
    ['play', () => void engine.play()],
    ['pause', () => engine.pause()],
    // A track skip from the lock screen starts playback, even when paused.
    ['previoustrack', () => void engine.previous(true)],
    ['nexttrack', () => void engine.next(true)],
    ['seekto', (d) => { if (d.seekTime !== undefined) engine.seek(d.seekTime); }],
    // Cleared explicitly: on iOS the skip buttons take the place of previous/next.
    ['seekbackward', null],
    ['seekforward', null],
  ];
  // iOS can ignore handlers set before the element is actually playing, so they are set again
  // each time playback starts. Setting replaces the old handler; nothing accumulates.
  const register = () => {
    for (const [action, handler] of handlers) {
      try { ms.setActionHandler(action, handler); } catch { /* unsupported action */ }
    }
  };
  register();
  // iOS can fall back to skip-10-seconds buttons when the sounding element changes, and may
  // ignore a handler that looks unchanged. Removing previous/next first makes it look again.
  const refresh = () => {
    for (const action of ['previoustrack', 'nexttrack'] as const) {
      try { ms.setActionHandler(action, null); } catch { /* unsupported action */ }
    }
    register();
  };

  let shownKey = '';
  let artUrl: string | null = null;
  let lastPosition = -10;

  const update = async (snap: Snapshot) => {
    const t = snap.track;
    // While the next file loads, keep the current state so the play button does not flicker.
    if (!t) ms.playbackState = 'none';
    else if (snap.status === 'playing' || snap.status === 'buffering') ms.playbackState = 'playing';
    else if (snap.status !== 'loading' || ms.playbackState === 'none') ms.playbackState = 'paused';
    if (!t) { ms.metadata = null; shownKey = ''; return; }
    const key = [t.id, t.title, t.artist, t.album, t.artworkId].join('|');
    if (key !== shownKey && 'MediaMetadata' in window) {
      shownKey = key;
      const base = { title: t.title, artist: t.artist, album: t.album };
      const fallback = [{ src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }];
      ms.metadata = new MediaMetadata({ ...base, artwork: fallback });
      const art = t.artworkId ? await db.artwork.get(t.artworkId) : undefined;
      if (shownKey !== key) return;
      if (artUrl) URL.revokeObjectURL(artUrl);
      artUrl = art ? URL.createObjectURL(art.full) : null;
      if (artUrl) ms.metadata = new MediaMetadata({ ...base, artwork: [{ src: artUrl, type: art!.full.type }] });
    }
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
        position: Math.min(snap.position, snap.duration),
        playbackRate: snap.rate,
      });
    } catch { /* invalid state during track swaps */ }
  };

  // Tell the lock screen again that music is playing. Setting the same value may be ignored,
  // so it is changed and changed back. The second pass covers a late update from iOS.
  const reassert = () => {
    const snap = engine.getSnapshot();
    if (snap.status !== 'playing') return;
    ms.playbackState = 'paused';
    ms.playbackState = 'playing';
    refresh();
    position(snap, true);
  };
  decks?.addEventListener('released', () => { reassert(); setTimeout(reassert, 600); });

  let previous = engine.getSnapshot();
  engine.subscribe(() => {
    const snap = engine.getSnapshot();
    const changed = snap.track !== previous.track || snap.status !== previous.status;
    if (snap.status === 'playing' && previous.status !== 'playing') refresh();
    if (changed) void update(snap);
    position(snap, changed || snap.rate !== previous.rate || snap.duration !== previous.duration);
    previous = snap;
  });
}
