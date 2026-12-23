/** Lock-screen / headset integration. Every call is optional because support varies. */
import type { AudioEngine, Snapshot } from '../audio/engine';
import { db } from '../../database/db';

export function attachMediaSession(engine: AudioEngine): void {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => void engine.play()],
    ['pause', () => engine.pause()],
    ['stop', () => engine.stop()],
    ['previoustrack', () => void engine.previous()],
    ['nexttrack', () => void engine.next()],
    ['seekto', (d) => { if (d.seekTime !== undefined) engine.seek(d.seekTime); }],
  ];
  // seekforward/seekbackward are deliberately left unset: on iOS they replace the
  // previous/next buttons on the lock screen.
  for (const [action, handler] of handlers) {
    try { ms.setActionHandler(action, handler); } catch { /* unsupported action */ }
  }

  let shownKey = '';
  let artUrl: string | null = null;
  let lastPosition = -10;

  const update = async (snap: Snapshot) => {
    const t = snap.track;
    ms.playbackState = !t ? 'none' : snap.status === 'playing' || snap.status === 'buffering' ? 'playing' : 'paused';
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
    if (!ms.setPositionState || !snap.duration) return;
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

  let previous = engine.getSnapshot();
  engine.subscribe(() => {
    const snap = engine.getSnapshot();
    const changed = snap.track !== previous.track || snap.status !== previous.status;
    if (changed) void update(snap);
    position(snap, changed || snap.rate !== previous.rate || snap.duration !== previous.duration);
    previous = snap;
  });
}
