import { useRef } from 'react';
import { create } from 'zustand';
import { Archive, Save, Upload } from 'lucide-react';
import { engine } from '../../services/audio';
import { BackupError, createBackup, openBackup, restoreBackup, type Progress } from '../../services/storage/backup';
import { useLibrary } from '../../stores/library';
import { restorable, useSettings } from '../../stores/settings';
import { toast, useUi } from '../../stores/ui';
import { formatBytes, plural } from '../../utils/format';
import { Button } from '../../components/ui';

/** Kept outside the component, so leaving Settings does not lose a running or finished backup. */
const useBackup = create<{ busy: string | null; done: number; total: number; ready: { file: File; missing: number } | null }>(
  () => ({ busy: null, done: 0, total: 0, ready: null }),
);

// A built file refers to the stored songs, so it is no longer safe to save once one is deleted.
useLibrary.subscribe((now, before) => {
  if (now.tracks !== before.tracks && before.tracks.some((t) => !now.byId.has(t.id))) useBackup.setState({ ready: null });
});

const progress: Progress = (done, total) => useBackup.setState({ done, total });

async function run(label: string, work: () => Promise<void>) {
  if (useBackup.getState().busy) return;
  useBackup.setState({ busy: label, done: 0, total: 0 });
  try {
    await work();
  } catch (error) {
    console.warn(error);
    const full = (error as DOMException)?.name === 'QuotaExceededError';
    toast(error instanceof BackupError ? error.message
      : full ? 'Not enough storage space. Songs restored so far are safe.'
      : 'That did not work. Nothing in your library was removed.', 'error');
  } finally {
    useBackup.setState({ busy: null });
  }
}

const build = () => run('Preparing backup', async () => {
  useBackup.setState({ ready: null });
  const { blob, missing } = await createBackup(progress);
  const name = `wavemuse-backup-${new Date().toISOString().slice(0, 10)}.wmbackup`;
  useBackup.setState({ ready: { file: new File([blob], name, { type: blob.type }), missing: missing.length } });
});

/** A separate tap from building: the share sheet must be opened directly by one. */
async function save(file: File) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (error) {
      if ((error as DOMException).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const choose = (file: File) => run('Checking backup', async () => {
  const backup = await openBackup(file, progress);
  const { tracks, playlists, createdAt } = backup.header;
  useUi.getState().open({
    type: 'confirm', title: 'Restore this backup?', action: 'Restore',
    message: `${plural(tracks.length, 'song')} and ${plural(playlists.length, 'playlist')} from ${new Date(createdAt).toLocaleDateString()}. `
      + 'They are added to your library; nothing already here is replaced. Saved preferences apply only if the library is empty.',
    run: () => run('Restoring', async () => {
      const result = await restoreBackup(backup, progress);
      if (result.preferences) useSettings.getState().update(restorable(result.preferences));
      engine.persist();
      toast(`Restored: ${result.added} added, ${result.repaired} repaired, ${result.kept} already here.`);
    }),
  });
});

export function BackupPanel() {
  const { busy, done, total, ready } = useBackup();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="setting flex-col !items-stretch">
      <span>
        <span className="block">Full library backup</span>
        <span className="block text-xs text-muted">Songs, artwork, playlists, favourites and preferences in one file. Keep it outside this app.</span>
      </span>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!!busy} onClick={() => void build()}><Archive className="h-4 w-4" /> Back up full library</Button>
        <Button disabled={!!busy} onClick={() => input.current?.click()}><Upload className="h-4 w-4" /> Restore from backup</Button>
        {ready && !busy && (
          <Button variant="primary" onClick={() => void save(ready.file)}>
            <Save className="h-4 w-4" /> Save backup file ({formatBytes(ready.file.size)})
          </Button>
        )}
      </div>
      {!!ready?.missing && <p className="text-xs text-error">{plural(ready.missing, 'song')} had no audio in storage and are not in the backup.</p>}
      {busy && (
        <div role="status">
          <p className="text-xs text-muted">{busy}… keep WaveMuse open.</p>
          <progress className="wave-progress w-full" max={total || 1} value={done} aria-label={busy} />
        </div>
      )}
      <input ref={input} type="file" hidden data-testid="backup-input" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void choose(file);
      }} />
    </div>
  );
}
