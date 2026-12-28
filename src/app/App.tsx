import { Component, useEffect, useRef, type ReactNode } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { Compass, Home, Library, ListMusic, Settings } from 'lucide-react';
import { startPlayer, usePlayer } from '../services/audio';
import { recoverInterrupted } from '../services/storage/repository';
import { registerServiceWorker, usePwa } from '../services/offline/pwa';
import { startLibrary, useLibrary } from '../stores/library';
import { useSettings } from '../stores/settings';
import { useStartup } from '../stores/startup';
import { toast, useUi } from '../stores/ui';
import { Dialogs } from '../components/Dialogs';
import { Logo } from '../components/Logo';
import { Button, EmptyState } from '../components/ui';
import { ImportOverlay } from '../features/import/ImportUI';
import { MiniPlayer } from '../features/player/MiniPlayer';
import { NowPlaying } from '../features/player/NowPlaying';
import { HomePage } from '../features/home/HomePage';
import { ExplorePage } from '../features/search/ExplorePage';
import { LibraryPage } from '../features/library/LibraryPage';
import { AlbumPage, ArtistPage, GenrePage, SmartPage } from '../features/library/DetailPages';
import { PlaylistPage, PlaylistsPage } from '../features/playlists/PlaylistPages';
import { SettingsPage } from '../features/settings/SettingsPage';
import { Onboarding } from './Onboarding';
import { Splash } from './Splash';

class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState title="Something went wrong" text="Your library is safe on this device.">
        <Button variant="primary" onClick={() => location.reload()}>Reload WaveMuse</Button>
      </EmptyState>
    );
  }
}

const NAV = [
  ['/', 'Home', Home], ['/explore', 'Explore', Compass], ['/library', 'Library', Library],
  ['/playlists', 'Playlists', ListMusic], ['/settings', 'Settings', Settings],
] as const;

function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Re-opening the popover keeps messages above any modal dialog.
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);
  return (
    <div ref={ref} popover="manual" className="toasts" aria-live="polite">
      {toasts.map((t) => <p key={t.id} className={`toast ${t.tone === 'error' ? 'toast-error' : ''}`}>{t.message}</p>)}
    </div>
  );
}

function Shell() {
  const location = useLocation();
  const navType = useNavigationType();
  const hasTrack = usePlayer((s) => !!s.track);
  const libraryError = useLibrary((s) => s.error);
  const { updateReady, applyUpdate } = usePwa();
  useEffect(() => { if (navType !== 'POP') window.scrollTo(0, 0); }, [location.pathname, navType]);

  return (
    <div className={`shell ${hasTrack ? 'has-track' : ''}`}>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <nav className="nav" aria-label="Main">
        <div className="nav-brand"><Logo className="h-8 w-8" /><span>WaveMuse</span></div>
        {NAV.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className="nav-item">
            <Icon className="h-6 w-6" /><span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <main id="main" tabIndex={-1} className="content">
        {updateReady && (
          <div className="banner">
            <span>A new version is ready.</span>
            <Button onClick={applyUpdate}>Update</Button>
          </div>
        )}
        {libraryError && <p className="banner text-error" role="alert">{libraryError} Try reloading. Private browsing may block storage.</p>}
        <ErrorBoundary resetKey={location.pathname}>
          <div key={location.pathname} className="page-in">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/explore" element={<ExplorePage />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/album/:id" element={<AlbumPage />} />
              <Route path="/artist/:id" element={<ArtistPage />} />
              <Route path="/genre/:name" element={<GenrePage />} />
              <Route path="/smart/:id" element={<SmartPage />} />
              <Route path="/playlists" element={<PlaylistsPage />} />
              <Route path="/playlist/:id" element={<PlaylistPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </div>
        </ErrorBoundary>
      </main>
      <MiniPlayer />
      <NowPlaying />
      <Dialogs />
      <ImportOverlay />
    </div>
  );
}

export function App() {
  const { loaded, onboarded, load } = useSettings();
  const libraryReady = useLibrary((s) => s.ready);
  const sessionRestored = useStartup((s) => s.sessionRestored);
  useEffect(() => {
    void load()
      .catch(() => useSettings.setState({ loaded: true }))
      .then(async () => {
        startLibrary();
        registerServiceWorker();
        // Cleaning up after a crash must never stop the session from being restored.
        await recoverInterrupted().catch(() => undefined);
        await startPlayer();
      })
      .catch(() => toast('Some saved data could not be restored.', 'error'))
      .finally(() => useStartup.setState({ sessionRestored: true }));
  }, [load]);

  // The splash keeps its place in the tree, so it does not restart when loading finishes.
  return (
    <ErrorBoundary>
      <Splash essential={loaded} ready={loaded && (!onboarded || (libraryReady && sessionRestored))} />
      {loaded && (<>
      {onboarded ? <HashRouter><Shell /></HashRouter> : <Onboarding />}
      <Toasts />
      </>)}
    </ErrorBoundary>
  );
}
