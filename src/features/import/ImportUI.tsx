import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, UploadCloud } from 'lucide-react';
import { create } from 'zustand';
import { useSettings } from '../../stores/settings';
import { toast } from '../../stores/ui';
import { Button, Sheet } from '../../components/ui';
import { plural } from '../../utils/format';
import { ACCEPT, importFiles, mimeFor, type ImportProgress } from './importer';

interface ImportStore {
  progress: ImportProgress | null;
  running: boolean;
  controller: AbortController | null;
  start(files: File[]): Promise<void>;
  dismiss(): void;
}

export const useImport = create<ImportStore>((set, get) => ({
  progress: null,
  running: false,
  controller: null,
  async start(files) {
    if (!files.length) return;
    if (get().running) return toast('An import is already running.');
    const controller = new AbortController();
    set({ running: true, controller, progress: { done: 0, total: files.length, current: '', results: [] } });
    // Ask the browser not to evict the library. It may say no; Settings shows the outcome.
    void navigator.storage?.persist?.().catch(() => false);
    try {
      await importFiles(files, {
        keepDuplicates: useSettings.getState().keepDuplicates,
        signal: controller.signal,
        onProgress: (progress) => set({ progress }),
      });
    } catch {
      toast('The import stopped unexpectedly. Songs already listed are safe.', 'error');
    } finally {
      set({ running: false, controller: null });
    }
  },
  dismiss() { if (!get().running) set({ progress: null }); },
}));

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
export const folderImportSupported = !isIOS && 'webkitdirectory' in HTMLInputElement.prototype;

export function ImportButton({ folder, variant = 'primary', label }: { folder?: boolean; variant?: 'primary' | 'soft'; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const start = useImport((s) => s.start);
  return (
    <>
      <Button variant={variant} onClick={() => input.current?.click()}>
        {folder ? <FolderOpen className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
        {label ?? (folder ? 'Import folder' : 'Import music')}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid={folder ? 'folder-input' : 'file-input'}
        accept={folder || /iPad|iPhone|iPod/.test(navigator.userAgent) ? undefined : ACCEPT}
        {...(folder ? { webkitdirectory: '' } : {})}
        onChange={(e) => {
          let files = Array.from(e.target.files ?? []);
          // A folder also holds covers and playlists; only keep the audio.
          if (folder) files = files.filter((f) => mimeFor(f));
          e.target.value = '';
          if (folder && !files.length) toast('No audio files in that folder.');
          void start(files);
        }}
      />
    </>
  );
}

/** Progress, cancellation and a per-file report; also the desktop drop target. */
export function ImportOverlay() {
  const { progress, running, controller, start, dismiss } = useImport();
  const [dragging, setDragging] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const over = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      void start(Array.from(e.dataTransfer!.files));
    };
    const guard = (e: BeforeUnloadEvent) => { if (useImport.getState().running) e.preventDefault(); };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('beforeunload', guard);
    };
  }, [start]);

  useEffect(() => { if (!progress) setHidden(false); }, [progress]);

  const count = (o: string) => progress?.results.filter((r) => r.outcome === o).length ?? 0;
  const problems = progress?.results.filter((r) => r.outcome === 'failed' || r.outcome === 'duplicate') ?? [];
  const cancelled = !running && progress && progress.done < progress.total;
  const close = () => (running ? setHidden(true) : dismiss());

  return (
    <>
      {dragging && (
        <div className="drop-zone" aria-hidden="true">
          <UploadCloud className="h-12 w-12" />
          <p className="mt-3 font-semibold">Drop to add to your library</p>
        </div>
      )}
      {progress && hidden && running && (
        <button type="button" className="import-pill" onClick={() => setHidden(false)}>
          Importing {progress.done}/{progress.total}
        </button>
      )}
      {progress && !hidden && (
        <Sheet title={running ? 'Importing your music' : cancelled ? 'Import cancelled' : 'Import complete'} onClose={close}>
          <progress className="wave-progress" max={progress.total} value={progress.done} aria-label="Import progress" />
          <p className="mt-2 text-sm text-muted" role="status">
            {running
              ? `${progress.done + 1} of ${progress.total}: ${progress.current}`
              : [
                  `${plural(count('imported'), 'song')} added`,
                  count('restored') && `${count('restored')} restored`,
                  count('duplicate') && `${count('duplicate')} already in library`,
                  count('failed') && `${count('failed')} failed`,
                ].filter(Boolean).join(' · ')}
          </p>
          {problems.length > 0 && (
            <ul className="mt-3 max-h-56 overflow-y-auto text-sm">
              {problems.map((r, i) => (
                <li key={i} className="border-t border-line py-2">
                  <span className="block truncate font-medium">{r.fileName}</span>
                  <span className={r.outcome === 'failed' ? 'text-error' : 'text-muted'}>{r.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex justify-end gap-3">
            {running ? (
              <>
                <Button onClick={() => controller?.abort()}>Cancel after this file</Button>
                <Button variant="primary" onClick={close}>Hide</Button>
              </>
            ) : <Button variant="primary" onClick={dismiss}>Done</Button>}
          </div>
        </Sheet>
      )}
    </>
  );
}
