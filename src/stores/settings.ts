import { create } from 'zustand';
import { z } from 'zod';
import { kvGet, kvSet } from '../database/db';

export const ACCENTS = {
  violet: { label: 'Violet', accent: '#9B7CFF', accent2: '#4BC8D9' },
  ocean: { label: 'Ocean', accent: '#4BA8FF', accent2: '#4BD9B5' },
  ember: { label: 'Ember', accent: '#FF8A5C', accent2: '#FFC857' },
  rose: { label: 'Rose', accent: '#FF6FA5', accent2: '#B48CFF' },
  jade: { label: 'Jade', accent: '#48C99A', accent2: '#8BD94B' },
} as const;

const schema = z.object({
  theme: z.enum(['dark', 'light', 'system']).catch('dark'),
  accent: z.enum(['violet', 'ocean', 'ember', 'rose', 'jade']).catch('violet'),
  showListArtwork: z.boolean().catch(true),
  tintPlayer: z.boolean().catch(true),
  defaultShuffle: z.boolean().catch(false),
  defaultRepeat: z.enum(['off', 'all', 'one']).catch('off'),
  playbackRate: z.number().min(0.5).max(2).catch(1),
  gapless: z.boolean().catch(true),
  crossfade: z.boolean().catch(false),
  crossfadeSeconds: z.number().min(1).max(12).catch(4),
  keepDuplicates: z.boolean().catch(false),
  layout: z.enum(['list', 'grid']).catch('grid'),
  songSort: z.enum(['title', 'artist', 'album', 'added', 'duration']).catch('title'),
  onboarded: z.boolean().catch(false),
});

export type Settings = z.infer<typeof schema>;

interface SettingsStore extends Settings {
  loaded: boolean;
  update(patch: Partial<Settings>): void;
  load(): Promise<void>;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...schema.parse({}),
  loaded: false,
  update(patch) {
    set(patch);
    const { loaded: _l, update: _u, load: _d, ...values } = get();
    applyTheme(values);
    void kvSet('settings', values).catch(() => undefined);
  },
  async load() {
    const stored = schema.parse((await kvGet('settings')) ?? {});
    applyTheme(stored);
    set({ ...stored, loaded: true });
  },
}));

/** Settings carried by a backup, limited to known keys with valid values. */
export function restorable(saved: Record<string, unknown>): Partial<Settings> {
  const clean = schema.parse(saved);
  const keys = (Object.keys(clean) as (keyof Settings)[]).filter((k) => k in saved && k !== 'onboarded');
  return Object.fromEntries(keys.map((k) => [k, clean[k]]));
}

export function applyTheme(s: Pick<Settings, 'theme' | 'accent'>): void {
  if (typeof document === 'undefined') return;
  const light = s.theme === 'light' || (s.theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  const root = document.documentElement;
  root.dataset.theme = light ? 'light' : 'dark';
  root.style.setProperty('--accent', ACCENTS[s.accent].accent);
  root.style.setProperty('--accent2', ACCENTS[s.accent].accent2);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#F6F5FB' : '#08090D');
}

if (typeof matchMedia !== 'undefined') {
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme(useSettings.getState()));
}
