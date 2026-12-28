import { Logo } from '../../components/Logo';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { db } from '../../database/db';
import { engine, canOptIn, twoPlayers, setTwoPlayers, fadeUnconfirmed } from '../../services/audio';
import { clearLibrary } from '../../services/storage/repository';
import { preferredStore } from '../../services/storage/blobStore';
import { isStandalone, usePwa } from '../../services/offline/pwa';
import { useLibrary } from '../../stores/library';
import { ACCENTS, useSettings, type Settings } from '../../stores/settings';
import { attempt, toast, useUi } from '../../stores/ui';
import { formatBytes, plural } from '../../utils/format';
import { Button, Chips, PageHeader } from '../../components/ui';

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-7">
    <h2 className="mb-2 text-xs font-bold tracking-widest text-muted uppercase">{title}</h2>
    <div className="panel">{children}</div>
  </section>
);

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting">
      <span><span className="block">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

const Help = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="help">
    <summary>{title}</summary>
    <div className="pb-3 text-sm leading-6 text-muted">{children}</div>
  </details>
);

function StorageDashboard() {
  const tracks = useLibrary((s) => s.tracks);
  const [info, setInfo] = useState<{ art: number; usage?: number; quota?: number; persisted?: boolean; backend: string }>();
  const refresh = useCallback(async () => {
    let art = 0;
    await db.artwork.each((a) => { art += a.full.size + a.thumb.size; });
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
    const backend = (await preferredStore()).kind === 'opfs' ? 'Origin private file system' : 'IndexedDB';
    setInfo({ art, usage: estimate?.usage, quota: estimate?.quota, persisted, backend });
  }, []);
  useEffect(() => { void refresh(); }, [refresh, tracks]);

  const music = tracks.reduce((n, t) => n + t.fileSize, 0);
  const row = (label: string, value: string) => (
    <div className="setting"><span>{label}</span><span className="text-right text-muted">{value}</span></div>
  );
  return (
    <>
      {row('Music files', `${formatBytes(music)} · ${plural(tracks.length, 'song')}`)}
      {info && row('Artwork', formatBytes(info.art))}
      {info?.usage !== undefined && row('Total used by this app (browser estimate)', formatBytes(info.usage))}
      {info?.quota ? (
        <>
          {row('Browser quota (estimate)', formatBytes(info.quota))}
          <progress className="wave-progress mx-4 mb-3 !w-[calc(100%-2rem)]" max={info.quota} value={info.usage ?? 0} aria-label="Storage used" />
        </>
      ) : row('Browser quota', 'Not reported by this browser')}
      {info && row('Storage backend for new imports', info.backend)}
      {info?.persisted !== undefined && (
        <div className="setting">
          <span>
            <span className="block">{info.persisted ? 'Storage is marked persistent' : 'Storage is not persistent'}</span>
            <span className="block text-xs text-muted">{info.persisted ? 'The browser should not evict your library to free space.' : 'The browser may delete data under storage pressure. Keep your original files.'}</span>
          </span>
          {!info.persisted && <Button onClick={async () => {
            const ok = await navigator.storage.persist().catch(() => false);
            toast(ok ? 'Persistent storage granted.' : 'The browser declined for now. Installing the app can help.');
            void refresh();
          }}>Request</Button>}
        </div>
      )}
    </>
  );
}

async function exportMetadata() {
  const [tracks, playlists, favourites] = await Promise.all([db.tracks.toArray(), db.playlists.toArray(), db.favourites.toArray()]);
  const data = {
    app: 'WaveMuse', version: __APP_VERSION__, exportedAt: new Date().toISOString(),
    note: 'Metadata only. Audio and artwork are not included.',
    tracks: tracks.map(({ storageRef: _s, artworkId: _a, ...t }) => t),
    playlists, favourites,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'wavemuse-library.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function SettingsPage() {
  const s = useSettings();
  const offline = usePwa((p) => p.offlineReady);
  const { open } = useUi.getState();

  const clearCache = () => {
    if (!navigator.onLine) return toast('Connect to the internet first, or the app could not reload.', 'error');
    open({
      type: 'confirm', title: 'Clear app cache?', action: 'Clear and reload',
      message: 'Removes the cached app files and downloads them again. Your music, playlists and settings are kept.',
      run: () => attempt(async () => {
        engine.persist();
        for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
        for (const key of (await window.caches?.keys()) ?? []) await caches.delete(key);
        location.reload();
      }),
    });
  };

  return (
    <>
      <PageHeader title="Settings" />

      <Group title="Appearance">
        <div className="setting flex-col !items-stretch">
          <span>Theme</span>
          <Chips<Settings['theme']> label="Theme" value={s.theme} onChange={(theme) => s.update({ theme })}
            options={[['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]} />
        </div>
        <div className="setting flex-col !items-stretch">
          <span>Accent colour</span>
          <div className="flex gap-2" role="group" aria-label="Accent colour">
            {(Object.keys(ACCENTS) as Settings['accent'][]).map((key) => (
              <button key={key} type="button" className="swatch" aria-label={ACCENTS[key].label} aria-pressed={s.accent === key}
                style={{ background: ACCENTS[key].accent }} onClick={() => s.update({ accent: key })} />
            ))}
          </div>
        </div>
        <Toggle label="Artwork in song lists" checked={s.showListArtwork} onChange={(showListArtwork) => s.update({ showListArtwork })} />
        <Toggle label="Artwork colours in the player" checked={s.tintPlayer} onChange={(tintPlayer) => s.update({ tintPlayer })} />
      </Group>

      <Group title="Playback">
        <Toggle label="Shuffle by default" checked={s.defaultShuffle} onChange={(v) => { s.update({ defaultShuffle: v }); engine.setShuffle(v); }} />
        <label className="setting">
          <span>Default repeat</span>
          <select className="select" value={s.defaultRepeat} onChange={(e) => {
            const v = e.target.value as Settings['defaultRepeat'];
            s.update({ defaultRepeat: v }); engine.setRepeat(v);
          }}><option value="off">Off</option><option value="all">All</option><option value="one">One</option></select>
        </label>
        <label className="setting">
          <span>Playback speed</span>
          <select className="select" value={s.playbackRate} onChange={(e) => {
            const v = Number(e.target.value);
            s.update({ playbackRate: v }); engine.setRate(v);
          }}>{[0.75, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r}>{r}×</option>)}</select>
        </label>
        {canOptIn && (
          <Toggle label="Two-player transitions (experimental)" hint="Adds gapless and crossfade, but lock screen buttons may misbehave. Changing this restarts the app." checked={twoPlayers} onChange={setTwoPlayers} />
        )}
        {twoPlayers ? (
          <>
            <Toggle label="Gapless playback" hint="Moves to the next track with as little silence as possible." checked={s.gapless} onChange={(gapless) => s.update({ gapless })} />
            <Toggle label="Crossfade" hint={fadeUnconfirmed ? 'Experimental on this device. Turn it off if both songs play at full volume.' : 'Blends the end of a track into the next one.'} checked={s.crossfade} onChange={(crossfade) => s.update({ crossfade })} />
            <label className="setting">
              <span>Crossfade duration</span>
              <select className="select" disabled={!s.crossfade} value={s.crossfadeSeconds} onChange={(e) => s.update({ crossfadeSeconds: Number(e.target.value) })}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} s</option>)}
              </select>
            </label>
          </>
        ) : !canOptIn && (
          <div className="setting"><span className="text-xs text-muted">Gapless playback and crossfade are not available in this browser.</span></div>
        )}
      </Group>

      <Group title="Library">
        <Toggle label="Keep duplicate files" hint="Off: identical files are skipped on import." checked={s.keepDuplicates} onChange={(keepDuplicates) => s.update({ keepDuplicates })} />
        <div className="setting"><span className="text-xs text-muted">Titles and artists come from file tags, falling back to the file name. Edit any song with “Edit details”.</span></div>
        <StorageDashboard />
        <div className="setting flex-wrap !justify-start">
          <Button onClick={() => void attempt(exportMetadata)}><Download className="h-4 w-4" /> Export library metadata</Button>
          <Button onClick={clearCache}>Clear app cache</Button>
          <Button variant="danger" onClick={() => open({
            type: 'confirm', title: 'Delete the whole library?', action: 'Delete everything',
            message: 'All songs, playlists and favourites in WaveMuse are permanently removed from this device. Your original files are not touched.',
            run: () => attempt(async () => {
              engine.removeTracks(useLibrary.getState().tracks.map((t) => t.id));
              await clearLibrary();
            }, 'Library deleted'),
          })}>Delete library</Button>
        </div>
      </Group>

      <Group title="Install on iPhone or iPad">
        <div className="px-4 py-3 text-sm leading-7">
          {isStandalone() && <p className="text-success">You are using the installed app.</p>}
          <ol className="list-decimal pl-5">
            <li>Open WaveMuse in Safari.</li>
            <li>Tap the Share button.</li>
            <li>Select Add to Home Screen.</li>
            <li>Tap Add to confirm.</li>
            <li>Launch WaveMuse from the Home Screen.</li>
          </ol>
          <p className="mt-2 text-xs text-muted">The installed app may have its own storage, separate from Safari. Import your music after installing. On Android or desktop, use “Install app” in the browser menu.</p>
        </div>
      </Group>

      <Group title="Help and troubleshooting">
        <Help title="Music stops when the screen locks">Start playback with a tap, then lock. Use the installed app and keep iOS up to date. Calls, other audio apps and low memory can interrupt playback; press play to resume. Background behaviour is decided by the operating system.</Help>
        <Help title="A file will not import or play">Browsers support different codecs. MP3, M4A/AAC and WAV work almost everywhere. FLAC, OGG and Opus depend on the browser and OS version. DRM-protected files cannot be played.</Help>
        <Help title="My library disappeared">Browsers can remove site data: after clearing history or website data, under low storage, or (in Safari tabs) after a long time without visits. WaveMuse cannot recover removed data, so keep your original files.</Help>
        <Help title="Importing from iCloud Drive or other clouds">Choose Import music, then Browse in the system picker. Files still in the cloud must be downloaded by the picker, which needs a connection.</Help>
      </Group>

      <Group title="Privacy">
        <p className="px-4 py-3 text-sm leading-6 text-muted">
          Your music, playlists and listening history stay in this browser on this device. WaveMuse has no account, no analytics,
          no ads and no upload feature. The only network requests are for the app’s own files.
        </p>
      </Group>

      <Group title="About">
        <div className="setting"><span>Version</span><span className="text-muted">{__APP_VERSION__}</span></div>
        <div className="setting"><span>Offline</span><span className="text-muted">{offline ? 'Ready' : 'Not yet cached'}</span></div>
        <div className="grid justify-items-center gap-2 px-4 py-5 text-center">
          <Logo className="h-14 w-14" />
          <strong>WaveMuse</strong>
          <p className="text-sm leading-6 text-muted">WaveMuse is a premium offline music experience designed to make your personal music library beautiful, accessible and enjoyable.</p>
          <p className="text-sm font-medium text-accent">Developed by Hipo</p>
          <p className="text-xs text-muted">© 2026 Hipo. All rights reserved.</p>
        </div>
      </Group>
    </>
  );
}
