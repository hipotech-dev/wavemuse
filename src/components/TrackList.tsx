import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Check, CheckSquare, ListEnd, ListPlus, MoreHorizontal, Play, Shuffle, Trash2 } from 'lucide-react';
import type { PlayContext, Track } from '../types';
import { engine, usePlayer } from '../services/audio';
import { deleteTracks } from '../services/storage/repository';
import { useSettings } from '../stores/settings';
import { attempt, useUi } from '../stores/ui';
import { formatTime, plural } from '../utils/format';
import { Artwork } from './Artwork';
import { Button, FavButton, IconButton, WaveBars } from './ui';

interface RowProps {
  track: Track;
  onPlay: () => void;
  playlistId?: string;
  selected?: boolean;
  onSelect?: () => void;
  /** Section letter shown above the row for alphabetical grouping. */
  heading?: string;
}

export const TrackRow = memo(function TrackRow({ track, onPlay, playlistId, selected, onSelect, heading }: RowProps) {
  const active = usePlayer((s) => s.track?.id === track.id);
  const playing = usePlayer((s) => s.track?.id === track.id && s.status === 'playing');
  const showArt = useSettings((s) => s.showListArtwork);
  const selecting = !!onSelect;
  return (
    <>
      {heading && <h3 className="px-1 pt-3 pb-1 text-xs font-bold text-accent">{heading}</h3>}
      <div className={`row ${selected ? 'bg-elevated' : ''}`}>
        <button
          type="button"
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left"
          onClick={selecting ? onSelect : onPlay}
          aria-pressed={selecting ? selected : undefined}
          aria-current={active ? 'true' : undefined}
        >
          {selecting && (
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${selected ? 'border-transparent bg-[var(--accent)] text-black' : 'border-muted'}`}>
              {selected && <Check className="h-4 w-4" />}
            </span>
          )}
          {showArt && <Artwork id={track.artworkId} className="h-12 w-12 shrink-0" />}
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-[0.95rem] font-medium ${active ? 'text-accent' : ''}`}>{track.title}</span>
            <span className="block truncate text-xs text-muted">{track.artist} · {track.album}</span>
          </span>
          {active && <WaveBars playing={playing} />}
          <span className="text-xs tabular-nums text-muted">{formatTime(track.duration)}</span>
        </button>
        {!selecting && (
          <>
            <FavButton type="song" id={track.id} name={track.title} />
            <IconButton label={`More options for ${track.title}`} className="-mr-2 text-muted"
              onClick={() => useUi.getState().open({ type: 'trackMenu', trackId: track.id, playlistId })}>
              <MoreHorizontal className="h-5 w-5" />
            </IconButton>
          </>
        )}
      </div>
    </>
  );
});

interface ListProps {
  tracks: Track[];
  context?: PlayContext;
  playlistId?: string;
  headingFor?: (t: Track) => string;
}

/** Virtualised against the window, so libraries with thousands of songs stay smooth. */
export function TrackList({ tracks, context, playlistId, headingFor }: ListProps) {
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const top = (ref.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
    if (Math.abs(top - offset) > 1) setOffset(top);
  });
  const virtual = useWindowVirtualizer({
    count: tracks.length,
    estimateSize: () => 64,
    overscan: 8,
    scrollMargin: offset,
    getItemKey: (i) => tracks[i]!.id,
  });

  const ids = () => tracks.map((t) => t.id);
  const chosen = selection ? tracks.filter((t) => selection.has(t.id)).map((t) => t.id) : [];
  const toggle = (id: string) =>
    setSelection((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const confirmDelete = () =>
    useUi.getState().open({
      type: 'confirm',
      title: `Delete ${plural(chosen.length, 'song')}?`,
      message: 'The audio is removed from WaveMuse on this device. Your original files are not touched.',
      action: 'Delete',
      run: () => attempt(async () => {
        engine.removeTracks(chosen);
        await deleteTracks(chosen);
        setSelection(null);
      }, 'Deleted'),
    });

  if (!tracks.length) return null;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 py-2">
        {selection ? (
          <>
            <Button onClick={() => setSelection(null)}>Done</Button>
            <Button onClick={() => setSelection(new Set(chosen.length === tracks.length ? [] : ids()))}>
              {chosen.length === tracks.length ? 'Select none' : 'Select all'}
            </Button>
            <span className="flex-1 text-sm text-muted" role="status">{chosen.length} selected</span>
            <IconButton label="Add selected to queue" disabled={!chosen.length}
              onClick={() => { engine.addToQueue(chosen); setSelection(null); }}><ListEnd /></IconButton>
            <IconButton label="Add selected to playlist" disabled={!chosen.length}
              onClick={() => useUi.getState().open({ type: 'addToPlaylist', trackIds: chosen })}><ListPlus /></IconButton>
            <IconButton label="Delete selected" disabled={!chosen.length} className="text-error" onClick={confirmDelete}><Trash2 /></IconButton>
          </>
        ) : (
          <>
            <Button variant="primary" onClick={() => void engine.playTracks(ids(), 0, { shuffle: false, context })}>
              <Play className="h-4 w-4 fill-current" /> Play
            </Button>
            <Button onClick={() => void engine.playTracks(ids(), null, { shuffle: true, context })}>
              <Shuffle className="h-4 w-4" /> Shuffle
            </Button>
            <span className="flex-1" />
            <IconButton label="Select songs" onClick={() => setSelection(new Set())}><CheckSquare className="h-5 w-5" /></IconButton>
          </>
        )}
      </div>
      <div ref={ref} style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((row) => {
          const track = tracks[row.index]!;
          const letter = headingFor?.(track);
          const heading = letter && (row.index === 0 || headingFor!(tracks[row.index - 1]!) !== letter) ? letter : undefined;
          return (
            <div key={row.key} data-index={row.index} ref={virtual.measureElement}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${row.start - offset}px)` }}>
              <TrackRow
                track={track}
                heading={heading}
                playlistId={playlistId}
                selected={selection?.has(track.id)}
                onSelect={selection ? () => toggle(track.id) : undefined}
                onPlay={() => void engine.playTracks(ids(), row.index, { context })}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
