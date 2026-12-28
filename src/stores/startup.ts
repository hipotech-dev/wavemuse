import { create } from 'zustand';

/** What the splash waits for, besides its minimum time. */
export const useStartup = create<{ sessionRestored: boolean }>(() => ({ sessionRestored: false }));
