import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Disc3, ImagePlus, ListEnd, ListPlus, ListStart, ListX, Pencil, Plus, Radio, Trash2, User } from 'lucide-react';
import { engine } from '../services/audio';
import { addToPlaylist, createPlaylist, deleteTracks, editTrack, removeFromPlaylist } from '../services/storage/repository';
import { saveArtwork } from '../services/metadata/artwork';
import { tagSchema } from '../services/metadata/schema';
import { similarTracks } from '../features/library/smart';
import { useLibrary } from '../stores/library';
import { attempt, toast, useUi } from '../stores/ui';
import { formatBytes, plural } from '../utils/format';
import { albumId, artistId } from '../utils/group';
import { Artwork } from './Artwork';
import { Button, Sheet } from './ui';

export function Dialogs() {
  const dialog = useUi((s) => s.dialog);
  const close = useUi((s) => s.close);
  if (!dialog) return null;
  switch (dialog.type) {
    case 'trackMenu': return <TrackMenu trackId={dialog.trackId} playlistId={dialog.playlistId} />;
    case 'addToPlaylist': return <AddToPlaylist trackIds={dialog.trackIds} />;
    case 'edit': return <EditTrack trackId={dialog.trackId} />;
    case 'confirm':
      return (
        <Sheet title={dialog.title} onClose={close}>
          <p className="text-sm text-muted">{dialog.message}</p>
          <div className="mt-5 flex justify-end gap-3">
            <Button onClick={close}>Cancel</Button>
            <Button variant="danger" onClick={() => { close(); void dialog.run(); }}>{dialog.action}</Button>
          </div>
        </Sheet>
      );
    case 'prompt': return <Prompt {...dialog} />;
  }
}

function Prompt({ title, initial, action, run }: { title: string; initial: string; action: string; run: (v: string) => unknown }) {
  const close = useUi((s) => s.close);
  const [value, setValue] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    close();
    void run(value.trim());
  };
  return (
    <Sheet title={title} onClose={close}>
      <form onSubmit={submit}>
        <input className="field" autoFocus maxLength={100} value={value} onChange={(e) => setValue(e.target.value)} aria-label={title} />
        <div className="mt-5 flex justify-end gap-3">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!value.trim()}>{action}</Button>
        </div>
      </form>
    </Sheet>
  );
}

function TrackMenu({ trackId, playlistId }: { trackId: string; playlistId?: string }) {
  const track = useLibrary((s) => s.byId.get(trackId));
  const { close, open, setPlayerOpen } = useUi.getState();
  const navigate = useNavigate();
  if (!track) return null;
  const go = (path: string) => { close(); setPlayerOpen(false); navigate(path); };
  const item = (icon: React.ReactNode, label: string, run: () => void, danger = false) => (
    <button type="button" className={`menu-item ${danger ? 'text-error' : ''}`} onClick={run}>{icon}{label}</button>
  );
  return (
    <Sheet title={track.title} onClose={close}>
      <p className="mb-2 truncate text-sm text-muted">
        {track.artist} · {track.codec || track.mimeType} · {formatBytes(track.fileSize)}
      </p>
      {item(<ListStart />, 'Play next', () => { engine.playNext([track.id]); close(); toast('Playing next'); })}
      {item(<ListEnd />, 'Add to queue', () => { engine.addToQueue([track.id]); close(); toast('Added to queue'); })}
      {item(<ListPlus />, 'Add to playlist', () => open({ type: 'addToPlaylist', trackIds: [track.id] }))}
      {item(<Radio />, 'Play similar songs', () => {
        const similar = similarTracks(track, useLibrary.getState().tracks);
        close();
        if (!similar.length) return toast('No similar songs yet. Similarity uses artist, album, genre and year.');
        void engine.playTracks([track.id, ...similar.map((t) => t.id)], 0, { shuffle: false });
      })}
      {item(<Disc3 />, 'Go to album', () => go(`/album/${encodeURIComponent(albumId(track))}`))}
      {item(<User />, 'Go to artist', () => go(`/artist/${encodeURIComponent(artistId(track))}`))}
      {item(<Pencil />, 'Edit details', () => open({ type: 'edit', trackId: track.id }))}
      {playlistId && item(<ListX />, 'Remove from playlist', () => { close(); void attempt(() => removeFromPlaylist(playlistId, track.id)); })}
      {item(<Trash2 />, 'Delete from library', () => open({
        type: 'confirm',
        title: 'Delete song?',
        message: `“${track.title}” is removed from WaveMuse on this device. Your original file is not touched.`,
        action: 'Delete',
        run: () => attempt(async () => { engine.removeTracks([track.id]); await deleteTracks([track.id]); }, 'Deleted'),
      }), true)}
    </Sheet>
  );
}

function AddToPlaylist({ trackIds }: { trackIds: string[] }) {
  const playlists = useLibrary((s) => s.playlists);
  const close = useUi((s) => s.close);
  const [name, setName] = useState('');
  const add = (id: string, label: string) => {
    close();
    void attempt(() => addToPlaylist(id, trackIds), `Added to ${label}`);
  };
  return (
    <Sheet title={`Add ${plural(trackIds.length, 'song')} to playlist`} onClose={close}>
      <form className="flex gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        close();
        void attempt(() => createPlaylist(name, trackIds), `Created ${name.trim()}`);
      }}>
        <input className="field flex-1" placeholder="New playlist name" aria-label="New playlist name" maxLength={100}
          value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!name.trim()}><Plus className="h-4 w-4" /> Create</Button>
      </form>
      <div className="mt-3">
        {playlists.map((p) => (
          <button key={p.id} type="button" className="menu-item" onClick={() => add(p.id, p.name)}>
            <ListPlus />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="text-xs text-muted">{plural(p.trackIds.length, 'song')}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function EditTrack({ trackId }: { trackId: string }) {
  const track = useLibrary((s) => s.byId.get(trackId));
  const close = useUi((s) => s.close);
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  if (!track) return null;
  const artworkId = cover === undefined ? track.artworkId : cover;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const tags = tagSchema.parse(form);
    close();
    void attempt(async () => {
      await editTrack(track.id, {
        title: tags.title || track.title,
        artist: tags.artist || 'Unknown artist',
        album: tags.album || 'Unknown album',
        albumArtist: tags.albumArtist,
        genre: tags.genre,
        year: tags.year,
        trackNo: tags.trackNo,
        discNo: tags.discNo,
        lyrics: tags.lyrics,
        artworkId,
      });
      await engine.refreshTrack(track.id);
    }, 'Saved');
  };

  const field = (name: string, label: string, value: string | number | null, numeric = false) => (
    <label className="block text-xs font-medium text-muted">
      {label}
      <input className="field mt-1" name={name} defaultValue={value ?? ''} inputMode={numeric ? 'numeric' : undefined} />
    </label>
  );

  return (
    <Sheet title="Edit details" onClose={close}>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center gap-4">
          <Artwork id={artworkId} className="h-20 w-20" />
          <div className="flex flex-col gap-2">
            <label className="btn btn-soft cursor-pointer">
              <ImagePlus className="h-4 w-4" /> Change artwork
              <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const id = await saveArtwork(file);
                if (id) setCover(id);
                else toast('That image could not be read.', 'error');
              }} />
            </label>
            {artworkId && <button type="button" className="min-h-11 text-left text-sm text-muted" onClick={() => setCover(null)}>Remove artwork</button>}
          </div>
        </div>
        {field('title', 'Title', track.title)}
        {field('artist', 'Artist', track.artist)}
        {field('album', 'Album', track.album)}
        {field('albumArtist', 'Album artist', track.albumArtist)}
        {field('genre', 'Genre', track.genre)}
        <div className="grid grid-cols-3 gap-3">
          {field('year', 'Year', track.year, true)}
          {field('trackNo', 'Track', track.trackNo, true)}
          {field('discNo', 'Disc', track.discNo, true)}
        </div>
        <label className="block text-xs font-medium text-muted">
          Lyrics
          <textarea className="field mt-1 min-h-28" name="lyrics" defaultValue={track.lyrics} />
        </label>
        <div className="flex justify-end gap-3 pt-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary">Save</Button>
        </div>
      </form>
    </Sheet>
  );
}
