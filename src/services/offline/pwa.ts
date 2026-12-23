import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';
import { toast } from '../../stores/ui';

interface PwaState {
  updateReady: boolean;
  offlineReady: boolean;
  applyUpdate(): void;
}

export const usePwa = create<PwaState>(() => ({ updateReady: false, offlineReady: false, applyUpdate: () => undefined }));

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  // Updates wait for the user: reloading by itself would interrupt the music.
  const update = registerSW({
    onNeedRefresh: () => usePwa.setState({ updateReady: true, applyUpdate: () => void update(true) }),
    onOfflineReady: () => { usePwa.setState({ offlineReady: true }); toast('WaveMuse is ready to work offline.'); },
    onRegisterError: () => toast('Offline mode could not be set up. Your music is still saved.', 'error'),
  });
  void navigator.serviceWorker.getRegistration().then((r) => { if (r?.active) usePwa.setState({ offlineReady: true }); });
}

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
