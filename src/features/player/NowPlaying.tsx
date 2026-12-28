import { Lyrics } from './Lyrics';
import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, ListMusic, MoreHorizontal, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, X,
} from 'lucide-react';
import { engine, usePlayer, volumeSupported } from '../../services/audio';
import { db } from '../../database/db';
import { createPlaylist } from '../../services/storage/repository';
import { useLibrary } from '../../stores/library';
import { useSettings } from '../../stores/settings';
import { attempt, useUi } from '../../stores/ui';
import { current, upcoming } from '../../services/audio/queue';
import { formatTime } from '../../utils/format';
import { Artwork } from '../../components/Artwork';
import { SortableList } from '../../components/SortableList';
import { Button, FavButton, IconButton } from '../../components/ui';

function SeekBar() {
  const position = usePlayer((s) => Math.floor(s.position));
  const duration = usePlayer((s) => s.duration);
  const [drag, setDrag] = useState<number | null>(null);
  const value = drag ?? Math.min(position, duration);
  const commit = () => { if (drag !== null) { engine.seek(drag); setDrag(null); } };
  const input = useRef<HTMLInputElement>(null);
  // The native "change" event follows the last movement. iOS can send that movement after
  // touchend, which would leave the counter stuck on the dragged value.
  useEffect(() => {
    const el = input.current!;
    const done = () => { engine.seek(Number(el.value)); setDrag(null); };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return (
    <div>
      <input
        ref={input} type="range" className="slider" min={0} max={duration || 1} step={1} value={value}
        style={{ '--fill': `${duration ? (value / duration) * 100 : 0}%` } as React.CSSProperties}
        aria-label="Seek" aria-valuetext={`${formatTime(value)} of ${formatTime(duration)}`}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} onTouchEnd={commit}
      />
      <div className="flex justify-between text-xs tabular-nums text-muted">
        <span data-testid="elapsed">{formatTime(value)}</span>
        <span title="Time remaining">-{formatTime(Math.max(duration - value, 0))}</span>
        <span data-testid="total">{formatTime(duration)}</span>
      </div>
    </div>
  );
}

function Controls() {
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const loading = usePlayer((s) => s.status === 'loading' || s.status === 'buffering');
  const shuffled = usePlayer((s) => s.queue.shuffled);
  const repeat = usePlayer((s) => s.repeat);
  return (
    <div className="flex items-center justify-between">
      <IconButton label="Shuffle" aria-pressed={shuffled} className={shuffled ? 'toggled' : 'text-muted'}
        onClick={() => engine.setShuffle(!shuffled)}><Shuffle /></IconButton>
      <IconButton label="Previous track" className="!h-14 !w-14" onClick={() => void engine.previous()}>
        <SkipBack className="h-8 w-8 fill-current" />
      </IconButton>
      <button type="button" className={`play-btn ${loading ? 'animate-pulse' : ''}`} aria-label={playing ? 'Pause' : 'Play'} onClick={() => engine.toggle()}>
        {playing ? <Pause className="h-8 w-8 fill-current" /> : <Play className="h-8 w-8 translate-x-0.5 fill-current" />}
      </button>
      <IconButton label="Next track" className="!h-14 !w-14" onClick={() => void engine.next()}>
        <SkipForward className="h-8 w-8 fill-current" />
      </IconButton>
      <IconButton label={`Repeat: ${repeat}`} aria-pressed={repeat !== 'off'} className={repeat !== 'off' ? 'toggled' : 'text-muted'}
        onClick={() => engine.cycleRepeat()}>{repeat === 'one' ? <Repeat1 /> : <Repeat />}</IconButton>
    </div>
  );
}

function QueueView() {
  const queue = usePlayer((s) => s.queue);
  const byId = useLibrary((s) => s.byId);
  const now = current(queue);
  const next = upcoming(queue);
  const title = (id: string) => byId.get(id)?.title ?? 'Unavailable song';
  const row = (trackId: string) => {
    const t = byId.get(trackId);
    return (
      <span className="flex items-center gap-3">
        <Artwork id={t?.artworkId} className="h-11 w-11 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{title(trackId)}</span>
          <span className="block truncate text-xs text-muted">{t?.artist}</span>
        </span>
      </span>
    );
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="queue">
      {now && (<><h3 className="queue-heading">Now playing</h3><div className="text-accent">{row(now.trackId)}</div></>)}
      <div className="flex items-center justify-between">
        <h3 className="queue-heading">Up next ({next.length})</h3>
        <div className="flex gap-2">
          <Button disabled={!queue.items.length} onClick={() => useUi.getState().open({
            type: 'prompt', title: 'Save queue as playlist', initial: 'My queue', action: 'Save',
            run: (name) => attempt(() => createPlaylist(name, queue.items.map((i) => i.trackId)), 'Playlist saved'),
          })}>Save</Button>
          <Button disabled={!next.length} onClick={() => engine.clearUpcoming()}>Clear</Button>
        </div>
      </div>
      <SortableList
        items={next.slice(0, 200)}
        keyOf={(i) => i.key}
        labelOf={(i) => title(i.trackId)}
        onMove={(from, to) => engine.moveUpcoming(from, to)}
        render={(item) => (
          <div className="flex items-center">
            <button type="button" className="min-h-14 min-w-0 flex-1 text-left" onClick={() => void engine.jumpTo(item.key)}>{row(item.trackId)}</button>
            <IconButton label={`Remove ${title(item.trackId)} from queue`} className="text-muted" onClick={() => engine.removeFromQueue(item.key)}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        )}
      />
      {next.length > 200 && <p className="py-3 text-center text-xs text-muted">And {next.length - 200} more</p>}
    </div>
  );
}

export function NowPlaying() {
  const open = useUi((s) => s.playerOpen);
  const track = usePlayer((s) => s.track);
  return open && track ? <Player /> : null;
}

function SleepTimer() {
  const sleep = usePlayer((s) => s.sleep ?? null);
  const left = usePlayer((s) => (typeof s.sleep === 'number' ? Math.max(1, Math.ceil((s.sleep - Date.now()) / 60_000)) : 0));
  return (
    <label className="flex items-center justify-center gap-2 text-sm text-muted">
      Sleep timer
      <select className="chip" value={sleep === null ? '' : sleep === 'track' ? 'track' : 'on'} onChange={(e) => {
        const v = e.target.value;
        engine.setSleep(v === '' ? null : v === 'track' ? 'track' : Number(v));
      }}>
        <option value="">Off</option>
        {left > 0 && <option value="on" disabled>{left} min left</option>}
        {[5, 15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
        <option value="track">End of this track</option>
      </select>
    </label>
  );
}

function Player() {
  const trackKey = usePlayer((s) => s.track?.id);
  const track = usePlayer((s) => s.track)!;
  const playing = usePlayer((s) => s.status === 'playing');
  const volume = usePlayer((s) => s.volume);
  const rate = usePlayer((s) => s.rate);
  const error = usePlayer((s) => s.error);
  const tint = useSettings((s) => s.tintPlayer);
  const close = () => useUi.getState().setPlayerOpen(false);
  const ref = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<'art' | 'queue' | 'lyrics'>('art');
  const [color, setColor] = useState<string | null>(null);
  const swipe = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let live = true;
    void (track.artworkId ? db.artwork.get(track.artworkId) : Promise.resolve(undefined))
      .then((a) => live && setColor(a?.color ?? null));
    return () => { live = false; };
  }, [track.artworkId]);

  const quality = [
    track.codec,
    track.bitrate && !track.lossless ? `${Math.round(track.bitrate / 1000)} kbps` : '',
    track.sampleRate ? `${(track.sampleRate / 1000).toFixed(1)} kHz` : '',
    track.lossless ? 'Lossless' : '',
  ].filter(Boolean).join(' · ');

  return (
    <dialog ref={ref} className="player" aria-label="Now playing" onCancel={(e) => { e.preventDefault(); close(); }}
      style={tint && color ? ({ '--tint': color } as React.CSSProperties) : undefined}>
      <div className="player-body">
        <div className="flex items-center justify-between"
          onTouchStart={(e) => { swipe.current = e.touches[0]!.clientY; }}
          onTouchEnd={(e) => { if (swipe.current !== null && e.changedTouches[0]!.clientY - swipe.current > 70) close(); swipe.current = null; }}>
          <IconButton label="Minimise player" onClick={close}><ChevronDown /></IconButton>
          <p className="text-xs font-semibold tracking-widest text-muted uppercase">{view === 'queue' ? 'Queue' : 'Now playing'}</p>
          <IconButton label="More options" onClick={() => useUi.getState().open({ type: 'trackMenu', trackId: track.id })}><MoreHorizontal /></IconButton>
        </div>

        <div className="player-main" data-view={view}>
          {view === 'art' && (
            <div className="player-art">
              <Artwork key={track.id} id={track.artworkId} size="full" className={`artwork-hero ${playing ? '' : 'paused'}`} />
            </div>
          )}
          {view === 'queue' && <QueueView />}
          {view === 'lyrics' && <Lyrics key={track.id} text={track.lyrics} />}

          <div className="player-controls">
            <div className="flex items-center gap-3">
              <div key={track.id} className="track-in min-w-0 flex-1">
                <h2 className="truncate text-2xl font-bold tracking-tight" data-testid="player-title">{track.title}</h2>
                <p className="truncate text-muted">{track.artist}</p>
                <p className="truncate text-xs text-muted">{track.album}</p>
              </div>
              <FavButton type="song" id={track.id} name={track.title} />
            </div>
            {error && <p className="text-sm text-error" role="alert">{error}</p>}
            <SeekBar key={trackKey} />
            <Controls />
            <SleepTimer />
            {volumeSupported && (
              <label className="flex items-center gap-3 text-muted">
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <input type="range" className="slider" min={0} max={1} step={0.01} value={volume} aria-label="Volume"
                  style={{ '--fill': `${volume * 100}%` } as React.CSSProperties}
                  onChange={(e) => engine.setVolume(Number(e.target.value))} />
              </label>
            )}
            <div className="flex items-center justify-between gap-2">
              <button type="button" className="chip" aria-label={`Playback speed ${rate}×. Change speed`} onClick={() => {
                const speeds = [0.75, 1, 1.25, 1.5, 2];
                engine.setRate(speeds[(speeds.indexOf(rate) + 1) % speeds.length]!);
              }}>{rate}×</button>
              <span className="min-w-0 flex-1 truncate text-center text-[0.7rem] text-muted">{quality}</span>
              {track.lyrics && (
                <button type="button" className="chip" aria-pressed={view === 'lyrics'} onClick={() => setView(view === 'lyrics' ? 'art' : 'lyrics')}>Lyrics</button>
              )}
              <IconButton label="Queue" aria-pressed={view === 'queue'} className={view === 'queue' ? 'toggled' : ''}
                onClick={() => setView(view === 'queue' ? 'art' : 'queue')}><ListMusic /></IconButton>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
