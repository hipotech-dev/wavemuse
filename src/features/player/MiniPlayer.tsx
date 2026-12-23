import { Pause, Play, SkipForward } from 'lucide-react';
import { engine, usePlayer } from '../../services/audio';
import { useUi } from '../../stores/ui';
import { Artwork } from '../../components/Artwork';
import { IconButton } from '../../components/ui';

function Progress() {
  const ratio = usePlayer((s) => (s.duration ? Math.min(s.position / s.duration, 1) : 0));
  return <span className="mini-progress" style={{ transform: `scaleX(${ratio})` }} aria-hidden="true" />;
}

export function MiniPlayer() {
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  if (!track) return null;
  return (
    <div className="mini" data-testid="mini-player">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left"
        onClick={() => useUi.getState().setPlayerOpen(true)} aria-label={`Open player: ${track.title} by ${track.artist}`}>
        <Artwork id={track.artworkId} className="h-11 w-11 shrink-0" />
        <span key={track.id} className="track-in min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold" data-testid="mini-title">{track.title}</span>
          <span className="block truncate text-xs text-muted">{track.artist}</span>
        </span>
      </button>
      <IconButton label={playing ? 'Pause' : 'Play'} onClick={() => engine.toggle()}>
        {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
      </IconButton>
      <IconButton label="Next track" onClick={() => void engine.next()}><SkipForward className="fill-current" /></IconButton>
      <Progress />
    </div>
  );
}
