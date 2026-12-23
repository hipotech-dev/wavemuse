import { create } from 'zustand';

export interface Toast { id: number; message: string; tone: 'info' | 'error' }

export type Dialog =
  | { type: 'trackMenu'; trackId: string; playlistId?: string }
  | { type: 'addToPlaylist'; trackIds: string[] }
  | { type: 'edit'; trackId: string }
  | { type: 'confirm'; title: string; message: string; action: string; run: () => unknown }
  | { type: 'prompt'; title: string; initial: string; action: string; run: (value: string) => unknown };

interface UiStore {
  toasts: Toast[];
  dialog: Dialog | null;
  playerOpen: boolean;
  open(dialog: Dialog): void;
  close(): void;
  setPlayerOpen(open: boolean): void;
}

export const useUi = create<UiStore>((set) => ({
  toasts: [],
  dialog: null,
  playerOpen: false,
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
  setPlayerOpen: (playerOpen) => set({ playerOpen }),
}));

let seq = 0;
export function toast(message: string, tone: Toast['tone'] = 'info'): void {
  const id = ++seq;
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
  setTimeout(() => useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 6000 : 2800);
}

/** Run a user action and report failures instead of letting them vanish. */
export async function attempt(action: () => unknown, success?: string): Promise<void> {
  try {
    await action();
    if (success) toast(success);
  } catch (error) {
    console.warn(error);
    toast('That did not work. Your library is unchanged.', 'error');
  }
}
