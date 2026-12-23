import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ImagePlus, ListMusic, Pencil, Play, Plus, Shuffle, Trash2 } from 'lucide-react';
import { engine } from '../../services/audio';
import { createPlaylist, deletePlaylist, removeFromPlaylist, addToPlaylist, setPlaylistOrder, updatePlaylist } from '../../services/storage/repository';
import { saveArtwork } from '../../services/metadata/artwork';
import { useLibrary, tracksFor } from '../../stores/library';
import { attempt, toast, useUi } from '../../stores/ui';
import { formatDuration, plural } from '../../utils/format';
import { Artwork } from '../../components/Artwork';
import { SortableList } from '../../components/SortableList';
import { TrackRow } from '../../components/TrackList';
import { Button, EmptyState, FavButton, IconButton, PageHeader, Sheet, Skeleton } from '../../components/ui';
import { PlaylistArt, PlaylistCard } from '../library/cards';
import { searchLibrary } from '../search/search';

export function PlaylistsPage() {
  const { ready, playlists } = useLibrary();
  const navigate = useNavigate();
  const create = () => useUi.getState().open({
    type: 'prompt', title: 'New playlist', initial: '', action: 'Create',
    run: (name) => attempt(async () => navigate(`/playlist/${await createPlaylist(name)}`)),
  });
  const button = <Button variant="primary" onClick={create}><Plus className="h-4 w-4" /> New playlist</Button>;
  return (
    <>
      <PageHeader title="Playlists" actions={playlists.length ? button : undefined} />
      {!ready ? <Skeleton /> : playlists.length
        ? <div className="grid-cards mt-3">{playlists.map((p) => <PlaylistCard key={p.id} playlist={p} />)}</div>
        : <EmptyState icon={<ListMusic className="h-10 w-10" />} title="Make your first playlist" text="Collect songs for any mood. Playlists are saved on this device.">{button}</EmptyState>}
    </>
  );
}

function AddSongs({ playlistId, onClose }: { playlistId: string; onClose: () => void }) {
  const lib = useLibrary();
  const [query, setQuery] = useState('');
  const playlist = lib.playlists.find((p) => p.id === playlistId);
  const list = (query.trim() ? searchLibrary(query, lib).songs : lib.tracks).slice(0, 100);
  return (
    <Sheet title="Add songs" onClose={onClose}>
      <input className="field" placeholder="Search your songs" aria-label="Search songs to add" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="mt-2 max-h-[55dvh] overflow-y-auto">
        {!list.length && <p className="py-6 text-center text-sm text-muted">No songs found.</p>}
        {list.map((t) => {
          const added = playlist?.trackIds.includes(t.id);
          return (
            <div key={t.id} className="row">
              <Artwork id={t.artworkId} className="h-11 w-11 shrink-0" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{t.title}</span><span className="block truncate text-xs text-muted">{t.artist}</span></span>
              <Button aria-label={`${added ? 'Remove' : 'Add'} ${t.title}`} variant={added ? 'soft' : 'primary'}
                onClick={() => void attempt(() => (added ? removeFromPlaylist(playlistId, t.id) : addToPlaylist(playlistId, [t.id])))}>
                {added ? 'Added' : 'Add'}
              </Button>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}

export function PlaylistPage() {
  const id = useParams().id!;
  const { ready, playlists, byId } = useLibrary();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  if (!ready) return <Skeleton />;
  const playlist = playlists.find((p) => p.id === id);
  if (!playlist) {
    return (
      <>
        <PageHeader title="Playlist" back />
        <EmptyState title="Playlist not found" text="It may have been deleted."><Link className="btn btn-primary" to="/playlists">All playlists</Link></EmptyState>
      </>
    );
  }
  const tracks = tracksFor(playlist.trackIds, byId);
  const ids = tracks.map((t) => t.id);
  const context = { type: 'playlist' as const, id };
  const { open } = useUi.getState();

  return (
    <>
      <PageHeader title="Playlist" back actions={
        <>
          <IconButton label="Rename playlist" onClick={() => open({ type: 'prompt', title: 'Rename playlist', initial: playlist.name, action: 'Save',
            run: (name) => attempt(() => updatePlaylist(id, { name })) })}><Pencil className="h-5 w-5" /></IconButton>
          <IconButton label="Delete playlist" className="text-error" onClick={() => open({ type: 'confirm', title: 'Delete playlist?', action: 'Delete',
            message: `“${playlist.name}” will be deleted. The songs stay in your library.`,
            run: () => attempt(async () => { await deletePlaylist(id); navigate('/playlists'); }, 'Playlist deleted') })}><Trash2 className="h-5 w-5" /></IconButton>
        </>
      } />
      <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
        <PlaylistArt playlist={playlist} className="h-48 w-48 shrink-0" />
        <div className="min-w-0">
          <h2 className="text-2xl font-bold break-words">{playlist.name}</h2>
          {playlist.description && <p className="mt-1 text-sm break-words">{playlist.description}</p>}
          <p className="mt-1 text-sm text-muted">{plural(tracks.length, 'song')} · {formatDuration(tracks.reduce((n, t) => n + t.duration, 0))}</p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <FavButton type="playlist" id={id} name={playlist.name} />
            <label className="btn btn-soft cursor-pointer">
              <ImagePlus className="h-4 w-4" /> Artwork
              <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const artworkId = await saveArtwork(file);
                if (artworkId) void attempt(() => updatePlaylist(id, { artworkId }));
                else toast('That image could not be read.', 'error');
              }} />
            </label>
            {playlist.artworkId && <Button onClick={() => void attempt(() => updatePlaylist(id, { artworkId: null }))}>Auto artwork</Button>}
            <Button onClick={() => open({ type: 'prompt', title: 'Playlist description', initial: playlist.description, action: 'Save',
              run: (description) => attempt(() => updatePlaylist(id, { description })) })}>Description</Button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 py-4">
        <Button variant="primary" disabled={!ids.length} onClick={() => void engine.playTracks(ids, 0, { shuffle: false, context })}><Play className="h-4 w-4 fill-current" /> Play</Button>
        <Button disabled={!ids.length} onClick={() => void engine.playTracks(ids, null, { shuffle: true, context })}><Shuffle className="h-4 w-4" /> Shuffle</Button>
        <span className="flex-1" />
        {ids.length > 1 && <Button aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Reorder'}</Button>}
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add songs</Button>
      </div>

      {!tracks.length && <EmptyState title="This playlist is empty" text="Add songs from your library." />}
      {editing ? (
        <SortableList items={tracks} keyOf={(t) => t.id} labelOf={(t) => t.title}
          onMove={(from, to) => {
            const next = [...ids];
            next.splice(to, 0, next.splice(from, 1)[0]!);
            void attempt(() => setPlaylistOrder(id, next));
          }}
          render={(t) => <p className="flex min-h-14 flex-col justify-center"><span className="truncate text-sm font-medium">{t.title}</span><span className="truncate text-xs text-muted">{t.artist}</span></p>} />
      ) : (
        tracks.map((t, i) => <TrackRow key={t.id} track={t} playlistId={id} onPlay={() => void engine.playTracks(ids, i, { context })} />)
      )}
      {adding && <AddSongs playlistId={id} onClose={() => setAdding(false)} />}
    </>
  );
}
